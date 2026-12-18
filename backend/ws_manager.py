import asyncio
from datetime import datetime, timezone
from typing import Any
from fastapi import WebSocket
from services.tenancy import tenant


class EventBroadcaster:
    """Broadcasts live CV detections, brand status updates, and AI alerts to connected clients."""

    def __init__(self) -> None:
        self._connections: set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        if isinstance(websocket, WebSocket) and "sponsurf" in websocket.scope.get("subprotocols", []):
            await websocket.accept(subprotocol="sponsurf")
        else:
            await websocket.accept()
        websocket.state.tenant = tenant.get()
        self._connections.add(websocket)
        await websocket.send_json(
            {
                "type": "system.connected",
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "payload": {"clients": self.active_count},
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
        async def deliver(ws):
            try:
                await asyncio.wait_for(ws.send_json(message), timeout=2)
            except Exception:
                self.disconnect(ws)

        await asyncio.gather(*(deliver(ws) for ws in self._connections if ws.state.tenant == tenant.get()))

    @property
    def active_count(self) -> int:
        return sum(ws.state.tenant == tenant.get() for ws in self._connections)


broadcaster = EventBroadcaster()
