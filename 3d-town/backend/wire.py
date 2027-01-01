"""WebSocket frames made by hand, so that everything a player gets in a tick leaves with one write to the socket (CONTRACT §24).

aiohttp sends every message with a write of its own and, when compression was agreed on, compresses all of them. Here the same text
for many players is encoded once, small messages and snapshots go out as they are, and only big ones are compressed. Each compressed
message stands alone (RFC 7692 allows that whatever was agreed on about the context), so the order of plain and packed ones is free.
Pings, pongs and the closing handshake stay with aiohttp: its frames are written whole, they cannot end up inside one of ours."""
from __future__ import annotations

import zlib
from struct import pack
from typing import Dict, List, Tuple

PACK_FROM = 1400                     # bytes; below one network packet there is nothing to win
TAIL = b"\x00\x00\xff\xff"


def frame(text: str, wbits: int = 0) -> bytes:
    """One server text frame. wbits = window agreed on for compression, 0 = none."""
    data, first = text.encode("utf-8"), 0x81
    if wbits and len(data) >= PACK_FROM and not text.startswith('{"type":"snap"'):
        z = zlib.compressobj(1, zlib.DEFLATED, -max(9, wbits))
        data, first = (z.compress(data) + z.flush(zlib.Z_SYNC_FLUSH)).removesuffix(TAIL), 0xC1
    n = len(data)
    if n < 126:
        return bytes((first, n)) + data
    return (pack("!BBH", first, 126, n) if n < 65536 else pack("!BBQ", first, 127, n)) + data


class Frames:
    """Ready frames of the texts that went to somebody in this round: a chat line for five hundred is encoded once."""

    def __init__(self) -> None:
        self._have: Dict[Tuple[int, str], bytes] = {}

    def join(self, texts: List[str], wbits: int) -> bytes:
        out, have = [], self._have
        for t in texts:
            f = have.get((wbits, t))
            if f is None:
                f = have[(wbits, t)] = frame(t, wbits)
            out.append(f)
        return b"".join(out)

    def clear(self) -> None:
        self._have.clear()
