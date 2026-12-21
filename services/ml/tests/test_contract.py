"""The TypeScript side holds the same lists and numbers. Nothing else would notice drift."""

import re
from pathlib import Path

import pytest

from src.anticheat import train as anticheat
from src.anticheat.columns import FEATURE_COLUMNS, SQL_COLUMNS
from src.recommend import train as recommend

DOMAIN = Path(__file__).resolve().parents[3] / "packages/domain/src"


def source(name: str) -> str:
    return (DOMAIN / name).read_text(encoding="utf-8")


def constant(name: str, file: str) -> float:
    found = re.search(rf"export const {name} = (-?[\d_.]+);", source(file))
    assert found, f"{name} is not in {file}"
    return float(found[1].replace("_", ""))


def test_columns_match_in_order():
    block = re.search(r"ML_FEATURE_COLUMNS[^=]*= \[(.*?)\];", source("ml-features.ts"), re.S)
    assert re.findall(r"'(\w+)'", block[1]) == FEATURE_COLUMNS


def test_sql_columns_are_the_same_names():
    def camel(name: str) -> str:
        return re.sub(r"_(\w)", lambda match: match[1].upper(), name)

    assert [camel(name) for name in SQL_COLUMNS] == FEATURE_COLUMNS


@pytest.mark.parametrize(
    ("ours", "name", "file"),
    [
        (anticheat.TRAINING_SET_FLOOR, "ML_TRAINING_SET_FLOOR", "ml-anticheat.ts"),
        (anticheat.HOLD_THRESHOLD, "ML_HOLD_THRESHOLD", "ml-anticheat.ts"),
        (
            recommend.FLEET_INTERACTION_FLOOR,
            "QUEST_FLEET_INTERACTION_FLOOR",
            "quest-recommendation.ts",
        ),
        (recommend.TOP, "QUEST_RECOMMENDATION_LIMIT", "quest-recommendation.ts"),
        (recommend.MIN_HISTORY, "QUEST_COLD_START_INTERACTIONS", "quest-recommendation.ts"),
    ],
)
def test_shared_numbers_match(ours, name, file):
    assert ours == constant(name, file)
