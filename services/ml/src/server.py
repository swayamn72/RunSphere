"""The ML service: `/score`, `/recommend` and `/train` (`docs/ml.md`).

One app, because training writes the files scoring reads and a volume belongs to
one service.

It has opinions and no authority. What a score means for a claim is decided in
`packages/domain/src/ml-anticheat.ts`, which cannot express a rejection, and a
model goes live only when a staff reviewer promotes it.

Nothing about a run or a runner is logged.
"""

from __future__ import annotations

import hmac
import os
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from typing import Annotated, Any, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from .anticheat.columns import FEATURE_COLUMNS
from .anticheat.score import score_run
from .artifacts import artifact_dir
from .recommend.score import score_quests
from .registry import ModelRegistry, read_live_models
from .training import TrainingBusy, TrainingFailed, run_training

MIN_TOKEN_LENGTH = 32

Finite = Annotated[float, Field(allow_inf_nan=False)]
QuestId = Annotated[str, Field(min_length=1, max_length=64)]


class ScoreRequest(BaseModel):
    """Named columns and values, so a shifted vector is refused, not scored."""

    columns: list[str] = Field(min_length=1, max_length=64)
    values: list[Finite] = Field(min_length=1, max_length=64)


class ScoreResponse(BaseModel):
    anomaly: bool
    confidence: float | None = None
    model_version: str | None = None
    action: Literal["pass", "flag_for_review"]


class Interaction(BaseModel):
    quest_id: QuestId
    weight: Annotated[float, Field(ge=0, le=10, allow_inf_nan=False)]


class RecommendRequest(BaseModel):
    """What somebody has done, not who they are: no account id is accepted."""

    interactions: list[Interaction] = Field(default_factory=list, max_length=1000)
    quest_ids: list[QuestId] = Field(default_factory=list, max_length=200)


class RecommendResponse(BaseModel):
    """Scores by quest id. An absent id is one the model has no opinion on."""

    scores: dict[str, float]
    model_version: str | None = None


class TrainRequest(BaseModel):
    kind: Literal["anticheat", "quest_recommend"]


def _token(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if len(value) < MIN_TOKEN_LENGTH:
        # Refusing to start beats starting open (R2).
        raise RuntimeError(f"{name} must be set to at least {MIN_TOKEN_LENGTH} characters")
    return value


def _require(token: str) -> Callable[..., None]:
    expected = f"Bearer {token}".encode()

    def check(authorization: Annotated[str | None, Header()] = None) -> None:
        if not hmac.compare_digest((authorization or "").encode(), expected):
            raise HTTPException(status_code=401, detail="Unauthorized")

    return check


def create_app(registry: ModelRegistry | None = None) -> FastAPI:
    scorer_token = _token("ML_SCORER_TOKEN")
    trainer_token = _token("ML_TRAINER_TOKEN")
    if scorer_token == trainer_token:
        raise RuntimeError("ML_SCORER_TOKEN and ML_TRAINER_TOKEN must differ")
    directory = artifact_dir()
    if registry is None:
        database_url = os.environ.get("DATABASE_URL", "").strip()
        if not database_url:
            raise RuntimeError("DATABASE_URL must be set")
        registry = ModelRegistry(directory, lambda: read_live_models(database_url))
    models = registry

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        models.start()
        yield
        models.stop()

    app = FastAPI(
        title="RunSphere ML", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None
    )

    @app.exception_handler(RequestValidationError)
    def refuse(_: Request, __: RequestValidationError) -> JSONResponse:
        # The default answer repeats the input, which fails outright on a NaN.
        return JSONResponse(status_code=422, content={"detail": "Invalid request"})

    @app.get("/health")
    def health() -> dict[str, bool]:
        return {"ready": True}

    @app.post("/score", dependencies=[Depends(_require(scorer_token))])
    def score(request: ScoreRequest) -> ScoreResponse:
        if request.columns != FEATURE_COLUMNS or len(request.values) != len(FEATURE_COLUMNS):
            raise HTTPException(status_code=400, detail="feature columns do not match")
        model = models.get("anticheat")
        if model is None:
            # No version, which is what makes the caller discard the answer
            # (`ml.md` key constraint 5).
            return ScoreResponse(anomaly=False, action="pass")
        confidence = score_run(model, request.values)
        anomaly = confidence < 0
        return ScoreResponse(
            anomaly=anomaly,
            confidence=confidence,
            model_version=model["version"],
            action="flag_for_review" if anomaly else "pass",
        )

    @app.post("/recommend", dependencies=[Depends(_require(scorer_token))])
    def recommend(request: RecommendRequest) -> RecommendResponse:
        model = models.get("quest_recommend")
        if model is None:
            return RecommendResponse(scores={})
        weights = {entry.quest_id: entry.weight for entry in request.interactions}
        return RecommendResponse(
            scores=score_quests(model, weights, request.quest_ids),
            model_version=model["version"],
        )

    @app.post("/train", dependencies=[Depends(_require(trainer_token))])
    def train(request: TrainRequest) -> dict[str, Any]:
        """Fit a candidate and describe it. It does not go live here."""
        try:
            return run_training(request.kind, directory)
        except TrainingBusy as error:
            raise HTTPException(status_code=409, detail="A training is already running") from error
        except TrainingFailed as error:
            raise HTTPException(status_code=500, detail="Training failed") from error

    return app
