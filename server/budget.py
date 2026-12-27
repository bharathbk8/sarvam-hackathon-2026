"""Keeps our Sarvam spending under a daily and a total limit.

Sarvam has no limit per key, so we count the cost of each call ourselves.
One credit is one rupee.
"""

import json
import os
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Lock

IST = timezone(timedelta(hours=5, minutes=30))


class BudgetSpent(Exception):
    """The next call would pass a limit."""


class Budget:
    def __init__(
        self,
        path: Path,
        total: float,
        daily: float,
        clock: Callable[[], datetime] = lambda: datetime.now(IST),
    ):
        self._path = path
        self._total_limit = total
        self._daily_limit = daily
        self._clock = clock
        self._lock = Lock()
        self._total, self._day, self._today = self._load()

    def charge(self, cost: float) -> None:
        """Count a cost before the call is made, or raise BudgetSpent."""
        with self._lock:
            day = self._clock().date().isoformat()
            today = self._today if day == self._day else 0.0
            if today + cost > self._daily_limit or self._total + cost > self._total_limit:
                raise BudgetSpent
            self._total, self._day, self._today = self._total + cost, day, today + cost
            self._save()

    def _load(self) -> tuple[float, str, float]:
        if not self._path.exists():
            return 0.0, "", 0.0
        saved = json.loads(self._path.read_text())
        return float(saved["total"]), str(saved["day"]), float(saved["today"])

    def _save(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        draft = self._path.with_suffix(".tmp")
        draft.write_text(json.dumps({"total": self._total, "day": self._day, "today": self._today}))
        os.replace(draft, self._path)
