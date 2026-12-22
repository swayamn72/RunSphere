"""One run, one number. More negative is more anomalous."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import numpy as np


def score_run(artifact: dict[str, Any], values: Sequence[float]) -> float:
    scaled = artifact["scaler"].transform(np.array([values], dtype=float))
    return float(artifact["model"].decision_function(scaled)[0])
