"""The whole loop on the real schema: train, promote, serve.

Needs ML_TEST_DATABASE_URL pointing at a migrated database made for tests.
Everything it writes to runs and accounts is removed again.
"""

import os
import uuid

import psycopg2
import psycopg2.extras
import pytest
from fastapi.testclient import TestClient

from src.anticheat.columns import FEATURE_COLUMNS, SQL_COLUMNS
from src.server import create_app
from tests.conftest import SCORER_TOKEN, TRAINER_TOKEN

URL = os.environ.get("ML_TEST_DATABASE_URL")


def test_gate_is_open_in_ci():
    assert URL or not os.environ.get("CI")


@pytest.fixture
def database():
    if not URL:
        pytest.skip("ML_TEST_DATABASE_URL is not set")
    connection = psycopg2.connect(URL)
    connection.autocommit = True
    with connection.cursor() as cursor:
        cursor.execute("SELECT count(*) FROM ml_models")
        assert cursor.fetchone()[0] == 0, "refusing to run: this database already has models"
        cursor.execute(
            """INSERT INTO accounts (email, password_hash, age_asserted_at, age_policy_version)
               VALUES (%s, 'x', now(), '2026-01') RETURNING id""",
            (f"ml-{uuid.uuid4()}@example.test",),
        )
        account = cursor.fetchone()[0]
        yield cursor, account
        cursor.execute("DELETE FROM ml_models")
        cursor.execute("DELETE FROM accounts WHERE id = %s", (account,))
    connection.close()


def test_train_promote_serve(database, runs, monkeypatch, tmp_path):
    cursor, account = database
    rows, labels = runs
    monkeypatch.setenv("DATABASE_URL", URL)
    activities = [str(uuid.uuid4()) for _ in rows]
    psycopg2.extras.execute_values(
        cursor,
        """INSERT INTO activity_submissions (id, account_id, idempotency_key, movement_type,
             status, request_fingerprint, processed_at, raw_trace_retention_until) VALUES %s""",
        [(activity, account, activity, activity) for activity in activities],
        template="(%s, %s, %s, 'run', 'derived', %s, now(), now() + interval '30 days')",
    )
    whole = {"signal_loss_gaps", "sharp_turn_count", "total_duration_seconds"}
    psycopg2.extras.execute_values(
        cursor,
        f"INSERT INTO ml_run_features (activity_submission_id, label, {', '.join(SQL_COLUMNS)}) "
        "VALUES %s",
        [
            (
                activity,
                label,
                *(
                    int(value) if column in whole else float(value)
                    for column, value in zip(SQL_COLUMNS, row, strict=True)
                ),
            )
            for activity, label, row in zip(activities, labels, rows, strict=True)
        ],
    )

    scorer = {"authorization": f"Bearer {SCORER_TOKEN}"}
    trainer = {"authorization": f"Bearer {TRAINER_TOKEN}"}
    body = {"columns": FEATURE_COLUMNS, "values": [1.0] * len(FEATURE_COLUMNS)}

    with TestClient(create_app()) as client:
        result = client.post("/train", json={"kind": "anticheat"}, headers=trainer).json()
        assert result["fitted"] is True
        cursor.execute(
            """INSERT INTO ml_models (kind, version, trained_on_runs, flag_rate, metrics)
               VALUES ('anticheat', %s, %s, %s, %s)""",
            (
                result["version"],
                result["trained_on_runs"],
                result["flag_rate"],
                psycopg2.extras.Json(result["metrics"]),
            ),
        )
        # An empty quest history is a refusal, not a failure.
        quests = client.post("/train", json={"kind": "quest_recommend"}, headers=trainer).json()
        assert quests["reason"] == "below_floor"

    # Fitted and proposed, and still not served.
    with TestClient(create_app()) as client:
        assert client.post("/score", json=body, headers=scorer).json()["model_version"] is None

    cursor.execute(
        "UPDATE ml_models SET promoted_at = now(), promoted_by_account_id = %s", (account,)
    )
    with TestClient(create_app()) as client:
        answer = client.post("/score", json=body, headers=scorer).json()
        assert answer["model_version"] == result["version"]
        assert answer["confidence"] > 0
