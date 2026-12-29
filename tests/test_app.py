import importlib
import sys

import pytest
from fastapi.testclient import TestClient
from sarvamai.core.api_error import ApiError
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from server.app import create_app
from server.budget import BudgetSpent
from server.limiter import Limiter, SharedLimiter
from tests.fakes import FakeSarvam, FreeBudget, wav


class EmptyBudget:
    def charge(self, cost):
        raise BudgetSpent


def client(sarvam=None, budget=None, limit=100, web=None):
    limiter = Limiter(limit=limit, seconds=60)
    return TestClient(create_app(sarvam or FakeSarvam(), budget or FreeBudget(), [limiter], web))


def answer(app, clip=None, question="set_end", language="ta-IN"):
    return app.post(
        "/api/understand",
        files={"clip": ("answer.wav", clip or wav(), "audio/wav")},
        data={"question": question, "language": language},
    )


def test_an_answer_comes_back_as_a_meaning():
    response = answer(client(FakeSarvam(text="போதும்", probabilities={"stop": 0.9})))

    assert response.json() == {"meaning": "stop", "text": "போதும்"}


@pytest.mark.parametrize("bad", [{"question": "weather"}, {"language": "xx"}, {"clip": b"nope"}])
def test_bad_requests_are_refused(bad):
    assert answer(client(), **bad).status_code in (400, 422)


@pytest.mark.parametrize("size", [322_000, 1_000_000])  # just over the clip limit, and far over it
def test_a_very_large_upload_is_refused(size):
    sarvam = FakeSarvam()

    assert answer(client(sarvam), clip=b"0" * size).status_code == 413
    assert sarvam.calls == []


def test_spent_credits_tell_the_page_to_use_buttons():
    response = answer(client(budget=EmptyBudget()))

    assert response.status_code == 503
    assert response.json()["detail"] == "voice_off"


@pytest.mark.parametrize("error", [ApiError(status_code=500, body="secret detail"), TimeoutError()])
def test_a_sarvam_failure_tells_the_page_to_use_buttons(error):
    response = answer(client(FakeSarvam(error=error)))

    assert response.status_code == 503
    assert response.json() == {"detail": "voice_off"}


def test_too_many_requests_from_one_visitor_are_refused():
    app = client(limit=1)
    answer(app)

    assert answer(app).status_code == 429


@pytest.mark.parametrize("budget", [EmptyBudget(), FreeBudget()])
def test_a_plan_always_comes_back(budget):
    app = client(FakeSarvam(error=ApiError(status_code=500)), budget)
    response = app.post("/api/plan", json={"session": "cooking"})

    assert response.status_code == 200
    assert len(response.json()["sets"]) == 6


def test_a_plan_for_an_unknown_session_is_refused():
    assert client().post("/api/plan", json={"session": "running"}).status_code == 422


def test_serves_the_page(tmp_path):
    (tmp_path / "index.html").write_text("<h1>hello</h1>")

    assert "hello" in client(web=tmp_path).get("/").text


PLAN = {"session": "steps"}  # planned by our own code, so Sarvam is never asked


def test_changing_the_forwarded_address_does_not_get_past_the_shared_limit():
    limiters = [Limiter(limit=1, seconds=60), SharedLimiter(limit=3, seconds=60)]
    # The server trusts the address that the host's proxy passes on, as in the Dockerfile.
    app = ProxyHeadersMiddleware(create_app(FakeSarvam(), FreeBudget(), limiters), trusted_hosts="*")
    visitor = TestClient(app)

    def ask(address):
        return visitor.post("/api/plan", json=PLAN, headers={"x-forwarded-for": address}).status_code

    assert [ask(f"203.0.113.{number}") for number in range(4)] == [200, 200, 200, 429]


def test_made_up_addresses_are_all_one_visitor():
    app = ProxyHeadersMiddleware(create_app(FakeSarvam(), FreeBudget(), [Limiter(limit=1, seconds=60)]), "*")
    visitor = TestClient(app)

    codes = [
        visitor.post("/api/plan", json=PLAN, headers={"x-forwarded-for": name}).status_code
        for name in ("first" * 1000, "second")
    ]

    assert codes == [200, 429]


@pytest.fixture
def live_app(monkeypatch, tmp_path):
    """The app as the server starts it, with a made-up key, no .env file and a clock we can move."""
    now = [0.0]
    monkeypatch.setattr(Limiter.__init__, "__defaults__", (lambda: now[0], *Limiter.__init__.__defaults__[1:]))
    monkeypatch.setattr("dotenv.load_dotenv", lambda *args, **kwargs: False)
    monkeypatch.setenv("SARVAM_API_KEY", "not-a-real-key")
    monkeypatch.setenv("SPEND_FILE", str(tmp_path / "spend.json"))
    monkeypatch.delenv("RENDER_EXTERNAL_URL", raising=False)
    sys.modules.pop("server.main", None)
    yield importlib.import_module("server.main").app, now
    sys.modules.pop("server.main", None)


def plans(app, address, count):
    visitor = TestClient(app, client=(address, 1234))
    return [visitor.post("/api/plan", json=PLAN).status_code for _ in range(count)]


def test_one_visitor_gets_20_a_minute_and_120_a_day(live_app):
    app, now = live_app
    for minute in range(6):
        now[0] = minute * 61
        assert plans(app, "203.0.113.7", 21) == [200] * 20 + [429]

    now[0] = 6 * 61

    assert plans(app, "203.0.113.7", 1) == [429]


def test_all_visitors_together_get_60_a_minute(live_app):
    app, now = live_app
    for number in range(3):
        assert plans(app, f"203.0.113.{number}", 20) == [200] * 20

    assert plans(app, "203.0.113.9", 1) == [429]
    now[0] = 61
    assert plans(app, "203.0.113.9", 1) == [200]
