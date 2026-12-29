"""Starts the server with the real Sarvam key: uvicorn server.main:app"""

import os
from pathlib import Path

from dotenv import load_dotenv
from sarvamai import SarvamAI

from server.app import create_app
from server.awake import start
from server.budget import Budget
from server.limiter import Limiter, SharedLimiter

ROOT = Path(__file__).parent.parent

load_dotenv()

app = create_app(
    sarvam=SarvamAI(api_subscription_key=os.environ["SARVAM_API_KEY"], timeout=15),
    budget=Budget(
        Path(os.getenv("SPEND_FILE", ROOT / "data" / "spend.json")),
        total=float(os.getenv("CREDIT_LIMIT_TOTAL", "100")),
        daily=float(os.getenv("CREDIT_LIMIT_DAILY", "25")),
    ),
    # The shared one comes last, so a visitor over their own limit uses none of it.
    limiters=[
        Limiter(limit=20, seconds=60),
        Limiter(limit=120, seconds=86400),
        SharedLimiter(limit=60, seconds=60),
    ],
    web=ROOT / "web" / "dist",
)

# Render gives this address to every web service. It is not set on our own computers.
if address := os.getenv("RENDER_EXTERNAL_URL"):
    start(address)
