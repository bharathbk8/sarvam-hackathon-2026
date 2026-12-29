"""Stops one visitor, or all of them together, from sending too many requests."""

import time
from collections import deque
from collections.abc import Callable
from ipaddress import ip_address
from threading import Lock

MAX_VISITORS = 10_000


def visitor_key(host: str | None) -> str:
    """A short key for an address.

    The address can come from a header that anyone can write, so anything
    that is not an IP address counts as the same visitor.
    """
    try:
        return ip_address(host or "").packed.hex()
    except ValueError:
        return "unknown"


class Limiter:
    def __init__(
        self,
        limit: int,
        seconds: float,
        clock: Callable[[], float] = time.monotonic,
        max_visitors: int = MAX_VISITORS,
    ):
        self._limit = limit
        self._seconds = seconds
        self._clock = clock
        self._max_visitors = max_visitors
        self._seen: dict[str, deque[float]] = {}  # the visitor seen longest ago comes first
        self._lock = Lock()

    def allow(self, visitor: str) -> bool:
        with self._lock:
            now = self._clock()
            self._forget(now)
            times = self._seen.pop(visitor, None)
            if times is None:
                times = deque()
                if len(self._seen) >= self._max_visitors:
                    del self._seen[next(iter(self._seen))]
            self._seen[visitor] = times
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


class SharedLimiter(Limiter):
    """One allowance for all visitors together, whatever address they give."""

    def allow(self, visitor: str) -> bool:
        return super().allow("everyone")
