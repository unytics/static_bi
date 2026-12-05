"""The query of a component, checked: a port of `sanitizeSpec`, `sanitizeFilters`, `sanitizeDateRange` and
`restrictFilters` of `src/connectors/host-bridge.js`.

A page runs in the browser of a visitor: what it sends is untrusted, whoever wrote the page. `validate_spec`
rebuilds a clean query from it, `restrict_filters` applies the rights of the user. Both refuse with a
`QueryError`, whose message is the one of the JavaScript.

The functions come in the order of the JavaScript file, with its comments, so the two can be read side by side.
The cases of `tests/fixtures/validate_spec.json` and `filters.json` run in both languages.
"""

from __future__ import annotations

import copy
from typing import Any, Callable

from ._js import QueryError, as_list, fail, is_integer, is_number, length, pattern, same, text, truthy

__all__ = ["QueryError", "validate_spec", "restrict_filters", "sanitize_filters", "sanitize_date_range"]

DATE = pattern(r"\d{4}-\d{2}-\d{2}")
IDENTIFIER = pattern(r"\w{1,100}")
GRANULARITIES = ["day", "week", "month", "quarter", "year"]
COMPARISONS = ["yoy", "mom", "prev_period"]

# Everything coming from the page is bounded: a value the server stores, logs or forwards
# must not be usable to carry large amounts of data out of the dashboard.
MAX_TEXT = 256


def _is_primitive(value: Any) -> bool:
    return is_number(value) or isinstance(value, bool) or (isinstance(value, str) and length(value) <= MAX_TEXT)


def _names(value: Any, allowed: list[str] | None, label: str, *, nullable: bool = True) -> list[str] | None:
    if value is None:
        return None if nullable else fail(f"{label} is required")
    if not isinstance(value, list) or len(value) > 50 or any(not isinstance(name, str) for name in value):
        fail(f"{label} must be a list of strings")
    for name in value:
        if allowed and name not in allowed:
            fail(f"Unknown {label}: {name}")
    return list(value) if value else (None if nullable else fail(f"{label} is required"))


def _one_of(value: Any, allowed: list[str], label: str) -> str | None:
    if value is None or value == "":
        return None
    return value if isinstance(value, str) and value in allowed else fail(f"Invalid {label}: {text(value)[:50]}")


def sanitize_filters(filters: Any) -> dict[str, Any] | None:
    """The filters of a query, checked: `{dimension: value or list of values}`, or None when there is none."""
    if filters is None:
        return None
    if not isinstance(filters, dict):
        fail("filters must be an object")
    clean = {}
    if len(filters) > 100:
        fail("Too many filters")
    for dimension, value in filters.items():
        if not isinstance(dimension, str) or not dimension or length(dimension) > 200:
            fail(f"Invalid filter dimension: {text(dimension)[:50]}")
        values = value if isinstance(value, list) else [value]
        if len(values) > 1000 or not all(_is_primitive(item) for item in values):
            fail(f"Filter values must be primitives of at most {MAX_TEXT} characters (dimension {dimension})")
        clean[dimension] = list(value) if isinstance(value, list) else value
    return clean or None


# Row-level security: restricts the filters asked by the page to what the user may see.
# On a dimension the user is limited on, the asked values are intersected with the allowed ones,
# so a click on one allowed value still narrows the result (it is not overwritten by the whole list).
# Asking only for values outside the allowed ones is an access error.
# A user allowed nothing on a dimension (empty list) is refused: the function never returns an empty filter.
#   restrict_filters({"store_code": "M001"}, {"store_code": ["M001", "M002"]})  ->  {"store_code": "M001"}
def restrict_filters(filters: dict[str, Any] | None, row_level_filters: dict[str, Any] | None) -> dict[str, Any]:
    """The filters asked, restricted to what the user may see (`{dimension: allowed values}`).

    Raises `QueryError` ("Access denied: ...") when nothing asked is allowed, or when nothing is allowed."""
    restricted = dict(filters or {})
    for dimension, allowed_values in (row_level_filters or {}).items():
        allowed = as_list(allowed_values)
        if not allowed:
            # An empty scope means "nothing", never "no restriction": an empty filter would be ignored downstream.
            fail(f"Access denied: no access to any {dimension}")
        asked = restricted.get(dimension)
        if asked is None or (isinstance(asked, list) and not asked):
            restricted[dimension] = allowed if isinstance(allowed_values, (list, tuple, set, frozenset)) else allowed_values
            continue
        kept = [value for value in as_list(asked) if any(same(value, one) for one in allowed)]
        if not kept:
            fail(f"Access denied: no access to the requested {dimension}")
        restricted[dimension] = kept if isinstance(asked, list) and len(kept) > 1 else kept[0]
    return restricted


def sanitize_date_range(date_range: Any) -> list[str] | None:
    """The period of a query, checked: `["YYYY-MM-DD", "YYYY-MM-DD"]`, or None."""
    if date_range is None:
        return None
    valid = isinstance(date_range, list) and len(date_range) == 2 and all(isinstance(date, str) and DATE.fullmatch(date) for date in date_range)
    return [date_range[0], date_range[1]] if valid else fail('date_range must be ["YYYY-MM-DD", "YYYY-MM-DD"]')


def _sanitize_limit(limit: Any, max_limit: int) -> int | None:
    if limit is None:
        return None
    return int(limit) if is_integer(limit) and 0 < limit <= max_limit else fail("Invalid limit")


# `spec.params` is the extension point of a QuerySpec (`param-*` attributes of the components).
# The library does not know what they mean: they are kept only if the application gives `sanitize_params`,
# a function returning the clean params (or raising). Without it they are dropped.
def _sanitize_params(params: Any, sanitize_params: Callable[[dict], dict | None] | None) -> dict[str, Any]:
    if params is None or not sanitize_params:
        return {}
    if not isinstance(params, dict):
        fail("params must be an object")
    clean = sanitize_params(dict(params))
    return {"params": clean} if clean else {}


# Rebuilds a clean QuerySpec from an untrusted message. Unknown keys are dropped: a page cannot
# add arguments to the query. What depends on the user (rights, cache keys...) is added by
# the code that calls this function, which is yours.
def validate_spec(
    raw: Any,
    *,
    max_limit: int = 10000,
    comparisons: list[str] | None = None,
    time_column: str = "date",
    values_metric: str | None = None,
    sanitize_params: Callable[[dict], dict | None] | None = None,
    state: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """A clean query, rebuilt from what a page sent. Raises `QueryError` when it is refused.

    The result has a `mode`, and the fields of that mode:

    - `"semantic"`: names of measures and dimensions. Their shape is checked; which ones exist is for you to say.
    - `"table"`: SQL expressions on a table. The obvious checks are made (see `check_table_spec`); give
      `compile_sql` the tables and columns it may read.
    - `"named"`: a query you define, by its name. You decide which names exist.

    - `max_limit`: the biggest `limit` accepted.
    - `comparisons`: the values of `period_comparison_method` you know (`yoy`, `mom`, `prev_period` by default).
    - `time_column`: the name of the time column of a time series, which it may be sorted on.
    - `values_metric`: the metric to add to a query asking for the values of a dimension (`<ui-filter>`),
      for an engine that cannot run a query without one.
    - `sanitize_params`: a function that gets the `param-*` attributes and returns those to keep (or raises).
      Without it they are dropped.
    - `state`: for a named query, the selection it gets: `{"filters": ..., "date_range": ...}`. In JavaScript
      it is the one the Host holds. A server holds none: without `state`, the selection sent with the name is
      checked and kept.
    """
    max_limit = max_limit or 10000
    if isinstance(raw, str):
        raw = {"mode": "named", "name": raw}  # dashboard.query('region_profile'): short for a named query
    if not isinstance(raw, dict):
        fail("Invalid query spec")

    if raw.get("mode") == "named":
        # A query the application defines, by its name: you know which exist. It gets the selection of the
        # viewer as `state` gives it (already checked), or as the page sent it (checked here).
        name = raw.get("name")
        if not isinstance(name, str) or not IDENTIFIER.fullmatch(name):
            fail(f"Invalid named query: {text(name, 'name' not in raw)[:50]}")
        if state is None:
            filters = sanitize_filters(raw.get("filters"))
            date_range = sanitize_date_range(raw.get("date_range"))
        else:
            filters = copy.deepcopy(state.get("filters")) or None
            date_range = state.get("date_range") or state.get("dateRange")
            date_range = list(date_range) if date_range else None
        return {
            "mode": "named",
            "name": name,
            "filters": filters,
            "date_range": date_range,
            **_sanitize_params(raw.get("params"), sanitize_params),
        }

    if raw.get("mode") == "table":
        from .sql import check_table_spec  # sql.py imports this module's errors

        # SQL expressions on a table. Refuse them if your engine does not take them.
        spec = {
            "mode": "table",
            "table": raw["table"] if isinstance(raw.get("table"), str) else fail("Invalid table"),
            "metrics": _names(raw.get("metrics"), None, "metrics") or [],
            "dimensions": _names(raw.get("dimensions"), None, "dimensions") or [],
            "breakdown": raw["breakdown"] if isinstance(raw.get("breakdown"), str) else None,
            "attributes": _names(raw.get("attributes"), None, "attributes") or [],
            "filters": sanitize_filters(raw.get("filters")) or {},
            "date_range": sanitize_date_range(raw.get("date_range")),
            "sort_by": raw["sort_by"] if isinstance(raw.get("sort_by"), str) else None,
            "sort_ascending": raw.get("sort_ascending") is True,
            "limit": _sanitize_limit(raw.get("limit"), max_limit),
        }
        if "breakdown_limit" in raw:
            spec["breakdown_limit"] = _sanitize_limit(raw["breakdown_limit"], 100)
        if raw.get("normalized") is True:
            spec["normalized"] = True
        if truthy(raw.get("where")):
            fail('Raw "where" clauses are not allowed from an iframe')
        spec.update(_sanitize_params(raw.get("params"), sanitize_params))
        # Obvious checks only: a plain table name, one expression each, no statement or unsafe function.
        # Which table and columns exist, and who may read them, is for you to say: `compile_sql(spec, tables=...)`.
        return check_table_spec(spec)

    if raw.get("mode") != "semantic":
        fail(f"Unsupported query mode: {text(raw.get('mode'), 'mode' not in raw)[:50]}")
    # Names are checked for their shape only: which ones exist is for your engine to say.
    dimensions = _names(raw.get("dimensions"), None, "dimensions")
    metrics = _names(raw.get("metrics"), None, "metrics") or []
    if not metrics:
        # No metric but a dimension: "which values does this dimension have?" (asked by <ui-filter>).
        # `values_metric` names the metric to use for engines that cannot run a query without one.
        if not dimensions:
            fail("metrics is required")
        metrics = [values_metric] if values_metric else []
    attributes = _names(raw.get("attributes"), None, "attributes")
    date_granularity = _one_of(raw.get("date_granularity"), GRANULARITIES, "date_granularity")
    # A time series also has a time column (`meta.time_col` of the answer), which can be sorted on.
    sortable = [*metrics, *(dimensions or []), *(attributes or []), *([time_column or "date"] if date_granularity else [])]
    return {
        "mode": "semantic",
        "metrics": metrics,
        "dimensions": dimensions,
        "attributes": attributes,
        "date_granularity": date_granularity,
        "date_range": sanitize_date_range(raw.get("date_range")),
        "filters": sanitize_filters(raw.get("filters")),
        "period_comparison_method": _one_of(raw.get("period_comparison_method"), comparisons or COMPARISONS, "period_comparison_method"),
        "sort_by": _one_of(raw.get("sort_by"), sortable, "sort_by"),
        "sort_ascending": raw.get("sort_ascending") is True,
        "limit": _sanitize_limit(raw.get("limit"), max_limit),
        **_sanitize_params(raw.get("params"), sanitize_params),
    }
