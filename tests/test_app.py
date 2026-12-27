import pytest
from fastapi.testclient import TestClient
from sarvamai.core.api_error import ApiError

from server.app import create_app
from server.budget import BudgetSpent
from server.limiter import Limiter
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


def test_a_very_large_upload_is_refused():
    assert answer(client(), clip=b"0" * 1_000_000).status_code == 413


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
