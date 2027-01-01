"""One broken module must not stop the rest of the tick.

    guard.run("social", social.tick, dt)                       a single call
    try: ... except Exception: guard.failed("npc", who)        inside of loops, costs nothing while all is well

The first traceback of every place is logged in full; repeats of it are only counted and reported once a minute.
guard.errors is a Counter by name: tests fail on anything in it.
"""
from __future__ import annotations

import logging
import sys
import time
from collections import Counter
from typing import Any, Callable

log = logging.getLogger("guard")
REPORT = 60.0            # s between two lines about the repeats of one place
KINDS = 200              # different errors remembered, more are only counted


class Guard:
    def __init__(self) -> None:
        self.errors: Counter = Counter()
        self._seen: dict[tuple, list] = {}           # place and line of the error -> [repeats, time of the last line in the log]

    def run(self, name: str, fn: Callable, *args: Any) -> Any:
        try:
            return fn(*args)
        except Exception:
            self.failed(name)

    def failed(self, name: str, who: Any = None) -> None:
        """Call it in an except block."""
        kind, _, tb = sys.exc_info()
        self.errors[name] += 1
        while tb is not None and tb.tb_next is not None:
            tb = tb.tb_next
        key = (name, kind, tb and tb.tb_frame.f_code.co_filename, tb and tb.tb_lineno)
        row, now = self._seen.get(key), time.monotonic()
        if row is None:
            if len(self._seen) < KINDS:
                self._seen[key] = [0, now]
                log.exception("%s failed%s", name, f" ({who})" if who is not None else "")
            return
        row[0] += 1
        if now - row[1] >= REPORT:
            log.error("%s: the same %s %d times in %d s, %d errors in all", name, getattr(kind, "__name__", kind), row[0], now - row[1], self.errors[name])
            row[:] = [0, now]
