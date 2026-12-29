"""Oversized requests are refused before they are read into memory."""

import asyncio
import json

import pytest
from fastapi.testclient import TestClient

from server.app import FORM_BYTES, MAX_BYTES, OTHER_BYTES, create_app
from server.limiter import Limiter
from tests.fakes import FakeSarvam, FreeBudget, wav

CLIP_PATH = "/api/understand"
FORM = "multipart/form-data; boundary=x"


def app(sarvam=None):
    return create_app(sarvam or FakeSarvam(), FreeBudget(), [Limiter(limit=100, seconds=60)])


def stream(path, chunks, headers=(), content_type="application/json", cut_off=False):
    """Send a body piece by piece, as a server would pass it on.

    Returns the status, the answer and how many pieces were read.
    """
    waiting = list(chunks)
    total = len(waiting)
    sent = []
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [(b"content-type", content_type.encode()), *headers],
        "client": ("203.0.113.7", 1234),
        "server": ("test", 80),
    }

    async def receive():
        if not waiting:
            return {"type": "http.disconnect"}
        chunk = waiting.pop(0)
        return {"type": "http.request", "body": chunk, "more_body": bool(waiting) or cut_off}

    async def send(message):
        sent.append(message)

    asyncio.run(app()(scope, receive, send))
    body = b"".join(message.get("body", b"") for message in sent[1:])
    status = sent[0]["status"] if sent else None
    return status, json.loads(body) if body else None, total - len(waiting)


@pytest.mark.parametrize(
    ("path", "limit"),
    [(CLIP_PATH, MAX_BYTES + FORM_BYTES), ("/api/plan", OTHER_BYTES), ("/api/health", OTHER_BYTES), ("/x", OTHER_BYTES)],
)
def test_a_declared_length_over_the_limit_is_refused_unread(path, limit):
    status, answer, read = stream(path, [b"0"], [(b"content-length", str(limit + 1).encode())])

    assert (status, answer, read) == (413, {"detail": "too_large"}, 0)


@pytest.mark.parametrize("path", [CLIP_PATH, "/api/plan", "/api/health", "/nowhere"])
@pytest.mark.parametrize("headers", [(), ((b"content-length", b"10"),), ((b"content-length", b"ten"),)])
def test_a_streamed_body_is_counted_whatever_its_length_header_says(path, headers):
    status, _, read = stream(path, [b"0" * 4096] * 1000, headers, FORM if path == CLIP_PATH else "application/json")

    assert status == 413
    assert read <= (MAX_BYTES + FORM_BYTES) // 4096 + 1


def test_the_other_paths_stop_reading_just_past_8_kb():
    assert OTHER_BYTES == 8 * 1024
    assert stream("/api/plan", [b"0" * 4096] * 1000)[2] == 3


def test_a_length_header_too_long_to_be_a_number_is_refused():
    assert stream("/api/plan", [b"{}"], [(b"content-length", b"9" * 5000)])[0] == 413


def test_a_streamed_request_within_the_limit_arrives_whole():
    body = json.dumps({"session": "steps"}).encode()

    status, answer, _ = stream("/api/plan", [body[:5], b"", body[5:]])

    assert status == 200
    assert answer["sets"]


def test_a_visitor_who_leaves_halfway_gets_no_answer():
    status, answer, _ = stream("/api/plan", [b'{"session": "steps"}'], cut_off=True)

    assert (status, answer) == (None, None)


def test_a_ten_second_clip_still_works():
    sarvam = FakeSarvam(probabilities={"done": 0.9})

    response = TestClient(app(sarvam)).post(
        CLIP_PATH,
        files={"clip": ("answer.wav", wav(10), "audio/wav")},
        data={"question": "set_end", "language": "ta-IN"},
    )

    assert response.json()["meaning"] == "done"
    assert sarvam.calls[0][1]["file"][1] == wav(10)


def test_the_longest_allowed_plan_request_still_works():
    # Four bytes a character is the most that the page's JSON.stringify writes for ordinary text.
    body = {"session": "steps", "soreness": "sore_shoulder", "said": "🙏" * 1000, "recent": ["🙏" * 40] * 10}
    content = json.dumps(body, ensure_ascii=False).encode()

    response = TestClient(app()).post("/api/plan", content=content, headers={"content-type": "application/json"})

    assert response.status_code == 200
