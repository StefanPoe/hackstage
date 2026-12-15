from datetime import datetime, timezone
from typing import Any
from fastapi import WebSocket
from services.tenancy import tenant


class EventBroadcaster:
    """Broadcasts live CV detections, brand status updates, and AI alerts to connected clients."""

    def __init__(self) -> None:
        self._connections: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        websocket.state.tenant = tenant.get()
        self._connections.add(websocket)
        await websocket.send_json(
            {
                "type": "system.connected",
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "payload": {"clients": len(self._connections)},
            }
        )

    def disconnect(self, websocket: WebSocket) -> None:
        self._connections.discard(websocket)

    async def broadcast(self, event_type: str, payload: dict[str, Any]) -> None:
        message = {
            "type": event_type,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "payload": payload,
        }
        stale: list[WebSocket] = []
        for ws in list(self._connections):
            if ws.state.tenant != tenant.get():
                continue
            try:
                await ws.send_json(message)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self._connections.discard(ws)

    @property
    def active_count(self) -> int:
        return len(self._connections)


broadcaster = EventBroadcaster()
