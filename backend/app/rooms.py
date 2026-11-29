"""In-memory map rooms. Friends run this next to the road backend.

Start::

    python -m uvicorn app.rooms:app --app-dir backend --port 8001

Rooms live only in this process. There is no account and no cloud store.
A dropped socket keeps its seat for ``RESUME_GRACE_S`` seconds. Joining
again with the secret ``resume`` token from the ``room`` reply takes the
same seat back, so a reconnect or a page refresh is not a new friend.
A blank password means anyone with the 4-digit code can join. Each
connection can move only its own friend pin. The road network and the
meeting-point search stay on the existing backend (port 8000).
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import hmac
import json
import math
import secrets
import time
from collections.abc import Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any

from fastapi import FastAPI, WebSocket
from starlette.websockets import WebSocketDisconnect

from app.coverage import MAX_LAT, MAX_LNG, MIN_LAT, MIN_LNG, contains

# Same palette as frontend/src/components/friends.ts. Slot 0 is 朋友A.
FRIEND_COLORS: tuple[str, ...] = (
    "#00E5FF",
    "#FF2BD6",
    "#A6FF00",
    "#FF9F1C",
    "#9D4EDD",
    "#FFE600",
    "#FF4D6D",
    "#3DDC97",
    "#4D96FF",
    "#FF7AC6",
)
LETTERS = "ABCDEFGHIJ"
MAX_FRIENDS = 10
NAME_MAX = 20
PASSWORD_MAX = 64
MAX_MESSAGE_CHARS = 4096
ROOM_TTL_S = 12 * 60 * 60
# Longer than the browser's ~30 s retry window.
RESUME_GRACE_S = 60.0
REAP_EVERY_S = 5.0

# About a few hundred metres, so pins that join on the same view do not stack.
_OFFSETS: tuple[tuple[float, float], ...] = (
    (0.0, 0.0),
    (0.008, 0.004),
    (-0.008, 0.004),
    (0.008, -0.004),
    (-0.008, -0.004),
    (0.016, 0.0),
    (-0.016, 0.0),
    (0.0, 0.008),
    (0.0, -0.008),
    (0.016, 0.008),
)

MSG_BAD = "無法讀取這則訊息"
MSG_TOO_BIG = "訊息太大"
MSG_CODE = "房間代碼要 4 位數字"
MSG_NO_ROOM = "沒有這個房間"
MSG_PASSWORD = "密碼不對"
MSG_PASSWORD_LONG = "密碼太長"
MSG_FULL = "這個房間已經有 10 位朋友"
MSG_IN_ROOM = "你已經在房間裡"
MSG_NEED_ROOM = "請先加入房間"
MSG_OFF_ISLAND = "不在台灣本島，不能選"
MSG_NO_NEW = "現在開不了新房間"


def format_code(number: int) -> str:
    return f"{number:04d}"


def clean_password(value: object) -> str | None:
    """Blank (missing or whitespace) means the room is open. None means rejected."""
    if value is None:
        return ""
    if not isinstance(value, str):
        return None
    text = value.strip()
    if len(text) > PASSWORD_MAX:
        return None
    return text


def clean_code(value: object) -> str | None:
    if not isinstance(value, str) or len(value) != 4 or not value.isdigit():
        return None
    return value


def clean_name(value: object, fallback: str) -> str:
    if not isinstance(value, str):
        return fallback
    text = " ".join(value.split())
    chars = list(text)
    if len(chars) > NAME_MAX:
        return "".join(chars[:NAME_MAX])
    return text


def _number(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return float(value)


def clean_point(payload: object) -> tuple[float, float] | None:
    if not isinstance(payload, dict):
        return None
    lng = _number(payload.get("lng"))
    lat = _number(payload.get("lat"))
    if lng is None or lat is None or not contains(lng, lat):
        return None
    return lng, lat


def place_pin(lng: float, lat: float, slot: int) -> tuple[float, float]:
    """Nudge a shared starting point so two friends are not on the same pixel."""
    dlng, dlat = _OFFSETS[slot]
    lng = min(MAX_LNG, max(MIN_LNG, lng + dlng))
    lat = min(MAX_LAT, max(MIN_LAT, lat + dlat))
    return lng, lat


def _password_digest(password: str) -> bytes:
    return hashlib.sha256(password.encode("utf-8")).digest()


def password_matches(stored: str, given: str) -> bool:
    if stored == "":
        return True
    return hmac.compare_digest(_password_digest(stored), _password_digest(given))


@dataclass
class Member:
    member_id: str
    slot: int
    name: str
    color: str
    lng: float
    lat: float
    placed: bool
    ws: Any
    # Secret. Only the member's own socket ever sees it.
    resume: str = ""
    # When the socket dropped without "leave". None while connected.
    away_since: float | None = None


@dataclass
class Room:
    code: str
    password: str
    members: dict[str, Member] = field(default_factory=dict)
    by_ws: dict[int, str] = field(default_factory=dict)
    touched: float = 0.0


def public_friend(member: Member) -> dict[str, Any]:
    return {
        "id": member.member_id,
        "slot": member.slot,
        "name": member.name,
        "color": member.color,
        "lng": member.lng,
        "lat": member.lat,
        "placed": member.placed,
    }


def public_friends(room: Room) -> list[dict[str, Any]]:
    members = sorted(room.members.values(), key=lambda member: (member.slot, member.member_id))
    return [public_friend(member) for member in members]


class RoomHub:
    def __init__(
        self,
        now: Callable[[], float] = time.monotonic,
        ttl_s: float = ROOM_TTL_S,
        grace_s: float = RESUME_GRACE_S,
    ) -> None:
        self.rooms: dict[str, Room] = {}
        self.socket_room: dict[int, str] = {}
        self.now = now
        self.ttl_s = ttl_s
        self.grace_s = grace_s
        self._closing: set[int] = set()

    def sweep(self) -> None:
        expired = [code for code, room in self.rooms.items() if self.now() - room.touched > self.ttl_s]
        for code in expired:
            room = self.rooms.pop(code)
            for member in room.members.values():
                if member.ws is not None:
                    self.socket_room.pop(id(member.ws), None)

    async def reap(self) -> None:
        """Drop seats whose socket has been gone longer than the grace period."""
        now = self.now()
        for code, room in list(self.rooms.items()):
            gone = [
                member_id
                for member_id, member in room.members.items()
                if member.away_since is not None and now - member.away_since > self.grace_s
            ]
            if not gone:
                continue
            for member_id in gone:
                room.members.pop(member_id, None)
            if not room.members:
                self.rooms.pop(code, None)
                continue
            await self._broadcast(room, {"op": "friends", "friends": public_friends(room)})

    def _new_code(self) -> str | None:
        if len(self.rooms) >= 10000:
            return None
        for _ in range(32):
            code = format_code(secrets.randbelow(10000))
            if code not in self.rooms:
                return code
        for number in range(10000):
            code = format_code(number)
            if code not in self.rooms:
                return code
        return None

    def _room_of(self, ws: Any) -> tuple[Room, Member] | None:
        code = self.socket_room.get(id(ws))
        if code is None:
            return None
        room = self.rooms.get(code)
        if room is None:
            return None
        member_id = room.by_ws.get(id(ws))
        if member_id is None:
            return None
        member = room.members.get(member_id)
        if member is None:
            return None
        return room, member

    async def _send(self, ws: Any, payload: dict[str, Any]) -> None:
        await ws.send_json(payload)

    async def _broadcast(self, room: Room, payload: dict[str, Any], exclude: Any = None) -> None:
        dead: list[Any] = []
        for member in list(room.members.values()):
            if member.ws is None or member.ws is exclude:
                continue
            try:
                await member.ws.send_json(payload)
            except (OSError, RuntimeError, WebSocketDisconnect):
                dead.append(member.ws)
        for ws in dead:
            await self.disconnect(ws)

    def _add_member(
        self,
        room: Room,
        ws: Any,
        name: object,
        point: tuple[float, float] | None,
    ) -> Member:
        used = {member.slot for member in room.members.values()}
        slot = next(index for index in range(MAX_FRIENDS) if index not in used)
        fallback = f"朋友{LETTERS[slot]}"
        chosen = clean_name(name, fallback)
        if chosen == "":
            chosen = fallback
        if point is None:
            lng, lat, placed = 121.5654, 25.033, False
        else:
            lng, lat = place_pin(point[0], point[1], slot)
            placed = True
        member = Member(
            member_id=f"f{secrets.token_hex(4)}",
            slot=slot,
            name=chosen,
            color=FRIEND_COLORS[slot],
            lng=lng,
            lat=lat,
            placed=placed,
            ws=ws,
            resume=secrets.token_urlsafe(16),
        )
        room.members[member.member_id] = member
        room.by_ws[id(ws)] = member.member_id
        self.socket_room[id(ws)] = room.code
        room.touched = self.now()
        return member

    def _resumable(self, room: Room, token: object) -> Member | None:
        if not isinstance(token, str) or token == "" or len(token) > 64:
            return None
        for member in room.members.values():
            if hmac.compare_digest(member.resume.encode(), token.encode()):
                return member
        return None

    def _rebind(self, room: Room, member: Member, ws: Any, point: tuple[float, float] | None) -> None:
        old = member.ws
        if old is not None and old is not ws:
            # The browser noticed the drop before the server did. Its late
            # disconnect then finds nothing to remove.
            room.by_ws.pop(id(old), None)
            self.socket_room.pop(id(old), None)
        member.ws = ws
        member.away_since = None
        if point is not None:
            member.lng, member.lat = point
            member.placed = True
        room.by_ws[id(ws)] = member.member_id
        self.socket_room[id(ws)] = room.code
        room.touched = self.now()

    def _room_reply(self, room: Room, member: Member) -> dict[str, Any]:
        return {
            "op": "room",
            "code": room.code,
            "self_id": member.member_id,
            "resume": member.resume,
            "friends": public_friends(room),
        }

    async def create(self, ws: Any, msg: dict[str, Any]) -> None:
        if id(ws) in self.socket_room:
            await self._send(ws, {"op": "error", "message": MSG_IN_ROOM})
            return
        self.sweep()
        await self.reap()
        password = clean_password(msg.get("password", ""))
        if password is None:
            await self._send(ws, {"op": "error", "message": MSG_PASSWORD_LONG})
            return
        point = clean_point(msg)
        if point is None and "lng" in msg:
            await self._send(ws, {"op": "error", "message": MSG_OFF_ISLAND})
            return
        code = self._new_code()
        if code is None:
            await self._send(ws, {"op": "error", "message": MSG_NO_NEW})
            return
        room = Room(code=code, password=password, touched=self.now())
        self.rooms[code] = room
        member = self._add_member(room, ws, msg.get("name"), point)
        await self._send(ws, self._room_reply(room, member))

    async def join(self, ws: Any, msg: dict[str, Any]) -> None:
        if id(ws) in self.socket_room:
            await self._send(ws, {"op": "error", "message": MSG_IN_ROOM})
            return
        self.sweep()
        await self.reap()
        code = clean_code(msg.get("code"))
        if code is None:
            await self._send(ws, {"op": "error", "message": MSG_CODE})
            return
        room = self.rooms.get(code)
        if room is None:
            await self._send(ws, {"op": "error", "message": MSG_NO_ROOM})
            return
        password = clean_password(msg.get("password", ""))
        if password is None:
            await self._send(ws, {"op": "error", "message": MSG_PASSWORD_LONG})
            return
        if not password_matches(room.password, password):
            await self._send(ws, {"op": "error", "message": MSG_PASSWORD})
            return
        point = clean_point(msg)
        member = self._resumable(room, msg.get("resume"))
        if member is not None:
            self._rebind(room, member, ws, point)
        else:
            if len(room.members) >= MAX_FRIENDS:
                await self._send(ws, {"op": "error", "message": MSG_FULL})
                return
            member = self._add_member(room, ws, msg.get("name"), point)
        await self._send(ws, self._room_reply(room, member))
        await self._broadcast(
            room,
            {"op": "friends", "friends": public_friends(room)},
            exclude=ws,
        )

    async def move(self, ws: Any, msg: dict[str, Any]) -> None:
        found = self._room_of(ws)
        if found is None:
            await self._send(ws, {"op": "error", "message": MSG_NEED_ROOM})
            return
        room, member = found
        point = clean_point(msg)
        if point is None:
            await self._send(ws, {"op": "error", "message": MSG_OFF_ISLAND})
            return
        # The socket owns the pin. A friend id in the message is ignored.
        member.lng, member.lat = point
        member.placed = True
        room.touched = self.now()
        await self._broadcast(
            room,
            {"op": "friends", "friends": public_friends(room)},
            exclude=ws,
        )

    async def rename(self, ws: Any, msg: dict[str, Any]) -> None:
        found = self._room_of(ws)
        if found is None:
            await self._send(ws, {"op": "error", "message": MSG_NEED_ROOM})
            return
        room, member = found
        member.name = clean_name(msg.get("name"), member.name)
        room.touched = self.now()
        await self._broadcast(
            room,
            {"op": "friends", "friends": public_friends(room)},
            exclude=ws,
        )

    async def leave(self, ws: Any) -> None:
        await self.disconnect(ws, keep_seat=False)
        await self._send(ws, {"op": "left"})

    async def disconnect(self, ws: Any, keep_seat: bool = True) -> None:
        """Unbind a socket. Without an explicit leave the seat waits for a resume."""
        key = id(ws)
        if key in self._closing:
            return
        self._closing.add(key)
        try:
            code = self.socket_room.pop(key, None)
            if code is None:
                return
            room = self.rooms.get(code)
            if room is None:
                return
            member_id = room.by_ws.pop(key, None)
            room.touched = self.now()
            if member_id is not None and keep_seat:
                member = room.members.get(member_id)
                if member is not None:
                    member.ws = None
                    member.away_since = self.now()
                return
            if member_id is not None:
                room.members.pop(member_id, None)
            if not room.members:
                self.rooms.pop(code, None)
                return
            await self._broadcast(room, {"op": "friends", "friends": public_friends(room)})
        finally:
            self._closing.discard(key)

    async def handle(self, ws: Any, msg: object) -> None:
        if not isinstance(msg, dict):
            await self._send(ws, {"op": "error", "message": MSG_BAD})
            return
        op = msg.get("op")
        if op == "create":
            await self.create(ws, msg)
        elif op == "join":
            await self.join(ws, msg)
        elif op == "move":
            await self.move(ws, msg)
        elif op == "rename":
            await self.rename(ws, msg)
        elif op == "leave":
            await self.leave(ws)
        else:
            await self._send(ws, {"op": "error", "message": MSG_BAD})


@asynccontextmanager
async def lifespan(app: FastAPI):
    hub = RoomHub()
    app.state.hub = hub

    async def reap_forever() -> None:
        while True:
            await asyncio.sleep(REAP_EVERY_S)
            await hub.reap()

    task = asyncio.create_task(reap_forever())
    try:
        yield
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task
        app.state.hub = None


app = FastAPI(title="台灣道路網路演算法遊樂場房間", lifespan=lifespan)


@app.get("/rooms/health")
def health() -> dict[str, bool]:
    return {"ok": True}


@app.websocket("/rooms/ws")
async def rooms_ws(websocket: WebSocket) -> None:
    await websocket.accept()
    hub: RoomHub = websocket.app.state.hub
    try:
        while True:
            raw = await websocket.receive_text()
            if len(raw) > MAX_MESSAGE_CHARS:
                await websocket.send_json({"op": "error", "message": MSG_TOO_BIG})
                continue
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                await websocket.send_json({"op": "error", "message": MSG_BAD})
                continue
            await hub.handle(websocket, msg)
    except WebSocketDisconnect:
        pass
    finally:
        await hub.disconnect(websocket)
