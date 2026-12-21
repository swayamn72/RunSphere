import numpy as np

from src.artifacts import read_artifact
from src.recommend.score import score_quests
from src.recommend.train import fit, train


def two_crowds():
    """Half the runners like quests a*, half like b*. Nobody does all of theirs."""
    chooser = np.random.default_rng(3)
    rows = []
    for number in range(120):
        crowd = "a" if number % 2 else "b"
        for quest in chooser.choice(10, 6, replace=False):
            rows.append((f"account-{number}", f"{crowd}{quest}", 2.0))
    return rows


def test_suggests_what_similar_runners_did():
    model = fit(two_crowds())
    everything = [f"{crowd}{quest}" for crowd in "ab" for quest in range(10)]
    scores = score_quests(model, {"a0": 2, "a1": 2, "a2": 1}, everything)
    assert min(scores[f"a{n}"] for n in range(3, 10)) > max(scores[f"b{n}"] for n in range(10))
    assert not {"a0", "a1", "a2"} & scores.keys()


def test_has_no_opinion_without_usable_history():
    model = fit(two_crowds())
    assert score_quests(model, {}, ["a1"]) == {}
    assert score_quests(model, {"never-seen": 2}, ["a1"]) == {}
    assert score_quests(model, {"a0": 0}, ["a1"]) == {}


def test_leaves_out_a_quest_it_has_never_seen():
    assert score_quests(fit(two_crowds()), {"a0": 2}, ["a1", "brand-new"]).keys() == {"a1"}


def test_model_file_holds_no_account(tmp_path):
    result = train(two_crowds(), tmp_path)
    data = (tmp_path / f"{result['version']}.joblib").read_bytes()
    assert b"account-" not in data
    model = read_artifact(tmp_path, result["version"], result["metrics"]["artifact_sha256"])
    assert model.keys() == {"version", "quest_index", "item_factors", "item_gram"}


def test_is_measured_against_plain_popularity(tmp_path):
    metrics = train(two_crowds(), tmp_path)["metrics"]
    assert metrics["evaluated_accounts"] == 120
    assert metrics["hit_rate_top5"] > metrics["popular_hit_rate_top5"]


def test_declines_below_the_floor(tmp_path):
    assert train(two_crowds()[:499], tmp_path)["fitted"] is False
