from types import SimpleNamespace

import pytest
from sarvamai.core.api_error import ApiError

import transcribe as app


class FakeSpeech:
    def __init__(self, error=None):
        self.error = error
        self.request = None

    def transcribe(self, **request):
        self.request = request
        if self.error:
            raise self.error
        return SimpleNamespace(transcript="வணக்கம்", language_code="ta-IN")


@pytest.fixture
def clip(tmp_path):
    path = tmp_path / "clip.wav"
    path.write_bytes(b"audio")
    return path


@pytest.fixture(autouse=True)
def no_real_key(monkeypatch):
    monkeypatch.setattr(app, "load_dotenv", lambda *_: None)
    monkeypatch.delenv("SARVAM_API_KEY", raising=False)


def test_sends_the_clip_to_saaras_v4(clip):
    speech = FakeSpeech()

    text, language = app.transcribe(SimpleNamespace(speech_to_text=speech), clip)

    assert (text, language) == ("வணக்கம்", "ta-IN")
    assert speech.request["model"] == "saaras:v4"
    assert speech.request["language_code"] == "unknown"
    assert speech.request["file"][0] == "clip.wav"


def test_missing_file_is_reported(tmp_path, capsys):
    assert app.main([str(tmp_path / "nothing.wav")]) == 1
    assert "File not found" in capsys.readouterr().err


def test_missing_key_is_reported(clip, capsys):
    assert app.main([str(clip)]) == 1
    assert "SARVAM_API_KEY is missing" in capsys.readouterr().err


def test_sarvam_error_is_reported(clip, capsys, monkeypatch):
    speech = FakeSpeech(ApiError(status_code=402, body="no credits"))
    monkeypatch.setenv("SARVAM_API_KEY", "test-value")
    monkeypatch.setattr(app, "SarvamAI", lambda **_: SimpleNamespace(speech_to_text=speech))

    assert app.main([str(clip)]) == 1
    assert "error 402" in capsys.readouterr().err
