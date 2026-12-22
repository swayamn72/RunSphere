import psycopg2
import pytest

from src.anticheat.columns import FEATURE_COLUMNS
from src.artifacts import ArtifactError, artifact_path, read_artifact, write_artifact
from src.registry import ModelRegistry

OLD, NEW = "anticheat_20260101000000", "anticheat_20260201000000"


def save(directory, version, columns=FEATURE_COLUMNS):
    return write_artifact(directory, version, {"feature_columns": columns})


def test_serves_the_promoted_model_not_the_newest(tmp_path):
    sha256 = save(tmp_path, OLD)
    save(tmp_path, NEW)
    registry = ModelRegistry(tmp_path, lambda: {"anticheat": (OLD, sha256)})
    registry.refresh()
    assert registry.get("anticheat")["version"] == OLD
    assert registry.get("quest_recommend") is None


def test_follows_promotion_and_retirement(tmp_path):
    live = {"anticheat": (OLD, save(tmp_path, OLD))}
    registry = ModelRegistry(tmp_path, lambda: live)
    registry.refresh()
    live["anticheat"] = (NEW, save(tmp_path, NEW))
    registry.refresh()
    assert registry.get("anticheat")["version"] == NEW
    live.clear()
    registry.refresh()
    assert registry.get("anticheat") is None


def test_refuses_an_altered_or_unrecorded_file(tmp_path):
    sha256 = save(tmp_path, OLD)
    path = artifact_path(tmp_path, OLD)
    path.write_bytes(path.read_bytes() + b"x")
    for recorded in (sha256, None):
        registry = ModelRegistry(tmp_path, lambda recorded=recorded: {"anticheat": (OLD, recorded)})
        registry.refresh()
        assert registry.get("anticheat") is None


def test_refuses_a_model_with_other_columns(tmp_path):
    sha256 = save(tmp_path, OLD, FEATURE_COLUMNS[::-1])
    registry = ModelRegistry(tmp_path, lambda: {"anticheat": (OLD, sha256)})
    registry.refresh()
    assert registry.get("anticheat") is None


def test_keeps_serving_when_the_database_is_away(tmp_path):
    answers = [{"anticheat": (OLD, save(tmp_path, OLD))}]

    def read():
        if not answers:
            raise psycopg2.OperationalError("down")
        return answers.pop()

    registry = ModelRegistry(tmp_path, read)
    registry.refresh()
    registry.refresh()
    assert registry.get("anticheat")["version"] == OLD


@pytest.mark.parametrize("version", ["../../etc/passwd", "anticheat_1", f"{OLD}/x", ""])
def test_a_version_cannot_name_another_path(tmp_path, version):
    with pytest.raises(ArtifactError):
        read_artifact(tmp_path, version, "0" * 64)
