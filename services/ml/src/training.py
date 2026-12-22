"""Runs a trainer as its own process.

Fitting is minutes of CPU. Inside the server it would slow every `/score` that
arrives meanwhile, and its memory would never be handed back.
"""

from __future__ import annotations

import json
import logging
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

log = logging.getLogger("runsphere.ml")

TRAINERS = {"anticheat": "src.anticheat.train", "quest_recommend": "src.recommend.train"}
# Below the worker's 300 seconds, so it hears about a timeout instead of guessing.
TIMEOUT_SECONDS = 270
SERVICE_ROOT = Path(__file__).resolve().parent.parent


class TrainingBusy(Exception):
    pass


class TrainingFailed(Exception):
    pass


_running = threading.Lock()


def run_training(kind: str, directory: Path) -> dict[str, Any]:
    if not _running.acquire(blocking=False):
        raise TrainingBusy
    try:
        finished = subprocess.run(  # noqa: S603 - fixed module names, no shell
            [sys.executable, "-m", TRAINERS[kind], "--out", str(directory.resolve())],
            cwd=SERVICE_ROOT,
            capture_output=True,
            text=True,
            timeout=TIMEOUT_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise TrainingFailed("timed out") from error
    finally:
        _running.release()
    if finished.returncode != 0:
        # The last line names the exception type and nothing about any run.
        # Not the whole of stderr: a driver error can quote the connection.
        last = finished.stderr.strip().splitlines()[-1:] or ["no output"]
        log.error("%s trainer exited %d: %s", kind, finished.returncode, last[0].split(":")[0])
        raise TrainingFailed("trainer exited with an error")
    try:
        return json.loads(finished.stdout.strip().splitlines()[-1])
    except (IndexError, ValueError) as error:
        raise TrainingFailed("trainer printed no result") from error
