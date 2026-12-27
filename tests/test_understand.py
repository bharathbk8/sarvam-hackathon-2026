import pytest

from server.understand import BadClip, understand
from tests.fakes import FakeSarvam, FreeBudget, wav


def ask(question="set_end", clip=None, budget=None, **fake):
    sarvam = FakeSarvam(**fake)
    answer = understand(sarvam, budget or FreeBudget(), clip or wav(), question, "ta-IN")
    return answer, sarvam


def test_a_clear_answer_is_understood():
    answer, sarvam = ask(text="முடிஞ்சது", probabilities={"done": 0.95})

    assert (answer.meaning, answer.text) == ("done", "முடிஞ்சது")
    assert sarvam.names() == ["saaras", "prism"]


def test_an_unsure_answer_never_means_go_on():
    answer, _ = ask(probabilities={"done": 0.55, "tired": 0.35})

    assert answer.meaning == "unclear"


def test_a_likely_warning_wins_over_going_on():
    answer, _ = ask(probabilities={"done": 0.58, "pain": 0.22, "dizzy": 0.2})

    assert answer.meaning == "pain"


def test_silence_is_unclear_and_skips_the_second_call():
    answer, sarvam = ask(text="  ")

    assert answer.meaning == "unclear"
    assert sarvam.names() == ["saaras"]


def test_only_answers_that_fit_the_question_are_offered():
    _, sarvam = ask(question="steps_when", probabilities={"later": 0.9})

    options = sarvam.calls[1][1]["questions"]["meaning"]["criteria"]
    assert {"now", "later", "stop", "unclear"} <= set(options)
    assert "eaten" not in options


def test_the_cost_follows_the_length_of_the_clip():
    short, long = FreeBudget(), FreeBudget()
    ask(clip=wav(1), budget=short, text="")
    ask(clip=wav(6), budget=long, text="")

    assert long.charged[0] == pytest.approx(6 * short.charged[0])


@pytest.mark.parametrize("clip", [b"not audio", b"", wav(11), wav(0)])
def test_unusable_clips_never_reach_sarvam(clip):
    sarvam = FakeSarvam()
    with pytest.raises(BadClip):
        understand(sarvam, FreeBudget(), clip, "set_end", "ta-IN")

    assert sarvam.calls == []


@pytest.mark.parametrize("question", ["start", "steps_when", "set_end", "ready"])
def test_pain_covers_the_whole_body_when_sore_spots_are_not_offered(question):
    _, sarvam = ask(question=question, probabilities={"pain": 0.9})

    options = sarvam.calls[1][1]["questions"]["meaning"]["criteria"]
    assert "any part of her body" in options["pain"].lower()
    assert "sore_knee" not in options


def test_no_word_list_is_sent_because_noise_would_come_back_as_an_answer():
    _, sarvam = ask(text="")

    assert "keyterms" not in sarvam.calls[0][1]


def test_a_silent_recording_costs_nothing():
    budget = FreeBudget()
    answer, sarvam = ask(clip=wav(3, sample=b"\x05\x00"), budget=budget, text="ஆமாம்")

    assert answer.meaning == "unclear"
    assert sarvam.calls == []
    assert budget.charged == []


def test_prism_sees_the_question_the_coach_really_asked():
    _, sarvam = ask(question="start", probabilities={"eaten": 0.9})

    assert "have you eaten" in sarvam.calls[1][1]["state"]["coach_asked"]
