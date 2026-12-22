"""Writing and reading model files.

`joblib` files are pickles, and loading a pickle runs whatever is in it. So a
file is only loaded when its SHA-256 matches the one recorded in `ml_models`
when it was fitted: write access to the volume alone is not enough to run code.
"""

from __future__ import annotations

import hashlib
import io
import os
import re
from pathlib import Path
from typing import Any

import joblib

# The version comes from a database row and becomes a file name.
VERSION_PATTERN = re.compile(r"(anticheat|recommend)_[0-9]{14}")


class ArtifactError(Exception):
    """The file is missing, altered, or was built for something else."""


def artifact_dir() -> Path:
    return Path(os.environ.get("ML_ARTIFACT_DIR", "artifacts"))


def artifact_path(directory: Path, version: str) -> Path:
    if not VERSION_PATTERN.fullmatch(version):
        raise ArtifactError("model version is not one this service writes")
    return directory / f"{version}.joblib"


def write_artifact(directory: Path, version: str, content: dict[str, Any]) -> str:
    """Write the file whole or not at all, and return its SHA-256."""
    path = artifact_path(directory, version)
    buffer = io.BytesIO()
    joblib.dump({**content, "version": version}, buffer)
    data = buffer.getvalue()
    directory.mkdir(parents=True, exist_ok=True)
    partial = path.with_suffix(".partial")
    partial.write_bytes(data)
    os.replace(partial, path)
    return hashlib.sha256(data).hexdigest()


def read_artifact(directory: Path, version: str, expected_sha256: str | None) -> dict[str, Any]:
    path = artifact_path(directory, version)
    try:
        data = path.read_bytes()
    except OSError as error:
        raise ArtifactError("model file cannot be read") from error
    if not expected_sha256 or hashlib.sha256(data).hexdigest() != expected_sha256:
        raise ArtifactError("model file does not match its recorded checksum")
    # Hashed and loaded from the same bytes, so the file cannot change between.
    return joblib.load(io.BytesIO(data))
