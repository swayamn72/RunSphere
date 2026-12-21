"""Which model is live: the one a staff reviewer promoted in `ml_models`.

`ml.md` key constraint 4 says a model never promotes itself, so the newest file
on disk is not good enough: a candidate would go live the moment it was fitted.

A background thread reads the table. Requests never wait for the database,
because the caller only gives a score 800 ms.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

import psycopg2

from .anticheat.columns import FEATURE_COLUMNS
from .artifacts import ArtifactError, read_artifact

log = logging.getLogger("runsphere.ml")

KINDS = ("anticheat", "quest_recommend")
REFRESH_SECONDS = 30

LiveModels = dict[str, tuple[str, str | None]]


def read_live_models(database_url: str) -> LiveModels:
    """`{kind: (version, sha256)}` for every model that is live."""
    connection = psycopg2.connect(
        database_url, connect_timeout=5, options="-c statement_timeout=5000"
    )
    try:
        with connection.cursor() as cursor:
            cursor.execute(
                """
                SELECT kind, version, metrics->>'artifact_sha256'
                FROM ml_models
                WHERE promoted_at IS NOT NULL AND retired_at IS NULL
                """
            )
            return {kind: (version, sha256) for kind, version, sha256 in cursor.fetchall()}
    finally:
        connection.close()


class ModelRegistry:
    def __init__(self, directory: Path, read_live: Callable[[], LiveModels]) -> None:
        self._directory = directory
        self._read_live = read_live
        self._loaded: dict[str, dict[str, Any]] = {}
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def get(self, kind: str) -> dict[str, Any] | None:
        return self._loaded.get(kind)

    def refresh(self) -> None:
        try:
            live = self._read_live()
        except psycopg2.Error as error:
            # Keep serving what was promoted when we last knew. The exception's
            # own text can carry the connection string, so only its type is logged.
            log.warning("model registry unavailable (%s)", type(error).__name__)
            return
        loaded: dict[str, dict[str, Any]] = {}
        for kind in KINDS:
            if kind not in live:
                continue
            version, sha256 = live[kind]
            current = self._loaded.get(kind)
            if current and current["version"] == version:
                loaded[kind] = current
                continue
            try:
                artifact = read_artifact(self._directory, version, sha256)
                if kind == "anticheat" and artifact.get("feature_columns") != FEATURE_COLUMNS:
                    raise ArtifactError("model was fitted on a different set of columns")
            except ArtifactError as error:
                # No model rather than the previous one: that one was retired.
                log.error("cannot serve %s: %s", version, error)
                continue
            except Exception as error:
                log.error("cannot load %s (%s)", version, type(error).__name__)
                continue
            loaded[kind] = artifact
            log.info("serving %s", version)
        self._loaded = loaded

    def start(self) -> None:
        self.refresh()
        self._thread = threading.Thread(target=self._run, name="model-registry", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.wait(REFRESH_SECONDS):
            self.refresh()

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=10)
