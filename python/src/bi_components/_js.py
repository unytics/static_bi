"""What JavaScript does and Python does differently, in one place.

`spec.py` and `sql.py` are ports of `src/connectors/host-bridge.js` and `src/connectors/sql_compiler.js`.
They must refuse the same queries and write the same SQL. Where the two languages disagree on a detail
(what a space is, how a number is written, what counts as true), the JavaScript is the reference: an
expression accepted here and refused there would be a hole in one of the two.
"""

from __future__ import annotations

import math
import re
from decimal import Decimal
from typing import Any


class QueryError(ValueError):
    """A query that is refused. Its message is written for the author of the dashboard: it can be shown."""


def fail(message: str):
    raise QueryError(message)


# What `\s` matches in a JavaScript regular expression, and what `trim()` removes. Python's `\s` is another
# list: a no-break space before a parenthesis must be seen as a space here too, as DuckDB sees it.
SPACE = "\\t\\n\\x0b\\x0c\\r \\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff"
_BLANK = re.compile(f"[{SPACE}]*")


def pattern(source: str, flags: int = 0) -> re.Pattern:
    """A regular expression written as in the JavaScript file: `\\s` and `\\S` are those of JavaScript,
    `\\w`, `\\d` and `\\b` know ASCII only. Use it with `fullmatch` where the JavaScript has `^...$`:
    in Python `$` also matches before a final line break."""
    return re.compile(source.replace("\\s", f"[{SPACE}]").replace("\\S", f"[^{SPACE}]"), flags | re.ASCII)


def is_blank(text: str) -> bool:
    """`!text.trim()`"""
    return _BLANK.fullmatch(text) is not None


def length(text: str) -> int:
    """`text.length`: JavaScript counts UTF-16 units, so an emoji counts for two."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def truthy(value: Any) -> bool:
    """`!!value`: in JavaScript an empty list and an empty object are true."""
    if value is None or value is False or value == "":
        return False
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return not (value == 0 or value != value)
    return True


def is_number(value: Any) -> bool:
    """`typeof value === 'number'`. In Python `True` is also an `int`: it is not a number here."""
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def is_integer(value: Any) -> bool:
    """`Number.isInteger(value)`: 5.0 is an integer, as JSON makes no difference between 5 and 5.0."""
    return is_number(value) and (isinstance(value, int) or (math.isfinite(value) and value == int(value)))


def number_text(value: int | float) -> str:
    """`String(value)` for a number: 5.0 -> "5", 1e21 -> "1e+21", 1e-7 -> "1e-7"."""
    if isinstance(value, int):
        return str(value)
    if value != value:
        return "NaN"
    if math.isinf(value):
        return "Infinity" if value > 0 else "-Infinity"
    if value == 0:
        return "0"
    # The shortest digits that give the number back (what `repr` finds), laid out as ECMAScript says
    sign, all_digits, exponent = Decimal(repr(value)).as_tuple()
    digits = "".join(map(str, all_digits)).rstrip("0")
    exponent += len(all_digits) - len(digits)
    point = len(digits) + exponent  # position of the decimal point, counted from the first digit
    if 0 < point <= 21:
        text = digits + "0" * (point - len(digits)) if point >= len(digits) else f"{digits[:point]}.{digits[point:]}"
    elif -6 < point <= 0:
        text = "0." + "0" * -point + digits
    else:
        mantissa = digits[0] + ("." + digits[1:] if len(digits) > 1 else "")
        text = f"{mantissa}e{'+' if point > 0 else '-'}{abs(point - 1)}"
    return ("-" if sign else "") + text


def text(value: Any, missing: bool = False) -> str:
    """`String(value)`, for the values JSON can hold. `missing`: the key was not there (`undefined`)."""
    if missing:
        return "undefined"
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        return value
    if isinstance(value, (int, float)):
        return number_text(value)
    if isinstance(value, (list, tuple)):
        return ",".join("" if item is None else text(item) for item in value)
    if isinstance(value, dict):
        return "[object Object]"
    return str(value)


_LEADING_INTEGER = pattern(r"\s*([+-]?[0-9]+)")


def parse_int(value: Any) -> int | None:
    """`parseInt(value, 10)`: the integer a text starts with ("10 rows" -> 10), or None where JavaScript gives NaN."""
    match = _LEADING_INTEGER.match(text(value))
    return int(match[1]) if match else None


def same(left: Any, right: Any) -> bool:
    """`[left].includes(right)`: 1 is not "1", and true is not 1 (in Python `True == 1`)."""
    if isinstance(left, bool) or isinstance(right, bool):
        return left is right
    if is_number(left) and is_number(right):
        return left == right or (left != left and right != right)
    if isinstance(left, str) and isinstance(right, str):
        return left == right
    return left is right


def as_list(value: Any) -> list:
    """`[].concat(value ?? [])`: a list stays one, a single value becomes a list of one, nothing an empty list.
    A tuple or a set of allowed values, which JSON cannot hold but Python code writes, is taken as a list."""
    if value is None:
        return []
    if isinstance(value, (list, tuple, set, frozenset)):
        return list(value)
    return [value]
