import numpy as np

from src.anticheat.columns import FEATURE_COLUMNS
from src.anticheat.score import score_run
from src.anticheat.train import TRAINING_SET_FLOOR, evaluate, train
from src.artifacts import read_artifact


def test_declines_below_the_floor(runs, tmp_path):
    rows, labels = runs
    result = train(rows[:1_999], labels[:1_999], tmp_path)
    assert result == {
        "fitted": False,
        "reason": "below_floor",
        "rows": 1_999,
        "floor": TRAINING_SET_FLOOR,
    }
    assert list(tmp_path.iterdir()) == []


def test_known_fraud_does_not_count_towards_the_floor(runs, tmp_path):
    rows, labels = runs
    labels = labels.copy()
    labels[:300] = "fraud"
    assert train(rows, labels, tmp_path)["rows"] == 1_900


def test_a_fitted_model_scores_the_odd_run_lower(runs, tmp_path):
    rows, labels = runs
    result = train(rows, labels, tmp_path)
    assert result["fitted"] and result["trained_on_runs"] == len(rows)
    assert 0 <= result["flag_rate"] < 0.09
    model = read_artifact(tmp_path, result["version"], result["metrics"]["artifact_sha256"])
    ordinary = score_run(model, [1.0] * len(FEATURE_COLUMNS))
    odd = score_run(model, [50.0] * len(FEATURE_COLUMNS))
    assert odd < 0 < ordinary


def test_flag_rate_shows_a_change_the_training_rows_would_hide(runs):
    # The point of the holdout: when newer runs look different, the rate moves.
    rows, labels = runs
    rows = rows.copy()
    rows[int(len(rows) * 0.8) :] *= 4
    assert evaluate(rows, labels)["flag_rate"] > 0.5


def test_reports_how_much_known_fraud_it_catches(runs):
    rows, labels = runs
    fraud = np.full((10, rows.shape[1]), 50.0)
    result = evaluate(
        np.vstack([rows, fraud]), np.concatenate([labels, np.array(["fraud"] * 10, dtype=object)])
    )
    assert result["known_fraud_runs"] == 10
    assert result["known_fraud_flagged_rate"] == 1.0
