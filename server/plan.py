"""Picks the moves for a session, only from our own safe list.

Our code removes the moves she should avoid. Sarvam 105B picks the order from
what is left. Any answer that breaks our rules is replaced by our own set.
"""

import json
from collections.abc import Sequence
from pathlib import Path

import httpx
from sarvamai import SarvamAI
from sarvamai.core.api_error import ApiError

from server.budget import BudgetSpent
from server.understand import Charges

SAFE_LIST = json.loads((Path(__file__).parent.parent / "shared" / "moves.json").read_text("utf-8"))
STRENGTH_SETS = 6
STRENGTH_SECONDS = 30
STEP_SECONDS = 120
SLOW_SECONDS = 60
MAX_TOKENS = 300
PLAN_COST = (1000 * 10 + MAX_TOKENS * 25) / 1_000_000  # the most one call can cost
SARVAM_ERRORS = (ApiError, httpx.HTTPError, OSError)


def make_plan(
    sarvam: SarvamAI,
    budget: Charges,
    session: str,
    soreness: str | None,
    said: str,
    recent: Sequence[str],
) -> dict:
    allowed = _allowed(session, soreness)
    if session == "steps":
        return {"sets": _steps(allowed), "chosen_by": "default"}

    picked = _ask_sarvam(sarvam, budget, allowed, said, recent)
    return {
        "sets": [{"move": move, "seconds": STRENGTH_SECONDS} for move in picked or _rotation(allowed, recent)],
        "chosen_by": "sarvam-105b" if picked else "default",
    }


def _allowed(session: str, soreness: str | None) -> list[str]:
    avoid = SAFE_LIST["avoid"].get(soreness, [])
    return [move for move in SAFE_LIST["sessions"][session]["moves"] if move not in avoid]


def _steps(allowed: list[str]) -> list[dict]:
    main = [move for move in allowed if move != "slow_steps"]
    total = SAFE_LIST["sessions"]["steps"]["minutes"] * 60
    blocks = [STEP_SECONDS] * ((total - SLOW_SECONDS) // STEP_SECONDS)
    blocks.append(total - SLOW_SECONDS - sum(blocks))
    sets = [{"move": main[i % len(main)], "seconds": seconds} for i, seconds in enumerate(blocks)]
    return [*sets, {"move": "slow_steps", "seconds": SLOW_SECONDS}]


def _rotation(allowed: list[str], recent: Sequence[str]) -> list[str]:
    start = 0
    if recent and recent[0] in allowed:
        start = allowed.index(recent[0]) + 1
    return [allowed[(start + i) % len(allowed)] for i in range(STRENGTH_SETS)]


def _ask_sarvam(
    sarvam: SarvamAI, budget: Charges, allowed: list[str], said: str, recent: Sequence[str]
) -> list[str] | None:
    request = {
        "allowed_moves": allowed,
        "how_she_feels_today": said[:300],
        "moves_last_time": [move for move in recent if move in allowed],
    }
    try:
        budget.charge(PLAN_COST)
        reply = sarvam.chat.completions_v2(
            model="sarvam-105b",
            reasoning_effort=None,
            max_tokens=MAX_TOKENS,
            temperature=0.7,
            messages=[
                {
                    "role": "system",
                    "content": (
                        f"You order gentle home exercises. Return exactly {STRENGTH_SETS} moves from allowed_moves. "
                        "Use every allowed move, never the same move twice in a row, start gently, "
                        "and use a different order from moves_last_time."
                    ),
                },
                {"role": "user", "content": json.dumps(request, ensure_ascii=False)},
            ],
            response_format={
                "type": "json_schema",
                "json_schema": {
                    "name": "session",
                    "strict": True,
                    "schema": {
                        "type": "object",
                        "properties": {
                            "moves": {
                                "type": "array",
                                "items": {"type": "string", "enum": allowed},
                                "minItems": STRENGTH_SETS,
                                "maxItems": STRENGTH_SETS,
                            }
                        },
                        "required": ["moves"],
                        "additionalProperties": False,
                    },
                },
            },
        )
        moves = json.loads(reply.choices[0].message.content)["moves"]
    except (BudgetSpent, *SARVAM_ERRORS, ValueError, TypeError, KeyError, IndexError):
        return None
    return moves if _follows_rules(moves, allowed) else None


def _follows_rules(moves: object, allowed: list[str]) -> bool:
    return (
        isinstance(moves, list)
        and len(moves) == STRENGTH_SETS
        and all(isinstance(move, str) for move in moves)
        and set(moves) == set(allowed)
        and all(first != second for first, second in zip(moves, moves[1:]))
    )
