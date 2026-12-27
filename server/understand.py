"""Turns a spoken answer into one simple meaning.

Saaras writes down what she said. Prism says how likely each meaning is.
Going on needs a confident answer. Stopping does not.

We do not send Saaras a list of expected words. In our tests it then heard
those words in plain noise, so the coach would have gone on by itself.
"""

import array
import io
import json
import sys
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from sarvamai import SarvamAI

RUPEES_PER_SECOND = 0.49 / 60
PRISM_COST = 0.005  # up to 1,250 tokens at 4 rupees per million. Ours use about 300
MAX_SECONDS = 10
SAMPLE_RATE = 16000
SILENT_PEAK = 200  # out of 32,767. A muted microphone gives 0, speech gives thousands
GO_ON_AT = 0.6
WARN_AT = 0.4

LINES = json.loads((Path(__file__).parent.parent / "shared" / "lines.json").read_text("utf-8"))

MEANINGS = {
    "five_minutes": "She has a few minutes now, for example while food cooks",
    "eaten": "She has finished a meal",
    "free": "She is free or resting now, for example watching TV",
    "fine": "Nothing hurts, she feels fine",
    "sore_knee": "Her knee or leg hurts",
    "sore_shoulder": "Her shoulder, arm, elbow or wrist hurts",
    "now": "She wants to start now",
    "later": "She wants to start later, or in 15 minutes",
    "ready": "She is ready to go on",
    "done": "She finished the exercise, or wants the next one",
    "tired": "She is tired, or wants a rest or something easier",
    "pain": "Any part of her body hurts or aches, such as the arm, hand, knee, leg, back, chest or head",
    "dizzy": "She feels dizzy, faint, sick or short of breath",
    "stop": "She wants to stop, or does not want to exercise",
    "unclear": (
        "Not an answer to the coach: talk to another person, TV or radio, cooking talk, or no clear meaning"
    ),
}
OTHER_PAIN = "Something else hurts, such as the chest, back or head, or she feels pain"
WARNINGS = ("pain", "dizzy", "stop")

QUESTIONS = {
    "start": ("five_minutes", "eaten", "free"),
    "hurts": ("fine", "sore_knee", "sore_shoulder"),
    "steps_when": ("now", "later"),
    "set_end": ("done", "tired"),
    "ready": ("ready",),
}


class BadClip(ValueError):
    """The recording cannot be used."""


class Charges(Protocol):
    def charge(self, cost: float) -> None: ...


@dataclass(frozen=True)
class Answer:
    meaning: str
    text: str


def understand(sarvam: SarvamAI, budget: Charges, clip: bytes, question: str, language: str) -> Answer:
    samples = _read(clip)
    if max(abs(sample) for sample in samples) < SILENT_PEAK:
        return Answer("unclear", "")

    budget.charge(len(samples) / SAMPLE_RATE * RUPEES_PER_SECOND)
    heard = sarvam.speech_to_text.transcribe(
        file=("answer.wav", clip, "audio/wav"),
        model="saaras:v4",
        mode="transcribe",
        language_code=language,
    )
    text = heard.transcript.strip()
    if not text:
        return Answer("unclear", "")

    budget.charge(PRISM_COST)
    decision = sarvam.decisions.create(
        model="sarvam-prism",
        state={"coach_asked": LINES[f"ask_{question}"]["en"], "heard": text[:300]},
        questions={
            "meaning": {
                "type": "choice",
                "instructions": "What does the reply mean?",
                "criteria": _options(question),
            }
        },
    )
    return Answer(_choose(decision.answers["meaning"].probabilities), text)


def _options(question: str) -> dict[str, str]:
    options = {name: MEANINGS[name] for name in (*QUESTIONS[question], *WARNINGS, "unclear")}
    if "sore_knee" in options:
        options["pain"] = OTHER_PAIN
    return options


def _choose(chances: dict[str, float]) -> str:
    warnings = {name: chances.get(name, 0.0) for name in WARNINGS}
    if sum(warnings.values()) >= WARN_AT:
        return max(warnings, key=warnings.get)
    best = max(chances, key=chances.get)
    return best if chances[best] >= GO_ON_AT else "unclear"


def _read(clip: bytes) -> array.array:
    try:
        with wave.open(io.BytesIO(clip)) as audio:
            shape = (audio.getnchannels(), audio.getsampwidth(), audio.getframerate())
            frames = audio.readframes(audio.getnframes())
    except (wave.Error, EOFError) as error:
        raise BadClip("not a WAV recording") from error
    if shape != (1, 2, SAMPLE_RATE):
        raise BadClip("the recording must be mono, 16-bit and 16 kHz")
    samples = array.array("h", frames[: len(frames) // 2 * 2])
    if sys.byteorder == "big":
        samples.byteswap()
    if not 0 < len(samples) <= MAX_SECONDS * SAMPLE_RATE:
        raise BadClip(f"the recording must be {MAX_SECONDS} seconds or less")
    return samples
