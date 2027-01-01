"""Event bus between simulation modules + outbox of client messages.

Handlers: `bus.on('talked', fn)` -> `fn(**data)`. A handler may name only the fields it needs
(`def h(who, npc, **_)`, `def h(who)`), or take a single parameter that is not a field name and get the
whole dict (`def h(ev)`). `kind='*'` receives everything as `fn(event_name, data_dict)`.
Exceptions in handlers are logged (guard.py: once in full, then counted), never propagated to the emitter.

Outbox: `bus.push(scope, msg)`; scope = 'all' | ('near', x, z, r) | ('player', pid).
pid may be an int, '123' or 'p:123'. msg is a dict with 'type'. The server drains it every tick.
"""
from __future__ import annotations

import inspect
from collections import defaultdict
from typing import Any, Callable

from .guard import Guard


def _adapt(fn: Callable) -> Callable[[dict], Any]:
    try:
        params = list(inspect.signature(fn).parameters.values())
    except (TypeError, ValueError):
        return lambda d: fn(**d)
    if any(p.kind is p.VAR_KEYWORD for p in params):
        return lambda d: fn(**d)
    names = {p.name for p in params if p.kind in (p.POSITIONAL_OR_KEYWORD, p.KEYWORD_ONLY)}
    required = [p.name for p in params if p.default is p.empty and p.name in names]

    def call(d: dict) -> Any:
        if len(required) == 1 and required[0] not in d:
            return fn(d)
        return fn(**{k: v for k, v in d.items() if k in names})
    return call


class EventBus:
    def __init__(self, guard: Any = None) -> None:
        self.guard = guard or Guard()
        self._handlers: dict[str, list[tuple[Callable, Callable[[dict], Any]]]] = defaultdict(list)
        self.outbox: list[tuple[Any, dict]] = []

    def on(self, kind: str, fn: Callable) -> None:
        call = (lambda d: fn(*d)) if kind == "*" else _adapt(fn)
        self._handlers[kind].append((fn, call))

    def off(self, kind: str, fn: Callable) -> None:
        self._handlers[kind] = [h for h in self._handlers[kind] if h[0] != fn]

    # positional-only: event data itself may contain a field called `kind` (e.g. `interacted`)
    def emit(self, event: str, /, **data: Any) -> None:
        for fn, call in list(self._handlers.get(event, ())):
            try:
                call(data)
            except Exception:
                self.guard.failed(f"event {event}", getattr(fn, "__qualname__", fn))
        for fn, call in list(self._handlers.get("*", ())):
            try:
                call((event, data))
            except Exception:
                self.guard.failed(f"event {event}", getattr(fn, "__qualname__", fn))

    def push(self, scope: Any, msg: dict) -> None:
        self.outbox.append((scope, msg))

    def drain(self) -> list[tuple[Any, dict]]:
        out, self.outbox = self.outbox, []
        return out
