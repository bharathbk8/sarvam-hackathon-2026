"""Refuses a request body over its limit before the app reads it.

The size a request declares can be missing or false, so the bytes are counted
as they arrive. Nothing past the limit is kept.
"""

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send


class SizeLimit:
    def __init__(self, app: ASGIApp, limits: dict[str, int], otherwise: int):
        self._app = app
        self._limits = limits
        self._otherwise = otherwise

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        limit = self._limits.get(scope["path"], self._otherwise)
        declared = dict(scope["headers"]).get(b"content-length", b"")
        # More than 18 digits is over any limit, and Python will not convert thousands of them.
        if declared.isdigit() and (len(declared) > 18 or int(declared) > limit):
            await _refuse(scope, receive, send)
            return

        body = bytearray()
        more = True
        while more:
            message = await receive()
            if message["type"] == "http.disconnect":
                return  # nobody is left to answer
            body += message.get("body", b"")
            if len(body) > limit:
                await _refuse(scope, receive, send)
                return
            more = message.get("more_body", False)

        await self._app(scope, _replay(bytes(body), receive), send)


async def _refuse(scope: Scope, receive: Receive, send: Send) -> None:
    await JSONResponse({"detail": "too_large"}, status_code=413)(scope, receive, send)


def _replay(body: bytes, receive: Receive) -> Receive:
    """Hand the app the body we already read, then whatever the server says next."""
    waiting: list[Message] = [{"type": "http.request", "body": body, "more_body": False}]

    async def replay() -> Message:
        return waiting.pop() if waiting else await receive()

    return replay
