"""The web server. It holds the Sarvam key and serves the page."""

from collections.abc import Sequence
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Form, HTTPException, Request, UploadFile
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sarvamai import SarvamAI

from server.budget import BudgetSpent
from server.limiter import Limiter, visitor_key
from server.plan import SARVAM_ERRORS, make_plan
from server.size import SizeLimit
from server.understand import MAX_SECONDS, SAMPLE_RATE, BadClip, Charges, understand

MAX_BYTES = MAX_SECONDS * SAMPLE_RATE * 2 + 1000
FORM_BYTES = 4 * 1024  # what the upload form adds around the clip
OTHER_BYTES = 8 * 1024  # for every other request

Question = Literal["start", "hurts", "steps_when", "set_end", "ready"]
Language = Literal["ta-IN"]
Move = Annotated[str, Field(max_length=40)]


class PlanRequest(BaseModel):
    session: Literal["cooking", "free", "steps"]
    soreness: Literal["sore_knee", "sore_shoulder"] | None = None
    said: str = Field(default="", max_length=1000)
    recent: list[Move] = Field(default=[], max_length=10)


def create_app(sarvam: SarvamAI, budget: Charges, limiters: Sequence[Limiter], web: Path | None = None) -> FastAPI:
    app = FastAPI(title="Home health coach", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(SizeLimit, limits={"/api/understand": MAX_BYTES + FORM_BYTES}, otherwise=OTHER_BYTES)

    def check_visitor(request: Request) -> None:
        visitor = visitor_key(request.client.host if request.client else None)
        if not all(limiter.allow(visitor) for limiter in limiters):
            raise HTTPException(429, "too_many_requests")

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True}

    @app.post("/api/understand", dependencies=[Depends(check_visitor)])
    def understand_answer(
        clip: UploadFile, question: Annotated[Question, Form()], language: Annotated[Language, Form()]
    ) -> dict:
        audio = clip.file.read(MAX_BYTES + 1)
        if len(audio) > MAX_BYTES:
            raise HTTPException(413, "clip_too_long")
        try:
            answer = understand(sarvam, budget, audio, question, language)
        except BadClip as error:
            raise HTTPException(400, str(error)) from error
        except (BudgetSpent, *SARVAM_ERRORS) as error:
            print(f"Voice is off for this answer: {type(error).__name__}", flush=True)
            raise HTTPException(503, "voice_off") from error
        return {"meaning": answer.meaning, "text": answer.text}

    @app.post("/api/plan", dependencies=[Depends(check_visitor)])
    def plan(body: PlanRequest) -> dict:
        return make_plan(sarvam, budget, body.session, body.soreness, body.said, body.recent)

    if web and web.is_dir():
        app.mount("/", StaticFiles(directory=web, html=True), name="web")
    return app
