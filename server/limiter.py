"""Stops one visitor from sending too many requests."""

import time
from collections import deque
from collections.abc import Callable
from threading import Lock


class Limiter:
    def __init__(self, limit: int, seconds: float, clock: Callable[[], float] = time.monotonic):
        self._limit = limit
        self._seconds = seconds
        self._clock = clock
        self._seen: dict[str, deque[float]] = {}
        self._lock = Lock()

    def allow(self, visitor: str) -> bool:
        with self._lock:
            now = self._clock()
            self._forget(now)
            times = self._seen.setdefault(visitor, deque())
            if len(times) >= self._limit:
                return False
            times.append(now)
            return True

    def visitors(self) -> int:
        return len(self._seen)

    def _forget(self, now: float) -> None:
        for visitor, times in list(self._seen.items()):
            while times and now - times[0] > self._seconds:
                times.popleft()
            if not times:
                del self._seen[visitor]
