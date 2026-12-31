"""
Production-ready aiohttp + WebSocket server for 3D-Городок (Telegram Mini App).
Uses shared/world_layout.json as the single source of truth for collisions,
rooms, doors, benches, interactive stations, and spawn coordinates.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

from aiohttp import WSMsgType, web

from auth import (
    DEV_MODE,
    create_session_token,
    make_dev_identity,
    verify_session_token,
    verify_telegram_init_data,
)
from database import TownDatabase

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("3d-town")

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAYOUT_PATH = os.path.join(BASE_DIR, "shared", "world_layout.json")
FRONTEND_DIR = os.path.join(BASE_DIR, "frontend")
SHARED_DIR = os.path.join(BASE_DIR, "shared")
ASSETS_DIR = os.path.join(BASE_DIR, "assets")

WEATHER_MODES = ["DAY", "SUNSET", "RAIN", "SNOW"]
WEATHER_CYCLE_SECONDS = int(os.environ.get("WEATHER_CYCLE_SECONDS", "240"))

PLAYER_RADIUS = 0.42
MAX_MOVE_SPEED = 8.6  # generous ceiling allowing sprint + network jitter
MAX_TELEPORT_DIST = 4.2
CHAT_COOLDOWN_SEC = 1.2
DM_COOLDOWN_SEC = 0.6
COOK_COOLDOWN_SEC = 6.0
INTERACT_COOLDOWN_SEC = 0.45
MOVE_MIN_INTERVAL_SEC = 0.04


# ---------------------------------------------------------------------------
# Shared geometry collision engine (mirrors frontend/js/collision.js)
# ---------------------------------------------------------------------------

def _dist_point_segment(px: float, pz: float, ax: float, az: float, bx: float, bz: float) -> float:
    dx, dz = bx - ax, bz - az
    l2 = dx * dx + dz * dz
    if l2 <= 1e-8:
        return math.hypot(px - ax, pz - az)
    t = max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / l2))
    return math.hypot(px - (ax + t * dx), pz - (az + t * dz))


def _point_in_obb(px: float, pz: float, cx: float, cz: float, rot_y: float, hw: float, hd: float, pad: float = 0.0) -> bool:
    dx, dz = px - cx, pz - cz
    c = math.cos(rot_y)
    s = math.sin(rot_y)
    # Transform world delta into local box space (matching Three.js Y rotation)
    lx = dx * c - dz * s
    lz = dx * s + dz * c
    return abs(lx) <= hw + pad and abs(lz) <= hd + pad


class WorldCollision:
    def __init__(self, layout: Dict[str, Any]) -> None:
        self.layout = layout
        self.playable_radius = float(layout["island"]["playableRadius"])
        self.river_half_width = float(layout["water"]["riverHalfWidth"])
        self.river_points: List[List[float]] = layout["water"]["riverPoints"]
        self.pond = layout["water"]["pond"]
        self.pier = layout["water"]["pier"]
        self.bridges: List[Dict[str, Any]] = layout["bridges"]
        self.fountain = layout["fountain"]
        self.houses: List[Dict[str, Any]] = layout["houses"]
        self.trees: List[Dict[str, Any]] = layout["trees"]
        self.benches: List[Dict[str, Any]] = layout.get("benches", [])
        self.lamps: List[Dict[str, Any]] = layout["lamps"]
        self.flower_beds: List[Dict[str, Any]] = layout.get("flowerBeds", [])
        self.fences: List[Dict[str, Any]] = layout.get("fences", [])
        self.landmarks: List[Dict[str, Any]] = layout.get("landmarks", [])
        self.decor_props: List[Dict[str, Any]] = layout.get("decorProps", [])
        self.resource_nodes: List[Dict[str, Any]] = layout.get("resourceNodes", [])
        self.interiors: Dict[str, Dict[str, Any]] = layout["interiors"]
        self.houses_by_id = {h["id"]: h for h in self.houses}
        self.nodes_by_id = {n["id"]: n for n in self.resource_nodes}
        self.valid_rooms: Set[str] = {"town_main"} | set(self.interiors.keys())

    def is_on_bridge_or_pier(self, x: float, z: float, pad: float = 0.05) -> bool:
        for br in self.bridges:
            bx, _, bz = br["position"]
            if _point_in_obb(x, z, bx, bz, br["rotationY"], br["width"] / 2.0, br["length"] / 2.0, pad):
                return True
        if self.pier:
            px, _, pz = self.pier["position"]
            if _point_in_obb(x, z, px, pz, self.pier["rotationY"], self.pier["width"] / 2.0, self.pier["length"] / 2.0, pad):
                return True
        return False

    def is_in_water(self, x: float, z: float, r: float = PLAYER_RADIUS) -> bool:
        if self.is_on_bridge_or_pier(x, z, 0.0):
            return False
        # Pond ellipse check
        pcx, pcz = self.pond["center"]
        rx = float(self.pond["radiusX"]) - r * 0.35
        rz = float(self.pond["radiusZ"]) - r * 0.35
        if rx > 0 and rz > 0:
            norm = ((x - pcx) / rx) ** 2 + ((z - pcz) / rz) ** 2
            if norm < 1.0:
                return True
        # River segments
        limit = self.river_half_width - r * 0.25
        pts = self.river_points
        for i in range(len(pts) - 1):
            if _dist_point_segment(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) < limit:
                return True
        return False

    def is_valid_position(self, room_id: str, x: float, z: float, y: float = 0.0, ignore_seat_check: bool = False) -> bool:
        if not (math.isfinite(x) and math.isfinite(z) and math.isfinite(y)):
            return False
        if room_id == "town_main":
            if math.hypot(x, z) > self.playable_radius - PLAYER_RADIUS + 0.15:
                return False
            if self.is_in_water(x, z, PLAYER_RADIUS * 0.55):
                return False
            fx, _, fz = self.fountain["position"]
            if math.hypot(x - fx, z - fz) < float(self.fountain["colliderRadius"]) + PLAYER_RADIUS - 0.18:
                return False
            for h in self.houses:
                hx, _, hz = h["position"]
                hw = float(h["size"][0]) / 2.0
                hd = float(h["size"][2]) / 2.0
                if _point_in_obb(x, z, hx, hz, float(h["rotationY"]), hw, hd, PLAYER_RADIUS - 0.18):
                    return False
            for t in self.trees:
                tx, _, tz = t["position"]
                if math.hypot(x - tx, z - tz) < float(t["colliderRadius"]) + PLAYER_RADIUS - 0.2:
                    return False
            for bed in self.flower_beds:
                bx, _, bz = bed["position"]
                if math.hypot(x - bx, z - bz) < float(bed["radius"]) + PLAYER_RADIUS - 0.14:
                    return False
            if not ignore_seat_check:
                for b in self.benches:
                    bx, _, bz = b["position"]
                    if _point_in_obb(x, z, bx, bz, float(b["rotationY"]), float(b["width"]) / 2.0, 0.34, PLAYER_RADIUS - 0.18):
                        return False
            for fn in self.fences:
                fx2, _, fz2 = fn["position"]
                if _point_in_obb(x, z, fx2, fz2, float(fn["rotationY"]), float(fn["width"]) / 2.0, float(fn["length"]) / 2.0, PLAYER_RADIUS - 0.16):
                    return False
            for lm in self.landmarks:
                lx, _, lz = lm["position"]
                if math.hypot(x - lx, z - lz) < float(lm["colliderRadius"]) + PLAYER_RADIUS - 0.18:
                    return False
            for lamp in self.lamps:
                lx, _, lz = lamp["position"]
                if math.hypot(x - lx, z - lz) < 0.28 + PLAYER_RADIUS - 0.18:
                    return False
            for d in self.decor_props:
                rad = float(d.get("radius", 0.0))
                if rad <= 0:
                    continue
                dx, _, dz = d["position"]
                if math.hypot(x - dx, z - dz) < rad + PLAYER_RADIUS - 0.2:
                    return False
            return True

        interior = self.interiors.get(room_id)
        if not interior:
            return False
        rw, _, rd = interior["roomSize"]
        hw = rw / 2.0 - 0.45
        hd = rd / 2.0 - 0.45
        if abs(x) > hw + 0.15 or abs(z) > hd + 0.15:
            return False

        # Multi-floor & stairs validation
        on_stairs = False
        for st in interior.get("stairs", []):
            z_lo = min(float(st["zStart"]), float(st["zEnd"])) - 0.35
            z_hi = max(float(st["zStart"]), float(st["zEnd"])) + 0.35
            if abs(x - float(st["x"])) <= float(st["w"]) / 2.0 + 0.18 and z_lo <= z <= z_hi:
                on_stairs = True
                break

        floor2 = interior.get("floor2")
        cur_floor = 1
        if floor2 and y > float(floor2["y"]) * 0.55 and not on_stairs:
            b = floor2["bounds"]
            if not (float(b["xMin"]) - 0.15 <= x <= float(b["xMax"]) + 0.15 and float(b["zMin"]) - 0.15 <= z <= float(b["zMax"]) + 0.15):
                return False
            cur_floor = 2

        if not ignore_seat_check and not on_stairs:
            for col in interior.get("colliders", []):
                col_floor = int(col.get("floor", 1))
                if col_floor != cur_floor:
                    continue
                cw = float(col["w"]) / 2.0
                cd = float(col["d"]) / 2.0
                if abs(x - float(col["x"])) < cw + PLAYER_RADIUS - 0.22 and abs(z - float(col["z"])) < cd + PLAYER_RADIUS - 0.22:
                    return False
        return True


# ---------------------------------------------------------------------------
# Connected player session
# ---------------------------------------------------------------------------

@dataclass
class PlayerSession:
    telegram_id: int
    ws: web.WebSocketResponse
    nickname: str
    username: str
    photo_url: str
    avatar: Dict[str, str]
    level: int
    xp: int
    inventory: Dict[str, int]
    family: Optional[Dict[str, Any]]
    room_id: str
    x: float
    y: float
    z: float
    rot_y: float
    anim: str = "idle"
    status: str = "online"
    seat_id: Optional[str] = None
    last_move_ts: float = 0.0
    last_chat_ts: float = 0.0
    last_dm_ts: float = 0.0
    last_cook_ts: float = 0.0
    last_gather_ts: float = 0.0
    last_interact_ts: float = 0.0
    connected_at: float = field(default_factory=time.time)

    def to_public(self) -> Dict[str, Any]:
        return {
            "telegramId": self.telegram_id,
            "nickname": self.nickname,
            "username": self.username,
            "photoUrl": self.photo_url,
            "avatar": self.avatar,
            "level": self.level,
            "xp": self.xp,
            "inventory": self.inventory,
            "family": self.family,
            "roomId": self.room_id,
            "position": [round(self.x, 3), round(self.y, 3), round(self.z, 3)],
            "rotationY": round(self.rot_y, 3),
            "anim": self.anim,
            "status": self.status,
            "seatId": self.seat_id,
        }


# ---------------------------------------------------------------------------
# Town Server State
# ---------------------------------------------------------------------------

class TownServer:
    def __init__(self) -> None:
        with open(LAYOUT_PATH, "r", encoding="utf-8") as f:
            self.layout: Dict[str, Any] = json.load(f)
        self.collision = WorldCollision(self.layout)
        self.db = TownDatabase()

        self.players: Dict[int, PlayerSession] = {}
        self.rooms: Dict[str, Set[int]] = {rid: set() for rid in self.collision.valid_rooms}
        # seat_key = f"{room_id}:{object_id}:{seat_index}" -> telegram_id
        self.seats_locked: Dict[str, int] = {}
        self.seat_metadata: Dict[str, Tuple[str, str, int, float, float, float]] = {}
        self._build_seat_registry()

        # Fireplace / toggleable object states persisted in DB
        saved_toggles = self.db.get_state("object_toggles", None)
        self.object_toggles: Dict[str, bool] = {}
        for rid, interior in self.layout["interiors"].items():
            for inter in interior.get("interactions", []):
                if inter.get("type") == "fireplace":
                    self.object_toggles[f"{rid}:{inter['id']}"] = bool(inter.get("defaultOn", True))
        if isinstance(saved_toggles, dict):
            for k, v in saved_toggles.items():
                if k in self.object_toggles:
                    self.object_toggles[k] = bool(v)

        # Weather state
        saved_weather = self.db.get_state("weather_mode", "DAY")
        self.weather_mode: str = saved_weather if saved_weather in WEATHER_MODES else "DAY"
        self.weather_changed_at: float = time.time()
        self.weather_task: Optional[asyncio.Task[None]] = None

    def _build_seat_registry(self) -> None:
        for b in self.layout.get("benches", []):
            for idx, pos in enumerate(b.get("seatPositions", [])):
                key = f"town_main:{b['id']}:{idx}"
                self.seat_metadata[key] = (
                    "town_main",
                    b["id"],
                    idx,
                    float(pos[0]),
                    float(pos[2]),
                    float(b["rotationY"]),
                )
        for rid, interior in self.layout.get("interiors", {}).items():
            for inter in interior.get("interactions", []):
                if inter.get("type") == "seat":
                    for idx, pos in enumerate(inter.get("seatPositions", [])):
                        key = f"{rid}:{inter['id']}:{idx}"
                        self.seat_metadata[key] = (
                            rid,
                            inter["id"],
                            idx,
                            float(pos[0]),
                            float(pos[2]),
                            float(inter.get("rotationY", 0.0)),
                        )

    def _room_seats_snapshot(self, room_id: str) -> Dict[str, int]:
        prefix = f"{room_id}:"
        return {k: uid for k, uid in self.seats_locked.items() if k.startswith(prefix)}

    def _room_toggles_snapshot(self, room_id: str) -> Dict[str, bool]:
        prefix = f"{room_id}:"
        return {k: val for k, val in self.object_toggles.items() if k.startswith(prefix)}

    def _online_counts(self) -> Dict[str, Any]:
        return {
            "total": len(self.players),
            "rooms": {rid: len(uids) for rid, uids in self.rooms.items()},
        }

    async def send_json(self, ws: web.WebSocketResponse, payload: Dict[str, Any]) -> None:
        if ws.closed:
            return
        try:
            await ws.send_json(payload)
        except (ConnectionResetError, RuntimeError):
            pass

    async def broadcast_room(
        self, room_id: str, payload: Dict[str, Any], exclude_id: Optional[int] = None
    ) -> None:
        uids = list(self.rooms.get(room_id, set()))
        tasks = []
        for uid in uids:
            if uid == exclude_id:
                continue
            p = self.players.get(uid)
            if p and not p.ws.closed:
                tasks.append(self.send_json(p.ws, payload))
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def broadcast_all(self, payload: Dict[str, Any]) -> None:
        tasks = [
            self.send_json(p.ws, payload)
            for p in list(self.players.values())
            if not p.ws.closed
        ]
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    async def release_seat(self, player: PlayerSession) -> None:
        if not player.seat_id:
            return
        seat_key = player.seat_id
        if self.seats_locked.get(seat_key) == player.telegram_id:
            del self.seats_locked[seat_key]
        player.seat_id = None
        if player.anim == "sit":
            player.anim = "idle"
        await self.broadcast_room(
            player.room_id,
            {
                "type": "seat_update",
                "seatKey": seat_key,
                "occupantId": None,
                "playerId": player.telegram_id,
            },
        )

    async def start_weather_loop(self, app: web.Application) -> None:
        async def _loop() -> None:
            try:
                while True:
                    await asyncio.sleep(WEATHER_CYCLE_SECONDS)
                    idx = WEATHER_MODES.index(self.weather_mode)
                    self.weather_mode = WEATHER_MODES[(idx + 1) % len(WEATHER_MODES)]
                    self.weather_changed_at = time.time()
                    self.db.set_state("weather_mode", self.weather_mode)
                    await self.broadcast_all(
                        {
                            "type": "weather_update",
                            "mode": self.weather_mode,
                            "changedAt": self.weather_changed_at,
                        }
                    )
                    logger.info("Weather rotated to %s", self.weather_mode)
            except asyncio.CancelledError:
                return

        self.weather_task = asyncio.create_task(_loop())

    async def stop_weather_loop(self, app: web.Application) -> None:
        if self.weather_task:
            self.weather_task.cancel()
            try:
                await self.weather_task
            except asyncio.CancelledError:
                pass
        self.db.close()

    # -----------------------------------------------------------------------
    # REST API Handlers
    # -----------------------------------------------------------------------

    async def handle_health(self, request: web.Request) -> web.Response:
        return web.json_response(
            {
                "status": "ok",
                "playersOnline": len(self.players),
                "weather": self.weather_mode,
                "devMode": DEV_MODE,
            }
        )

    async def handle_layout(self, request: web.Request) -> web.Response:
        return web.json_response(self.layout)

    async def handle_auth_session(self, request: web.Request) -> web.Response:
        try:
            body = await request.json()
        except Exception:
            return web.json_response({"error": "Invalid JSON"}, status=400)

        init_data = body.get("initData", "")
        dev_key = body.get("devKey", "")

        identity: Optional[Dict[str, Any]] = None
        if init_data:
            try:
                identity = verify_telegram_init_data(init_data)
            except ValueError as exc:
                logger.warning("initData validation failed: %s", exc)
                if not DEV_MODE:
                    return web.json_response({"error": str(exc)}, status=401)
        if identity is None:
            if DEV_MODE:
                identity = make_dev_identity(str(dev_key) if dev_key else None)
            else:
                return web.json_response(
                    {"error": "Valid Telegram initData required"}, status=401
                )

        user = self.db.upsert_user(
            telegram_id=identity["telegram_id"],
            username=identity["username"],
            first_name=identity["first_name"],
            photo_url=identity["photo_url"],
        )
        token = create_session_token(user["telegramId"])
        return web.json_response(
            {
                "token": token,
                "user": user,
                "weather": self.weather_mode,
                "devMode": identity["is_dev"],
            }
        )

    def _auth_request(self, request: web.Request) -> Optional[int]:
        auth_header = request.headers.get("Authorization", "")
        token = ""
        if auth_header.startswith("Bearer "):
            token = auth_header[7:].strip()
        elif "token" in request.query:
            token = request.query["token"]
        return verify_session_token(token)

    async def handle_profile(self, request: web.Request) -> web.Response:
        uid = self._auth_request(request)
        if uid is None:
            return web.json_response({"error": "Unauthorized"}, status=401)
        try:
            target_id = int(request.match_info["tg_id"])
        except ValueError:
            return web.json_response({"error": "Bad user id"}, status=400)
        user = self.db.get_user(target_id)
        if not user:
            return web.json_response({"error": "User not found"}, status=404)
        online_p = self.players.get(target_id)
        return web.json_response(
            {
                "telegramId": user["telegramId"],
                "nickname": user["nickname"],
                "username": user["username"],
                "photoUrl": user["photoUrl"],
                "avatar": user["avatar"],
                "level": user["level"],
                "xp": user["xp"],
                "inventory": user.get("inventory", {"wood": 0, "stone": 0, "fish": 0}),
                "family": user.get("family"),
                "online": online_p is not None,
                "roomId": online_p.room_id if online_p else None,
            }
        )

    async def handle_dm_list(self, request: web.Request) -> web.Response:
        uid = self._auth_request(request)
        if uid is None:
            return web.json_response({"error": "Unauthorized"}, status=401)
        convs = self.db.get_dm_conversations(uid)
        for c in convs:
            c["peer"]["online"] = c["peer"]["telegramId"] in self.players
        return web.json_response({"conversations": convs})

    async def handle_dm_history(self, request: web.Request) -> web.Response:
        uid = self._auth_request(request)
        if uid is None:
            return web.json_response({"error": "Unauthorized"}, status=401)
        try:
            peer_id = int(request.match_info["tg_id"])
        except ValueError:
            return web.json_response({"error": "Bad peer id"}, status=400)
        history = self.db.get_dm_history(uid, peer_id, limit=60)
        return web.json_response({"messages": history})

    async def handle_weather_get(self, request: web.Request) -> web.Response:
        return web.json_response(
            {"mode": self.weather_mode, "changedAt": self.weather_changed_at}
        )

    async def handle_index(self, request: web.Request) -> web.FileResponse:
        return web.FileResponse(os.path.join(FRONTEND_DIR, "index.html"))

    # -----------------------------------------------------------------------
    # WebSocket Handler
    # -----------------------------------------------------------------------

    async def handle_ws(self, request: web.Request) -> web.WebSocketResponse:
        token = request.query.get("token", "")
        uid = verify_session_token(token)
        if uid is None:
            return web.Response(status=401, text="Unauthorized")

        user = self.db.get_user(uid)
        if not user:
            return web.Response(status=404, text="User not found")

        ws = web.WebSocketResponse(heartbeat=25.0, max_msg_size=65536)
        await ws.prepare(request)

        # Disconnect stale socket for the same user cleanly
        old = self.players.get(uid)
        if old is not None:
            await self.disconnect_player(old, close_ws=True)

        spawn = self.layout["spawn"]["town_main"]
        player = PlayerSession(
            telegram_id=uid,
            ws=ws,
            nickname=user["nickname"],
            username=user["username"],
            photo_url=user["photoUrl"],
            avatar=user["avatar"],
            level=user["level"],
            xp=user["xp"],
            inventory=user.get("inventory", {"wood": 0, "stone": 0, "fish": 0}),
            family=user.get("family"),
            room_id="town_main",
            x=float(spawn["position"][0]),
            y=0.0,
            z=float(spawn["position"][2]),
            rot_y=float(spawn["rotationY"]),
        )
        self.players[uid] = player
        self.rooms["town_main"].add(uid)
        logger.info("Player connected: %s (%s)", player.nickname, uid)

        # Send full initial snapshot
        await self.send_json(
            ws,
            {
                "type": "welcome",
                "self": player.to_public(),
                "roomPlayers": [
                    self.players[oid].to_public()
                    for oid in self.rooms["town_main"]
                    if oid != uid and oid in self.players
                ],
                "seats": self._room_seats_snapshot("town_main"),
                "toggles": self._room_toggles_snapshot("town_main"),
                "weather": {
                    "mode": self.weather_mode,
                    "changedAt": self.weather_changed_at,
                },
                "recentChat": self.db.get_recent_chat("town_main", 25),
                "online": self._online_counts(),
            },
        )

        # Announce to room and update online counter everywhere
        await self.broadcast_room(
            "town_main",
            {"type": "player_joined", "player": player.to_public()},
            exclude_id=uid,
        )
        await self.broadcast_all({"type": "online_count", "online": self._online_counts()})

        try:
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    await self._handle_ws_message(player, msg.data)
                elif msg.type == WSMsgType.ERROR:
                    logger.warning("WS error for %s: %s", uid, ws.exception())
                    break
        finally:
            await self.disconnect_player(player, close_ws=False)

        return ws

    async def disconnect_player(self, player: PlayerSession, close_ws: bool = False) -> None:
        if self.players.get(player.telegram_id) is not player:
            if close_ws and not player.ws.closed:
                await player.ws.close()
            return

        await self.release_seat(player)
        self.rooms.get(player.room_id, set()).discard(player.telegram_id)
        del self.players[player.telegram_id]

        if close_ws and not player.ws.closed:
            await player.ws.close()

        await self.broadcast_room(
            player.room_id,
            {"type": "player_left", "playerId": player.telegram_id},
        )
        await self.broadcast_all({"type": "online_count", "online": self._online_counts()})
        logger.info("Player disconnected: %s (%s)", player.nickname, player.telegram_id)

    async def _handle_ws_message(self, player: PlayerSession, raw: str) -> None:
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            return
        if not isinstance(data, dict):
            return

        mtype = data.get("type")
        if mtype == "ping":
            await self.send_json(player.ws, {"type": "pong", "t": data.get("t", 0)})
        elif mtype == "move":
            await self._on_move(player, data)
        elif mtype == "chat":
            await self._on_chat(player, data)
        elif mtype == "dm":
            await self._on_dm(player, data)
        elif mtype == "emote":
            await self._on_emote(player, data)
        elif mtype == "enter_house":
            await self._on_enter_house(player, data)
        elif mtype == "exit_house":
            await self._on_exit_house(player, data)
        elif mtype == "sit":
            await self._on_sit(player, data)
        elif mtype == "stand":
            await self.release_seat(player)
            await self.broadcast_room(
                player.room_id,
                {
                    "type": "player_moved",
                    "playerId": player.telegram_id,
                    "position": [round(player.x, 3), 0.0, round(player.z, 3)],
                    "rotationY": round(player.rot_y, 3),
                    "anim": "idle",
                },
            )
        elif mtype == "interact":
            await self._on_interact(player, data)
        elif mtype == "cook":
            await self._on_cook(player, data)
        elif mtype == "update_avatar":
            await self._on_update_avatar(player, data)
        elif mtype == "set_weather":
            await self._on_set_weather(player, data)
        elif mtype == "gather":
            await self._on_gather(player, data)
        elif mtype == "family_create":
            await self._on_family_create(player, data)
        elif mtype == "family_invite":
            await self._on_family_invite(player, data)
        elif mtype == "family_respond":
            await self._on_family_respond(player, data)
        elif mtype == "family_leave":
            await self._on_family_leave(player)
        elif mtype == "family_upgrade":
            await self._on_family_upgrade(player)

    async def _on_move(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        now = time.time()
        if now - player.last_move_ts < MOVE_MIN_INTERVAL_SEC:
            return

        pos = data.get("position")
        if not isinstance(pos, list) or len(pos) != 3:
            return
        try:
            nx, ny, nz = float(pos[0]), float(pos[1]), float(pos[2])
            rot_y = float(data.get("rotationY", player.rot_y))
        except (TypeError, ValueError):
            return

        if not (math.isfinite(nx) and math.isfinite(ny) and math.isfinite(nz) and math.isfinite(rot_y)):
            return

        if player.seat_id:
            # Moving stands the player up automatically
            await self.release_seat(player)

        dt = max(0.05, min(now - (player.last_move_ts or now - 0.1), 1.0))
        dist = math.hypot(nx - player.x, nz - player.z)
        max_allowed = min(MAX_TELEPORT_DIST, MAX_MOVE_SPEED * dt + 0.85)

        if dist > max_allowed or not self.collision.is_valid_position(player.room_id, nx, nz, ny):
            # Snap client back to authoritative position
            await self.send_json(
                player.ws,
                {
                    "type": "position_correction",
                    "position": [round(player.x, 3), round(player.y, 3), round(player.z, 3)],
                    "rotationY": round(player.rot_y, 3),
                },
            )
            return

        anim = str(data.get("anim", "idle"))
        if anim not in ("idle", "walk", "run", "jump", "climb"):
            anim = "walk" if dist > 0.02 else "idle"

        player.x = nx
        player.y = max(0.0, min(ny, 5.5))
        player.z = nz
        player.rot_y = rot_y
        player.anim = anim
        player.last_move_ts = now

        await self.broadcast_room(
            player.room_id,
            {
                "type": "player_moved",
                "playerId": player.telegram_id,
                "position": [round(player.x, 3), round(player.y, 3), round(player.z, 3)],
                "rotationY": round(player.rot_y, 3),
                "anim": player.anim,
            },
            exclude_id=player.telegram_id,
        )

    async def _on_chat(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        now = time.time()
        if now - player.last_chat_ts < CHAT_COOLDOWN_SEC:
            await self.send_json(
                player.ws,
                {"type": "toast", "text": "Подождите секунду перед следующим сообщением"},
            )
            return
        text = str(data.get("text", "")).strip()
        if not text:
            return
        text = text[:280]
        player.last_chat_ts = now
        saved = self.db.save_chat_message(player.room_id, player.telegram_id, player.nickname, text)
        await self.broadcast_room(player.room_id, {"type": "chat_message", "message": saved})

    async def _on_dm(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        now = time.time()
        if now - player.last_dm_ts < DM_COOLDOWN_SEC:
            await self.send_json(
                player.ws, {"type": "toast", "text": "Слишком частые сообщения"}
            )
            return
        try:
            recipient_id = int(data.get("recipientId"))
        except (TypeError, ValueError):
            return
        if recipient_id == player.telegram_id:
            return
        text = str(data.get("text", "")).strip()
        if not text:
            return
        if not self.db.get_user(recipient_id):
            await self.send_json(player.ws, {"type": "toast", "text": "Пользователь не найден"})
            return

        player.last_dm_ts = now
        saved = self.db.save_dm(player.telegram_id, recipient_id, text[:500])
        saved["senderName"] = player.nickname
        saved["senderAvatar"] = player.avatar

        await self.send_json(player.ws, {"type": "dm_message", "message": saved})
        recipient = self.players.get(recipient_id)
        if recipient and not recipient.ws.closed:
            await self.send_json(recipient.ws, {"type": "dm_message", "message": saved})

    async def _on_emote(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        emote = str(data.get("emote", "")).strip()
        if emote not in ("wave", "cheer", "dance", "heart", "laugh", "interact"):
            return
        player.anim = "wave" if emote == "wave" else "interact"
        await self.broadcast_room(
            player.room_id,
            {
                "type": "player_emote",
                "playerId": player.telegram_id,
                "emote": emote,
            },
        )

    async def _on_enter_house(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        if player.room_id != "town_main":
            return
        house_id = str(data.get("houseId", "")).strip()
        house = self.collision.houses_by_id.get(house_id)
        interior = self.layout["interiors"].get(house_id)
        if not house or not interior:
            return

        tx, _, tz = house["doorTrigger"]
        dx, _, dz = house["doorWorld"]
        dist_trigger = math.hypot(player.x - tx, player.z - tz)
        dist_door = math.hypot(player.x - dx, player.z - dz)
        max_radius = float(house.get("doorInteractRadius", 2.2)) + 1.35
        if min(dist_trigger, dist_door) > max_radius:
            await self.send_json(player.ws, {"type": "toast", "text": "Подойдите ближе к двери"})
            return

        # Broadcast door opening animation on exterior before player leaves
        await self.broadcast_room(
            "town_main",
            {"type": "door_anim", "houseId": house_id, "open": True},
        )
        await self._switch_room(
            player,
            house_id,
            float(interior["spawn"][0]),
            float(interior["spawn"][2]),
            float(interior["spawnRotY"]),
        )

    async def _on_exit_house(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        if player.room_id == "town_main":
            return
        interior = self.layout["interiors"].get(player.room_id)
        house = self.collision.houses_by_id.get(player.room_id)
        if not interior or not house:
            return

        exit_info = interior["exitDoor"]
        tx, _, tz = exit_info["trigger"]
        max_radius = float(exit_info.get("interactRadius", 2.2)) + 1.35
        if math.hypot(player.x - tx, player.z - tz) > max_radius:
            await self.send_json(player.ws, {"type": "toast", "text": "Подойдите к входной двери"})
            return

        house_id = player.room_id
        sx, _, sz = house["exteriorSpawn"]
        srot = float(house["exteriorSpawnRotY"])
        await self._switch_room(player, "town_main", float(sx), float(sz), srot)
        await self.broadcast_room(
            "town_main",
            {"type": "door_anim", "houseId": house_id, "open": True},
        )

    async def _switch_room(
        self, player: PlayerSession, target_room: str, x: float, z: float, rot_y: float
    ) -> None:
        if target_room not in self.collision.valid_rooms:
            return
        old_room = player.room_id
        await self.release_seat(player)

        self.rooms[old_room].discard(player.telegram_id)
        await self.broadcast_room(
            old_room,
            {"type": "player_left", "playerId": player.telegram_id},
        )

        player.room_id = target_room
        player.x = x
        player.y = 0.0
        player.z = z
        player.rot_y = rot_y
        player.anim = "idle"
        player.last_move_ts = time.time()
        self.rooms[target_room].add(player.telegram_id)
        self.db.save_last_room(player.telegram_id, target_room)

        await self.send_json(
            player.ws,
            {
                "type": "room_changed",
                "roomId": target_room,
                "self": player.to_public(),
                "roomPlayers": [
                    self.players[oid].to_public()
                    for oid in self.rooms[target_room]
                    if oid != player.telegram_id and oid in self.players
                ],
                "seats": self._room_seats_snapshot(target_room),
                "toggles": self._room_toggles_snapshot(target_room),
                "recentChat": self.db.get_recent_chat(target_room, 25),
                "online": self._online_counts(),
            },
        )
        await self.broadcast_room(
            target_room,
            {"type": "player_joined", "player": player.to_public()},
            exclude_id=player.telegram_id,
        )
        await self.broadcast_all({"type": "online_count", "online": self._online_counts()})

    async def _on_sit(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        object_id = str(data.get("objectId", "")).strip()
        seat_index = data.get("seatIndex", None)
        if not object_id:
            return

        # Find matching free seat in current room
        candidates: List[Tuple[str, Tuple[str, str, int, float, float, float]]] = []
        for key, meta in self.seat_metadata.items():
            rid, oid, idx, sx, sz, srot = meta
            if rid == player.room_id and oid == object_id:
                if seat_index is not None and idx != int(seat_index):
                    continue
                candidates.append((key, meta))

        if not candidates:
            await self.send_json(player.ws, {"type": "toast", "text": "Место не найдено"})
            return

        candidates.sort(key=lambda item: math.hypot(player.x - item[1][3], player.z - item[1][4]))
        chosen_key = None
        chosen_meta = None
        for key, meta in candidates:
            occupant = self.seats_locked.get(key)
            if occupant is None or occupant == player.telegram_id:
                chosen_key = key
                chosen_meta = meta
                break

        if chosen_key is None or chosen_meta is None:
            await self.send_json(player.ws, {"type": "toast", "text": "Все места заняты"})
            return

        _, _, _, sx, sz, srot = chosen_meta
        if math.hypot(player.x - sx, player.z - sz) > 3.2:
            await self.send_json(player.ws, {"type": "toast", "text": "Подойдите ближе"})
            return

        if player.seat_id and player.seat_id != chosen_key:
            await self.release_seat(player)

        self.seats_locked[chosen_key] = player.telegram_id
        player.seat_id = chosen_key
        player.x = sx
        player.y = 0.0
        player.z = sz
        player.rot_y = srot
        player.anim = "sit"

        await self.broadcast_room(
            player.room_id,
            {
                "type": "seat_update",
                "seatKey": chosen_key,
                "occupantId": player.telegram_id,
                "playerId": player.telegram_id,
                "position": [round(sx, 3), 0.0, round(sz, 3)],
                "rotationY": round(srot, 3),
            },
        )

    async def _on_interact(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        now = time.time()
        if now - player.last_interact_ts < INTERACT_COOLDOWN_SEC:
            return
        player.last_interact_ts = now

        object_id = str(data.get("objectId", "")).strip()
        if not object_id:
            return

        if player.room_id == "town_main":
            # Allow simple cozy interactions with flowers / fountain
            await self.broadcast_room(
                "town_main",
                {
                    "type": "object_effect",
                    "objectId": object_id,
                    "effect": "sparkle",
                    "playerId": player.telegram_id,
                },
            )
            return

        interior = self.layout["interiors"].get(player.room_id)
        if not interior:
            return
        target = next(
            (item for item in interior.get("interactions", []) if item["id"] == object_id),
            None,
        )
        if not target:
            return

        px, _, pz = target["position"]
        if math.hypot(player.x - px, player.z - pz) > float(target.get("radius", 2.2)) + 1.25:
            await self.send_json(player.ws, {"type": "toast", "text": "Подойдите ближе"})
            return

        itype = target.get("type")
        if itype == "fireplace":
            key = f"{player.room_id}:{object_id}"
            new_state = not self.object_toggles.get(key, True)
            self.object_toggles[key] = new_state
            self.db.set_state("object_toggles", self.object_toggles)
            await self.broadcast_room(
                player.room_id,
                {
                    "type": "toggle_update",
                    "key": key,
                    "objectId": object_id,
                    "state": new_state,
                    "playerId": player.telegram_id,
                },
            )
            updated = self.db.add_xp(player.telegram_id, 2)
            if updated:
                player.xp = updated["xp"]
                player.level = updated["level"]
                await self.send_json(
                    player.ws,
                    {"type": "progress_update", "xp": player.xp, "level": player.level},
                )
        else:
            await self.broadcast_room(
                player.room_id,
                {
                    "type": "object_effect",
                    "objectId": object_id,
                    "effect": itype or "interact",
                    "playerId": player.telegram_id,
                },
            )
            updated = self.db.add_xp(player.telegram_id, 3)
            if updated:
                player.xp = updated["xp"]
                player.level = updated["level"]
                await self.send_json(
                    player.ws,
                    {"type": "progress_update", "xp": player.xp, "level": player.level},
                )

    async def _on_cook(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        if player.room_id == "town_main":
            return
        now = time.time()
        remaining = COOK_COOLDOWN_SEC - (now - player.last_cook_ts)
        if remaining > 0:
            await self.send_json(
                player.ws,
                {
                    "type": "toast",
                    "text": f"Плита остывает ({math.ceil(remaining)} сек.)",
                },
            )
            return

        interior = self.layout["interiors"].get(player.room_id)
        if not interior:
            return
        stove = next(
            (item for item in interior.get("interactions", []) if item.get("type") == "stove"),
            None,
        )
        if not stove:
            return
        sx, _, sz = stove["position"]
        if math.hypot(player.x - sx, player.z - sz) > float(stove.get("radius", 2.1)) + 1.25:
            await self.send_json(player.ws, {"type": "toast", "text": "Подойдите к плите"})
            return

        dish = str(data.get("dish", "soup"))
        dishes = {
            "soup": ("Ароматный суп", 10),
            "pie": ("Яблочный пирог", 14),
            "tea": ("Травяной чай", 8),
            "stew": ("Деревенское рагу", 16),
        }
        dish_name, xp_gain = dishes.get(dish, dishes["soup"])

        player.last_cook_ts = now
        player.anim = "cook"
        updated = self.db.add_xp(player.telegram_id, xp_gain)
        if updated:
            player.xp = updated["xp"]
            player.level = updated["level"]

        await self.broadcast_room(
            player.room_id,
            {
                "type": "cooking_event",
                "playerId": player.telegram_id,
                "nickname": player.nickname,
                "objectId": stove["id"],
                "dish": dish,
                "dishName": dish_name,
                "duration": 4.2,
            },
        )
        await self.send_json(
            player.ws,
            {
                "type": "progress_update",
                "xp": player.xp,
                "level": player.level,
                "toast": f"Вы готовите: {dish_name} (+{xp_gain} XP)",
                "cooldown": COOK_COOLDOWN_SEC,
            },
        )

    async def _on_update_avatar(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        raw_avatar = data.get("avatar")
        nickname = data.get("nickname")
        updated = self.db.update_profile(
            player.telegram_id,
            nickname=nickname if isinstance(nickname, str) else None,
            avatar=raw_avatar if isinstance(raw_avatar, dict) else None,
        )
        if not updated:
            return
        player.nickname = updated["nickname"]
        player.avatar = updated["avatar"]
        await self.broadcast_room(
            player.room_id,
            {
                "type": "player_updated",
                "player": player.to_public(),
            },
        )

    async def _on_set_weather(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        mode = str(data.get("mode", "")).upper()
        if mode not in WEATHER_MODES:
            return
        now = time.time()
        if now - self.weather_changed_at < 3.0:
            return
        self.weather_mode = mode
        self.weather_changed_at = now
        self.db.set_state("weather_mode", self.weather_mode)
        await self.broadcast_all(
            {
                "type": "weather_update",
                "mode": self.weather_mode,
                "changedAt": self.weather_changed_at,
                "changedBy": player.nickname,
            }
        )

    async def _on_gather(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        if player.room_id != "town_main":
            return
        now = time.time()
        if now - player.last_gather_ts < 3.2:
            await self.send_json(player.ws, {"type": "toast", "text": "Подождите пару секунд перед следующей добычей"})
            return
        node_id = str(data.get("nodeId", "")).strip()
        node = self.collision.nodes_by_id.get(node_id)
        if not node:
            return
        nx, _, nz = node["position"]
        if math.hypot(player.x - nx, player.z - nz) > float(node.get("radius", 2.5)) + 1.25:
            await self.send_json(player.ws, {"type": "toast", "text": "Подойдите ближе к месту добычи"})
            return

        player.last_gather_ts = now
        kind = node["kind"]
        amount = 1 if kind == "fish" else 2
        if kind == "wood":
            updated = self.db.add_resources(player.telegram_id, wood=amount)
            label, anim = f"+{amount} Дерево", "chop"
        elif kind == "stone":
            updated = self.db.add_resources(player.telegram_id, stone=amount)
            label, anim = f"+{amount} Камень", "mine"
        else:
            updated = self.db.add_resources(player.telegram_id, fish=amount)
            label, anim = "+1 Свежая рыба", "fish"

        updated_xp = self.db.add_xp(player.telegram_id, 8)
        if updated_xp:
            player.xp = updated_xp["xp"]
            player.level = updated_xp["level"]
            player.inventory = updated_xp["inventory"]
        elif updated:
            player.inventory = updated["inventory"]

        await self.broadcast_room(
            player.room_id,
            {
                "type": "gather_event",
                "playerId": player.telegram_id,
                "nodeId": node_id,
                "kind": kind,
                "anim": anim,
                "label": label,
            },
        )
        await self.send_json(
            player.ws,
            {
                "type": "progress_update",
                "xp": player.xp,
                "level": player.level,
                "inventory": player.inventory,
                "toast": f"{label} (+8 XP)",
            },
        )

    async def _on_family_create(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        if player.family:
            await self.send_json(player.ws, {"type": "toast", "text": "Вы уже состоите в семье"})
            return
        name = str(data.get("name", "")).strip()[:28] or f"Семья {player.nickname}"
        house_id = str(data.get("homeHouseId", "house_01"))
        if house_id not in self.layout["interiors"]:
            house_id = "house_01"
        fam = self.db.create_family(player.telegram_id, name, house_id)
        player.family = fam
        await self.send_json(player.ws, {"type": "family_update", "family": fam, "toast": f"Создана семья «{fam['name']}»!"})
        await self.broadcast_room(player.room_id, {"type": "player_updated", "player": player.to_public()}, exclude_id=player.telegram_id)

    async def _on_family_invite(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        if not player.family:
            await self.send_json(player.ws, {"type": "toast", "text": "Сначала создайте семью"})
            return
        try:
            target_id = int(data.get("targetId"))
        except (TypeError, ValueError):
            return
        target = self.players.get(target_id)
        if not target or target.telegram_id == player.telegram_id:
            await self.send_json(player.ws, {"type": "toast", "text": "Игрок не в сети"})
            return
        if target.family:
            await self.send_json(player.ws, {"type": "toast", "text": "Игрок уже состоит в другой семье"})
            return
        await self.send_json(
            target.ws,
            {
                "type": "family_invite_received",
                "familyId": player.family["id"],
                "familyName": player.family["name"],
                "fromId": player.telegram_id,
                "fromName": player.nickname,
            },
        )
        await self.send_json(player.ws, {"type": "toast", "text": f"Приглашение отправлено: {target.nickname}"})

    async def _on_family_respond(self, player: PlayerSession, data: Dict[str, Any]) -> None:
        if not data.get("accept"):
            return
        try:
            fid = int(data.get("familyId"))
        except (TypeError, ValueError):
            return
        fam = self.db.join_family(player.telegram_id, fid)
        if not fam:
            return
        player.family = fam
        for m in fam["members"]:
            mp = self.players.get(m["telegramId"])
            if mp:
                mp.family = fam
                await self.send_json(mp.ws, {"type": "family_update", "family": fam, "toast": f"{player.nickname} вступил(а) в семью!"})

    async def _on_family_leave(self, player: PlayerSession) -> None:
        if not player.family:
            return
        old_id = player.family["id"]
        self.db.leave_family(player.telegram_id)
        player.family = None
        await self.send_json(player.ws, {"type": "family_update", "family": None, "toast": "Вы покинули семью"})
        updated_fam = self.db.get_family(old_id)
        if updated_fam:
            for m in updated_fam["members"]:
                mp = self.players.get(m["telegramId"])
                if mp:
                    mp.family = updated_fam
                    await self.send_json(mp.ws, {"type": "family_update", "family": updated_fam})

    async def _on_family_upgrade(self, player: PlayerSession) -> None:
        if not player.family:
            await self.send_json(player.ws, {"type": "toast", "text": "Сначала создайте семью"})
            return
        lvl = player.family["level"]
        cost_wood = 4 * lvl
        cost_stone = 3 * lvl
        inv = player.inventory
        if inv.get("wood", 0) < cost_wood or inv.get("stone", 0) < cost_stone:
            await self.send_json(
                player.ws,
                {"type": "toast", "text": f"Нужно {cost_wood} дерева и {cost_stone} камня"},
            )
            return
        u = self.db.add_resources(player.telegram_id, wood=-cost_wood, stone=-cost_stone)
        if u:
            player.inventory = u["inventory"]
        fam = self.db.upgrade_family(player.family["id"])
        uxp = self.db.add_xp(player.telegram_id, 25)
        if uxp:
            player.xp = uxp["xp"]
            player.level = uxp["level"]
        await self.send_json(
            player.ws,
            {"type": "progress_update", "xp": player.xp, "level": player.level, "inventory": player.inventory},
        )
        if fam:
            for m in fam["members"]:
                mp = self.players.get(m["telegramId"])
                if mp:
                    mp.family = fam
                    await self.send_json(mp.ws, {"type": "family_update", "family": fam, "toast": f"Семейный очаг улучшен до уровня {fam['level']}!"})


def create_app() -> web.Application:
    town = TownServer()
    app = web.Application()
    app["town"] = town

    app.on_startup.append(town.start_weather_loop)
    app.on_cleanup.append(town.stop_weather_loop)

    app.router.add_get("/", town.handle_index)
    app.router.add_get("/ws", town.handle_ws)
    app.router.add_get("/api/health", town.handle_health)
    app.router.add_get("/api/world-layout", town.handle_layout)
    app.router.add_post("/api/auth/session", town.handle_auth_session)
    app.router.add_get("/api/profile/{tg_id}", town.handle_profile)
    app.router.add_get("/api/dm", town.handle_dm_list)
    app.router.add_get("/api/dm/{tg_id}", town.handle_dm_history)
    app.router.add_get("/api/weather", town.handle_weather_get)

    app.router.add_static("/js/", os.path.join(FRONTEND_DIR, "js"), show_index=False)
    app.router.add_static("/shared/", SHARED_DIR, show_index=False)
    app.router.add_static("/assets/", ASSETS_DIR, show_index=False)

    async def handle_style(request: web.Request) -> web.FileResponse:
        return web.FileResponse(os.path.join(FRONTEND_DIR, "style.css"))

    app.router.add_get("/style.css", handle_style)
    return app


if __name__ == "__main__":
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8080"))
    logger.info("Starting 3D-Городок server on http://%s:%d (DEV_MODE=%s)", host, port, DEV_MODE)
    web.run_app(create_app(), host=host, port=port)
