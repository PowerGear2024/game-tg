"""Fast JSON helpers: uses orjson when installed, falls back cleanly to stdlib json."""
from __future__ import annotations

import json
from typing import Any, Union

try:
    import orjson as _orjson
except ImportError:
    _orjson = None  # type: ignore[assignment]

HAS_ORJSON: bool = _orjson is not None


def dumps(obj: Any) -> str:
    """Serialize `obj` to compact UTF-8 JSON string."""
    if _orjson is not None:
        try:
            return _orjson.dumps(obj, option=_orjson.OPT_NON_STR_KEYS).decode("utf-8")
        except TypeError:
            pass
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def loads(data: Union[str, bytes]) -> Any:
    """Deserialize JSON string or bytes."""
    if _orjson is not None:
        return _orjson.loads(data)
    return json.loads(data)
