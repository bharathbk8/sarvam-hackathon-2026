"""A stand-in for Sarvam, so tests need no key and use no credits."""

import io
import json
import wave
from types import SimpleNamespace


def wav(seconds: float = 1.0, rate: int = 16000, sample: bytes = b"\x00\x10") -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(rate)
        audio.writeframes(sample * int(seconds * rate))
    return out.getvalue()


class FakeSarvam:
    def __init__(self, text="ஆமாம்", probabilities=None, moves=None, error=None):
        self.calls = []
        self.text = text
        self.probabilities = probabilities or {}
        self.moves = moves
        self.error = error
        self.speech_to_text = SimpleNamespace(transcribe=self._transcribe)
        self.decisions = SimpleNamespace(create=self._decide)
        self.chat = SimpleNamespace(completions_v2=self._chat)

    def _record(self, name, request):
        self.calls.append((name, request))
        if self.error:
            raise self.error

    def _transcribe(self, **request):
        self._record("saaras", request)
        return SimpleNamespace(transcript=self.text, language_code="ta-IN")

    def _decide(self, **request):
        self._record("prism", request)
        options = request["questions"]["meaning"]["criteria"]
        chances = {name: self.probabilities.get(name, 0.0) for name in options}
        return SimpleNamespace(answers={"meaning": SimpleNamespace(probabilities=chances)})

    def _chat(self, **request):
        self._record("105b", request)
        content = self.moves if isinstance(self.moves, str) else json.dumps({"moves": self.moves})
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])

    def names(self):
        return [name for name, _ in self.calls]


class FreeBudget:
    def __init__(self):
        self.charged = []

    def charge(self, cost):
        self.charged.append(cost)
