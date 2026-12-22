"""Money as integer cents. Floats from the parsers are converted exactly once, here."""
from __future__ import annotations

import math
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation


def to_cents(value) -> int:
    """Dollars (float / str / Decimal / int) -> integer cents, rounding half away from zero.

    Goes through ``repr`` of the float, so 0.1 + 0.2 -> 30 and 19.99 -> 1999, never 1998 from binary
    floating point. Raises ValueError for NaN/inf/garbage."""
    if isinstance(value, bool):
        raise ValueError("bool is not money")
    if isinstance(value, int):
        return value * 100
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"not a finite amount: {value!r}")
        d = Decimal(repr(value))
    else:
        try:
            d = Decimal(str(value).replace(",", "").replace("$", "").strip())
        except InvalidOperation as e:
            raise ValueError(f"not an amount: {value!r}") from e
        if not d.is_finite():
            raise ValueError(f"not a finite amount: {value!r}")
    return int((d * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
