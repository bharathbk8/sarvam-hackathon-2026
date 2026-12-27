"""Keeps the app awake on a free host that sleeps after 15 quiet minutes."""

from collections.abc import Callable
from threading import Event, Thread

import httpx

EVERY_SECONDS = 10 * 60


def visit(url: str) -> None:
    httpx.get(url, timeout=30)


def keep_awake(address: str, stop: Event, visit: Callable[[str], None] = visit) -> None:
    while not stop.wait(EVERY_SECONDS):
        try:
            visit(address.rstrip("/") + "/api/health")
        except (httpx.HTTPError, OSError) as error:
            print(f"Could not visit our own address: {type(error).__name__}", flush=True)


def start(address: str) -> None:
    Thread(target=keep_awake, args=(address, Event()), daemon=True).start()
