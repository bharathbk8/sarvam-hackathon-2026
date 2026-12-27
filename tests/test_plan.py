import pytest

from server.plan import make_plan
from tests.fakes import FakeSarvam, FreeBudget

GOOD = ["heel_drops", "wall_push_ups", "small_knee_bends"] * 2


def moves(plan):
    return [item["move"] for item in plan["sets"]]


def plan(session="cooking", soreness=None, recent=(), **fake):
    sarvam = FakeSarvam(**fake)
    return make_plan(sarvam, FreeBudget(), session, soreness, "", list(recent)), sarvam


def test_uses_the_order_sarvam_picked():
    result, _ = plan(moves=GOOD)

    assert moves(result) == GOOD
    assert result["chosen_by"] == "sarvam-105b"


@pytest.mark.parametrize(
    "answer",
    [
        ["jumping_jacks"] * 6,
        GOOD[:3],
        ["heel_drops"] * 6,
        ["chair_stands", *GOOD[1:]],
        "not json",
        "[]",
        '{"moves": null}',
        '{"moves": [["heel_drops"]]}',
    ],
)
def test_an_unusable_pick_is_replaced_by_our_own_set(answer):
    result, _ = plan(moves=answer)

    assert result["chosen_by"] == "default"
    assert len(result["sets"]) == 6
    assert set(moves(result)) == {"wall_push_ups", "heel_drops", "small_knee_bends"}


def test_a_sore_knee_removes_knee_moves_even_if_sarvam_picks_them():
    result, sarvam = plan(soreness="sore_knee", moves=GOOD)

    assert set(moves(result)) == {"wall_push_ups", "heel_drops"}
    assert "small_knee_bends" not in str(sarvam.calls[0][1]["response_format"])


def test_chair_moves_stay_out_of_the_kitchen():
    assert "chair_stands" not in moves(plan(session="cooking", moves="")[0])
    assert "chair_stands" in moves(plan(session="free", moves="")[0])


def test_our_own_set_starts_with_a_different_move_than_last_time():
    first = moves(plan(moves="")[0])[0]
    second = moves(plan(moves="", recent=[first])[0])[0]

    assert first != second


def test_strength_sets_are_thirty_seconds():
    result, _ = plan(moves=GOOD)

    assert {item["seconds"] for item in result["sets"]} == {30}


def test_steps_last_ten_minutes_and_end_slowly_without_a_sarvam_call():
    result, sarvam = plan(session="steps")

    assert sum(item["seconds"] for item in result["sets"]) == 600
    assert result["sets"][-1]["move"] == "slow_steps"
    assert max(item["seconds"] for item in result["sets"]) == 120
    assert sarvam.calls == []


def test_steps_with_a_sore_knee_have_no_side_steps():
    result, _ = plan(session="steps", soreness="sore_knee")

    assert "side_steps" not in moves(result)
    assert sum(item["seconds"] for item in result["sets"]) == 600
