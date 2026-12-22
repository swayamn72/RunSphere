"""Fit an anti-cheat Isolation Forest (`ml.md` System 1, Phase 2).

Unsupervised, so it learns what normal looks like without the labelled fraud
nobody has at launch.

  * **It does not train on fraud.** Runs staff labelled `fraud` are only used to
    measure how many of them the candidate would have caught.
  * **It does not promote itself.** It writes a file and prints its numbers.
  * **It never sees a GPS trace.** It reads nineteen numeric columns.
"""

from __future__ import annotations

import argparse
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np
import psycopg2
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler

from ..artifacts import write_artifact
from .columns import FEATURE_COLUMNS, SQL_COLUMNS

# `ml.md`: "We expect ~3% of runs to be anomalous".
CONTAMINATION = 0.03
N_ESTIMATORS = 200
RANDOM_STATE = 42

# Mirrors ML_TRAINING_SET_FLOOR in ml-anticheat.ts.
TRAINING_SET_FLOOR = 2_000
# Mirrors ML_HOLD_THRESHOLD in ml-anticheat.ts. Reported on, never applied here.
HOLD_THRESHOLD = -0.3
# Six months (`ml.md` Phase 4). `ml-retrain-job.ts` counts the same window.
TRAINING_WINDOW_DAYS = 180

HOLDOUT_SHARE = 0.2
# Fewer than this and a flag rate is noise.
HOLDOUT_FLOOR = 100

Fitted = tuple[StandardScaler, IsolationForest]


def load_features(connection) -> tuple[np.ndarray, np.ndarray]:
    """Feature rows, oldest first, and their labels."""
    with connection.cursor() as cursor:
        cursor.execute(
            f"""
            SELECT label, {", ".join(SQL_COLUMNS)}
            FROM ml_run_features
            WHERE extracted_at > now() - make_interval(days => %s)
            ORDER BY extracted_at, id
            """,  # noqa: S608 - column names are constants in columns.py
            (TRAINING_WINDOW_DAYS,),
        )
        rows = cursor.fetchall()
    labels = np.array([row[0] for row in rows], dtype=object)
    features = np.array([row[1:] for row in rows], dtype=float).reshape(-1, len(SQL_COLUMNS))
    # Zeroed, not dropped: a run that reported no GPS accuracy is a real run.
    return np.nan_to_num(features, nan=0.0, posinf=0.0, neginf=0.0), labels


def fit(features: np.ndarray) -> Fitted:
    scaler = StandardScaler().fit(features)
    model = IsolationForest(
        n_estimators=N_ESTIMATORS, contamination=CONTAMINATION, random_state=RANDOM_STATE
    ).fit(scaler.transform(features))
    return scaler, model


def decisions(fitted: Fitted, features: np.ndarray) -> np.ndarray:
    scaler, model = fitted
    return model.decision_function(scaler.transform(features))


def evaluate(features: np.ndarray, labels: np.ndarray) -> dict[str, Any] | None:
    """What a model fitted on the older runs says about the newer ones.

    Measured on runs the model was not fitted on. On its own training data the
    flag rate is CONTAMINATION by construction, so a check on that number would
    pass every model.
    """
    usable = features[labels != "fraud"]
    usable_labels = labels[labels != "fraud"]
    split = int(len(usable) * (1 - HOLDOUT_SHARE))
    holdout = usable[split:][usable_labels[split:] == "legitimate"]
    if len(holdout) < HOLDOUT_FLOOR:
        return None
    fitted = fit(usable[:split])
    scores = decisions(fitted, holdout)
    fraud = features[labels == "fraud"]
    return {
        "flag_rate": float((scores < 0).mean()),
        "hold_rate": float((scores < HOLD_THRESHOLD).mean()),
        "holdout_runs": len(holdout),
        # What a hold threshold would have to be to catch the oddest 0.1%, 1%
        # and 3% of legitimate runs. An Isolation Forest rarely scores below
        # -0.3 at all, so the threshold needs choosing from these.
        "holdout_score_percentiles": {
            name: float(np.percentile(scores, share))
            for name, share in (("p0_1", 0.1), ("p1", 1), ("p3", 3), ("p50", 50))
        },
        "known_fraud_runs": len(fraud),
        "known_fraud_flagged_rate": (
            float((decisions(fitted, fraud) < 0).mean()) if len(fraud) else None
        ),
    }


def train(features: np.ndarray, labels: np.ndarray, directory: Path) -> dict[str, Any]:
    normal = features[labels != "fraud"]
    evaluation = evaluate(features, labels) if len(normal) >= TRAINING_SET_FLOOR else None
    if evaluation is None:
        # Not an error (`ml.md` key constraint 5).
        return {
            "fitted": False,
            "reason": "below_floor",
            "rows": len(normal),
            "floor": TRAINING_SET_FLOOR,
        }

    # The holdout has done its job; the candidate itself learns from every run.
    scaler, model = fit(normal)
    version = f"anticheat_{datetime.now(UTC):%Y%m%d%H%M%S}"
    sha256 = write_artifact(
        directory,
        version,
        # The column order travels with the model and is checked when it loads.
        {"model": model, "scaler": scaler, "feature_columns": FEATURE_COLUMNS},
    )
    return {
        "fitted": True,
        "version": version,
        "trained_on_runs": len(normal),
        "flag_rate": evaluation.pop("flag_rate"),
        "metrics": {
            **evaluation,
            "artifact_sha256": sha256,
            "contamination": CONTAMINATION,
            "n_estimators": N_ESTIMATORS,
            "features": len(FEATURE_COLUMNS),
            "window_days": TRAINING_WINDOW_DAYS,
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Fit the anti-cheat model.")
    parser.add_argument("--out", default="artifacts", help="where to write the model file")
    arguments = parser.parse_args()
    connection = psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=10)
    try:
        features, labels = load_features(connection)
    finally:
        connection.close()
    print(json.dumps(train(features, labels, Path(arguments.out))))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
