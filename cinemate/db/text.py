"""Fit strings from external sources into the length of their database column."""

import re

from sqlalchemy.orm import InstrumentedAttribute

ELLIPSIS = "…"


def fit[T](column: InstrumentedAttribute, value: T) -> T:
    """``value`` cut to the length of ``column`` with an ellipsis at the end.

    The length comes from the model (``String(n)``), so no numbers live in the callers. Values
    that are not strings, columns without a length (``Text``) and strings that fit stay as they
    are.
    """
    if not isinstance(value, str):
        return value
    length = getattr(column.type, "length", None)
    if length is None or len(value) <= length:
        return value
    if length <= len(ELLIPSIS):
        return value[:length]  # type: ignore[return-value]
    return value[: length - len(ELLIPSIS)] + ELLIPSIS  # type: ignore[return-value]


_CYRILLIC_NAME = re.compile(r"[А-Яа-яЁё][А-Яа-яЁё0-9 .,'’\-]*")


def is_cyrillic_name(value: object) -> bool:
    """A non-empty name written in Cyrillic (spaces, dots, hyphens, apostrophes allowed).

    A name with a Latin letter in it, like the English name TMDB returns when it has no
    translation, is not accepted.
    """
    return isinstance(value, str) and _CYRILLIC_NAME.fullmatch(value.strip()) is not None
