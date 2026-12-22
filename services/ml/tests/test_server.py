import json
import subprocess

import pytest
from fastapi.testclient import TestClient

from src import training
from src.anticheat.columns import FEATURE_COLUMNS
from src.anticheat.train import train
from src.recommend.train import fit
from src.server import create_app
from tests.conftest import SCORER_TOKEN, TRAINER_TOKEN
from tests.test_recommend import two_crowds

SCORE = {"columns": FEATURE_COLUMNS, "values": [1.0] * len(FEATURE_COLUMNS)}
TRAIN = {"kind": "anticheat"}


class FakeRegistry:
    def __init__(self, **models):
        self.models = models

    def get(self, kind):
        return self.models.get(kind)

    def start(self):
        pass

    def stop(self):
        pass


def bearer(token):
    return {"authorization": f"Bearer {token}"}


@pytest.fixture
def client():
    with TestClient(create_app(FakeRegistry())) as running:
        yield running


@pytest.mark.parametrize(
    ("path", "body", "other"),
    [
        ("/score", SCORE, TRAINER_TOKEN),
        ("/recommend", {}, TRAINER_TOKEN),
        ("/train", TRAIN, SCORER_TOKEN),
    ],
)
def test_every_endpoint_needs_its_own_token(client, path, body, other):
    for headers in ({}, bearer("wrong"), {"authorization": "Bearer é".encode()}, bearer(other)):
        assert client.post(path, json=body, headers=headers).status_code == 401


@pytest.mark.parametrize("name", ["ML_SCORER_TOKEN", "ML_TRAINER_TOKEN"])
@pytest.mark.parametrize("value", ["", "short"])
def test_does_not_start_without_real_tokens(monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    with pytest.raises(RuntimeError, match=name):
        create_app(FakeRegistry())


def test_does_not_start_with_one_token_for_both(monkeypatch):
    monkeypatch.setenv("ML_TRAINER_TOKEN", SCORER_TOKEN)
    with pytest.raises(RuntimeError, match="differ"):
        create_app(FakeRegistry())


def test_health_is_open_and_says_nothing_else(client):
    assert client.get("/health").json() == {"ready": True}
    assert client.get("/docs").status_code == client.get("/openapi.json").status_code == 404


def test_no_model_means_no_opinion(client):
    answer = client.post("/score", json=SCORE, headers=bearer(SCORER_TOKEN)).json()
    assert answer == {
        "anomaly": False,
        "confidence": None,
        "model_version": None,
        "action": "pass",
    }
    answer = client.post("/recommend", json={}, headers=bearer(SCORER_TOKEN)).json()
    assert answer == {"scores": {}, "model_version": None}


def test_scores_with_the_live_model(runs, tmp_path):
    from src.artifacts import read_artifact

    result = train(*runs, tmp_path)
    model = read_artifact(tmp_path, result["version"], result["metrics"]["artifact_sha256"])
    with TestClient(create_app(FakeRegistry(anticheat=model))) as client:
        answer = client.post(
            "/score",
            json={**SCORE, "values": [50.0] * len(FEATURE_COLUMNS)},
            headers=bearer(SCORER_TOKEN),
        ).json()
    assert answer["model_version"] == result["version"]
    assert answer["anomaly"] is True and answer["confidence"] < 0
    assert answer["action"] == "flag_for_review"


def test_refuses_shifted_short_or_non_finite_vectors(client):
    shifted = {**SCORE, "columns": FEATURE_COLUMNS[1:] + FEATURE_COLUMNS[:1]}
    short = {**SCORE, "values": [1.0]}
    for body in (shifted, short):
        assert client.post("/score", json=body, headers=bearer(SCORER_TOKEN)).status_code == 400
    not_a_number = json.dumps({**SCORE, "values": [float("nan")] * len(FEATURE_COLUMNS)})
    headers = {**bearer(SCORER_TOKEN), "content-type": "application/json"}
    assert client.post("/score", content=not_a_number, headers=headers).status_code == 422


def test_recommends_from_what_was_sent():
    model = {**fit(two_crowds()), "version": "recommend_20260101000000"}
    body = {"interactions": [{"quest_id": "a0", "weight": 2}], "quest_ids": ["a0", "a1", "new"]}
    with TestClient(create_app(FakeRegistry(quest_recommend=model))) as client:
        answer = client.post("/recommend", json=body, headers=bearer(SCORER_TOKEN)).json()
    assert answer["scores"].keys() == {"a1"}
    assert answer["model_version"] == model["version"]


def finished(returncode=0, stdout="", stderr=""):
    return lambda *_, **__: subprocess.CompletedProcess([], returncode, stdout, stderr)


def test_train_returns_what_the_trainer_measured(client, monkeypatch):
    monkeypatch.setattr(training.subprocess, "run", finished(stdout='noise\n{"fitted": false}\n'))
    answer = client.post("/train", json=TRAIN, headers=bearer(TRAINER_TOKEN))
    assert answer.json() == {"fitted": False}


def test_one_training_at_a_time(client):
    with training._running:
        answer = client.post("/train", json=TRAIN, headers=bearer(TRAINER_TOKEN))
    assert answer.status_code == 409


def test_a_failed_training_leaks_nothing_and_frees_the_lock(client, monkeypatch, caplog):
    secret = "postgresql://user:hunter2@db"
    failure = finished(1, stderr=f"psycopg2.OperationalError: {secret}")
    monkeypatch.setattr(training.subprocess, "run", failure)
    for _ in range(2):
        answer = client.post("/train", json=TRAIN, headers=bearer(TRAINER_TOKEN))
        assert answer.status_code == 500
        assert "hunter2" not in answer.text + caplog.text


def test_unknown_kind_is_refused(client):
    answer = client.post("/train", json={"kind": "os"}, headers=bearer(TRAINER_TOKEN))
    assert answer.status_code == 422
