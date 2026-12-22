"""Fit the quest recommender (`ml.md` System 2).

It sees (account, quest, weight) and nothing else: no location, ever. Account
ids group the rows while fitting and are not written to the model file.
"""

from __future__ import annotations

import argparse
import json
import os
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np
import psycopg2
import scipy.sparse as sparse

from ..artifacts import write_artifact
from .als import ALPHA, REGULARIZATION, fit_item_factors
from .score import score_quests

# Mirrors QUEST_FLEET_INTERACTION_FLOOR in quest-recommendation.ts.
FLEET_INTERACTION_FLOOR = 500
# `ml.md`: "factors=64, iterations=20".
FACTORS = 64
ITERATIONS = 20
SEED = 42
# The length of the list the app shows, and the history it takes to get one.
TOP = 5
MIN_HISTORY = 3

Row = tuple[str, str, float]


def load_interactions(connection) -> list[Row]:
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT account_id::text, quest_version_id::text, weight
            FROM quest_interactions
            WHERE weight > 0
            ORDER BY account_id, quest_version_id
            """
        )
        return [(account, quest, float(weight)) for account, quest, weight in cursor.fetchall()]


def fit(rows: Sequence[Row]) -> dict[str, Any]:
    accounts = {value: index for index, value in enumerate(sorted({row[0] for row in rows}))}
    quests = {value: index for index, value in enumerate(sorted({row[1] for row in rows}))}
    matrix = sparse.csr_matrix(
        (
            [row[2] for row in rows],
            ([accounts[row[0]] for row in rows], [quests[row[1]] for row in rows]),
        ),
        shape=(len(accounts), len(quests)),
    )
    # More dimensions than quests adds work and no information.
    factors = fit_item_factors(matrix, min(FACTORS, len(quests)), ITERATIONS, SEED)
    return {"quest_index": quests, "item_factors": factors, "item_gram": factors.T @ factors}


def evaluate(rows: Sequence[Row]) -> dict[str, Any]:
    """Hide one quest per runner and see whether the model puts it in the top five.

    Beside it, the same test for "suggest whatever is popular". A model that does
    not beat that is not worth promoting.
    """
    history: dict[str, dict[str, float]] = {}
    for account, quest, weight in rows:
        history.setdefault(account, {})[quest] = weight
    chooser = np.random.default_rng(SEED)
    hidden = {
        account: sorted(done)[chooser.integers(len(done))]
        for account, done in history.items()
        # One more than the app asks for, since one is being hidden.
        if len(done) > MIN_HISTORY
    }
    kept = [row for row in rows if hidden.get(row[0]) != row[1]]
    if not hidden or not kept:
        return {"evaluated_accounts": 0, "hit_rate_top5": None, "popular_hit_rate_top5": None}

    model = fit(kept)
    quests = list(model["quest_index"])
    popularity: dict[str, float] = dict.fromkeys(quests, 0.0)
    for _, quest, _ in kept:
        popularity[quest] += 1

    def hit(scores: dict[str, float], target: str) -> bool:
        return target in sorted(scores, key=lambda quest: (-scores[quest], quest))[:TOP]

    model_hits = popular_hits = 0
    for account, target in hidden.items():
        done = {quest: weight for quest, weight in history[account].items() if quest != target}
        model_hits += hit(score_quests(model, done, quests), target)
        popular_hits += hit(
            {quest: count for quest, count in popularity.items() if quest not in done}, target
        )
    return {
        "evaluated_accounts": len(hidden),
        "hit_rate_top5": model_hits / len(hidden),
        "popular_hit_rate_top5": popular_hits / len(hidden),
    }


def train(rows: Sequence[Row], directory: Path) -> dict[str, Any]:
    if len(rows) < FLEET_INTERACTION_FLOOR:
        return {
            "fitted": False,
            "reason": "below_floor",
            "rows": len(rows),
            "floor": FLEET_INTERACTION_FLOOR,
        }
    evaluation = evaluate(rows)
    model = fit(rows)
    version = f"recommend_{datetime.now(UTC):%Y%m%d%H%M%S}"
    sha256 = write_artifact(directory, version, model)
    return {
        "fitted": True,
        "version": version,
        "trained_on_runs": len(rows),
        "metrics": {
            **evaluation,
            "artifact_sha256": sha256,
            "accounts": len({row[0] for row in rows}),
            "quests": len(model["quest_index"]),
            "factors": model["item_factors"].shape[1],
            "iterations": ITERATIONS,
            "regularization": REGULARIZATION,
            "alpha": ALPHA,
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Fit the quest recommender.")
    parser.add_argument("--out", default="artifacts", help="where to write the model file")
    arguments = parser.parse_args()
    connection = psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=10)
    try:
        rows = load_interactions(connection)
    finally:
        connection.close()
    print(json.dumps(train(rows, Path(arguments.out))))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
