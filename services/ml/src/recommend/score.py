"""Scores for quests, from the quests somebody has already done.

Their taste vector is worked out here, per request, from the interactions the
caller sends. So the model file holds nothing about any account: deleting an
account needs no retraining (ADR-0012), and somebody new since the last training
gets scores too.

It does not rank, cap or filter by distance: `quest-recommendation.ts` does.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np

from .als import solve_row


def score_quests(
    artifact: dict[str, Any], weights: Mapping[str, float], quest_ids: Sequence[str]
) -> dict[str, float]:
    index: dict[str, int] = artifact["quest_index"]
    factors: np.ndarray = artifact["item_factors"]
    done = [(index[quest], weight) for quest, weight in weights.items() if quest in index]
    done = [(position, weight) for position, weight in done if weight > 0]
    if not done:
        return {}
    taste = solve_row(
        factors,
        artifact["item_gram"],
        np.array([position for position, _ in done]),
        np.array([weight for _, weight in done]),
    )
    return {
        quest: float(factors[index[quest]] @ taste)
        for quest in quest_ids
        if quest in index and quest not in weights
    }
