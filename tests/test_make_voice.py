import base64
import json
from types import SimpleNamespace

import pytest

from server.budget import BudgetSpent
from tests.fakes import FreeBudget
from tools.make_voice import make_voice


class FakeBulbul:
    def __init__(self):
        self.requests = []
        self.text_to_speech = SimpleNamespace(convert=self._convert)

    def _convert(self, **request):
        self.requests.append(request)
        return SimpleNamespace(audios=[base64.b64encode(b"sound").decode()])


LINES = {"hello": {"en": "Hello", "ta-IN": "வணக்கம்"}, "bye": {"en": "Bye", "ta-IN": "போய் வருகிறேன்"}}


def test_saves_one_sound_file_for_each_line(tmp_path):
    made = make_voice(FakeBulbul(), FreeBudget(), LINES, "ta-IN", tmp_path)

    assert made == ["hello", "bye"]
    assert (tmp_path / "ta-IN" / "hello.mp3").read_bytes() == b"sound"


def test_a_second_run_only_makes_changed_lines(tmp_path):
    make_voice(FakeBulbul(), FreeBudget(), LINES, "ta-IN", tmp_path)
    changed = json.loads(json.dumps(LINES))
    changed["bye"]["ta-IN"] = "நாளை பார்க்கலாம்"
    bulbul = FakeBulbul()

    assert make_voice(bulbul, FreeBudget(), changed, "ta-IN", tmp_path) == ["bye"]
    assert len(bulbul.requests) == 1


def test_stops_before_the_call_when_credits_are_spent(tmp_path):
    class Empty:
        def charge(self, cost):
            raise BudgetSpent

    bulbul = FakeBulbul()
    with pytest.raises(BudgetSpent):
        make_voice(bulbul, Empty(), LINES, "ta-IN", tmp_path)
    assert bulbul.requests == []
