import numpy as np
import pytest

from src.anticheat.columns import FEATURE_COLUMNS

SCORER_TOKEN = "scorer-" + "s" * 32
TRAINER_TOKEN = "trainer-" + "t" * 32


@pytest.fixture(autouse=True)
def service_env(monkeypatch, tmp_path):
    monkeypatch.setenv("ML_SCORER_TOKEN", SCORER_TOKEN)
    monkeypatch.setenv("ML_TRAINER_TOKEN", TRAINER_TOKEN)
    monkeypatch.setenv("ML_ARTIFACT_DIR", str(tmp_path))


@pytest.fixture(scope="session")
def runs():
    """Made-up feature rows. Not derived from anybody's run."""
    rows = np.random.default_rng(7).lognormal(0, 0.4, (2_200, len(FEATURE_COLUMNS)))
    labels = np.array(["legitimate"] * len(rows), dtype=object)
    labels[::20] = "suspicious"
    return rows, labels
