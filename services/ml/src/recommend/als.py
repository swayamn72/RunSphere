"""Implicit-feedback matrix factorisation (Hu, Koren and Volinsky, 2008).

Written out because the `implicit` package has no wheel for Python 3.12 and
needs a compiler, and this is the whole algorithm at our size.
"""

from __future__ import annotations

import numpy as np
import scipy.sparse as sparse

REGULARIZATION = 1.0
# How much more an interaction counts than the absence of one.
ALPHA = 10.0


def solve_row(
    factors: np.ndarray, gram: np.ndarray, positions: np.ndarray, weights: np.ndarray
) -> np.ndarray:
    """The taste vector that best explains one row, given the other side."""
    seen = factors[positions]
    confidence = ALPHA * weights
    left = gram + (seen.T * confidence) @ seen + REGULARIZATION * np.eye(factors.shape[1])
    return np.linalg.solve(left, seen.T @ (1 + confidence))


def _solve_side(matrix: sparse.csr_matrix, factors: np.ndarray) -> np.ndarray:
    gram = factors.T @ factors
    solved = np.zeros((matrix.shape[0], factors.shape[1]))
    for row in range(matrix.shape[0]):
        start, end = matrix.indptr[row], matrix.indptr[row + 1]
        if start < end:
            solved[row] = solve_row(
                factors, gram, matrix.indices[start:end], matrix.data[start:end]
            )
    return solved


def fit_item_factors(
    matrix: sparse.csr_matrix, factors: int, iterations: int, seed: int
) -> np.ndarray:
    """Vectors for the columns. The row (account) vectors are thrown away."""
    items = np.random.default_rng(seed).normal(0, 0.1, (matrix.shape[1], factors))
    by_item = matrix.T.tocsr()
    for _ in range(iterations):
        items = _solve_side(by_item, _solve_side(matrix, items))
    return items
