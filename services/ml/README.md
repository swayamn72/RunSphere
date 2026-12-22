# `services/ml`: model training and scoring

Two models, described in [`docs/ml.md`](../../docs/ml.md). **Not deployed.**
[ADR-0013](../../docs/adr/0013-defer-ml-at-launch.md) keeps ML off at launch; with the URLs below unset
the API and worker behave as if this directory did not exist.

| Endpoint          | Token              | What it does                                                       |
| ----------------- | ------------------ | ------------------------------------------------------------------ |
| `POST /score`     | `ML_SCORER_TOKEN`  | Anti-cheat: nineteen numbers in, one score out (Isolation Forest). |
| `POST /recommend` | `ML_SCORER_TOKEN`  | Scores quests from the quests a runner has already done (ALS).     |
| `POST /train`     | `ML_TRAINER_TOKEN` | Fits a candidate of either kind and returns what it measured.      |
| `GET /health`     | none               | The process is up.                                                 |

It is one app because training writes the files that scoring reads.

## What it does not do

- **It never sees a GPS trace.** `packages/domain/src/ml-features.ts` turns a run into numbers, and it is
  the only definition of them. `tests/test_contract.py` fails if the column lists drift apart.
- **It never rejects a run.** `packages/domain/src/ml-anticheat.ts` decides what a score means and cannot
  express a rejection.
- **It never puts its own model live.** `/train` returns a candidate, the worker records it in
  `ml_models`, and an admin promotes it with `POST /v1/staff/ml/models/:modelId/promote`. Only the
  promoted model is served, within 30 seconds, and only if the file matches the SHA-256 recorded for it.
- **It keeps nothing about an account.** `/recommend` is sent a history and no name, and the model file
  holds quests only, so erasing an account leaves nothing here (ADR-0012).

## Environment

| Variable                              | Needed | Notes                                                                  |
| ------------------------------------- | ------ | ---------------------------------------------------------------------- |
| `ML_SCORER_TOKEN`, `ML_TRAINER_TOKEN` | yes    | At least 32 characters, and different. It won't start without.         |
| `DATABASE_URL`                        | yes    | Reads only: `ml_models`, `ml_run_features`, `quest_interactions`.      |
| `ML_ARTIFACT_DIR`                     | no     | Model files. Must survive a restart. The image uses `/data/artifacts`. |
| `PORT`                                | no     | 8081 in the image.                                                     |

## Running it

Python 3.12, which is what CI and the image use.

```bash
cd services/ml
python -m venv .venv && . .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
uvicorn src.server:create_app --factory --port 8081
```

Tests: `ruff check . && ruff format --check . && pytest`. The database test needs
`ML_TEST_DATABASE_URL`, a migrated PostGIS database made for tests; it skips without one, except in CI.

## Reading a candidate before promoting it

`GET /v1/staff/ml/models` returns what `/train` measured, in `metrics`.

- **Anti-cheat.** `flagRate` is the share of the newest 20% of honest runs that a model fitted on the
  older ones scores below zero. Around 3% is expected. `known_fraud_flagged_rate` is the share of
  staff-confirmed fraud it would have caught.
- **Quests.** `hit_rate_top5` should beat `popular_hit_rate_top5`. If it doesn't, "show what's popular"
  is the better model.

Promoting an earlier model again is the way back from a bad one.

## Before this is ever switched on

1. **Choose the hold threshold from real data.** `ml-anticheat.ts` holds below -0.3, but an Isolation
   Forest almost never scores that low: in a check on made-up runs even absurd inputs only reached -0.33,
   and the oddest of 3,000 training rows about -0.09. As it stands nothing would be held. `metrics` carries
   `hold_rate` and `holdout_score_percentiles` to choose from.
2. **Decide what a hold does.** Today the claim route stores the score and flag, and the claim goes
   ahead. There is no review queue for flagged runs, and no admin screen for models.
3. Reach 2,000 labelled runs for anti-cheat and 500 quest interactions for quests. Below that the
   trainer declines.
4. Give it a volume. Railway mounts volumes as root, and the image runs as a normal user, so the
   volume's ownership needs sorting out first.
