"""The protocol of `<source-api>`, answered: one request holds the queries of a whole page.

    POST <url>   { ...body, "queries": { id: QuerySpec } }
             ->  { "answers": { id: { rows, meta } | { error } } }

It is described at the top of `src/connectors/http-api.js`. `answer_batch` takes the body as a `dict` and
returns the answer as a `dict`: it knows no web framework.
"""

from __future__ import annotations

import datetime
import logging
import math
import uuid
from decimal import Decimal
from typing import Any, Callable

from ._js import QueryError

__all__ = ["answer_batch", "plain"]

log = logging.getLogger("bi_components")


def plain(value: Any) -> Any:
    """A value JSON can hold, as the components read it: dates as ISO text, `Decimal` as a number.

    A number that is not finite (a division by zero in DuckDB gives `inf` or `nan`) becomes `None`:
    `json.dumps` would write `NaN`, which a browser refuses for the whole answer."""
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, Decimal):
        value = float(value)
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, (datetime.date, datetime.time)):  # a datetime is a date
        return value.isoformat()
    if isinstance(value, dict):
        return {str(key): plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(item) for item in value]
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, datetime.timedelta):
        return value.total_seconds()
    return str(value)


def _answer(spec: Any, resolve: Callable[[Any], Any]) -> dict[str, Any]:
    try:
        result = resolve(spec)
    except ValueError as error:  # a QueryError is one: a refused query, said to the component that asked
        return {"error": str(error) or "Invalid query"}
    except Exception:  # noqa: BLE001 - the detail goes to the log, never to the browser
        log.exception("A query failed")
        return {"error": "Query failed"}
    if isinstance(result, dict):
        rows, meta = result.get("rows"), result.get("meta")
    else:
        rows, meta = result, None  # the rows alone
    try:
        return {"rows": [plain(row) for row in (rows or [])], "meta": plain(meta) or {}}
    except Exception:  # noqa: BLE001 - what `resolve` returned is not rows
        log.exception("The answer of a query is not { rows, meta }")
        return {"error": "Query failed"}


def answer_batch(body_or_queries: Any, resolve: Callable[[Any], Any], *, max_queries: int = 100) -> dict[str, Any]:
    """Answers the queries of one request of `<source-api>`.

    - `body_or_queries`: the body of the request (`{"queries": {id: spec}, ...}`), or its queries (`{id: spec}`).
    - `resolve(spec)`: your function. It gets each query as the page sent it, and returns
      `{"rows": [...], "meta": {...}}` (or the rows alone). Check the query there: `validate_spec`.
    - `max_queries`: a bigger batch is refused as a whole.

    Returns `{"answers": {id: {"rows", "meta"} or {"error"}}}`, ready for `json.dumps`. One query that fails
    does not fail the others. A `QueryError`, or any `ValueError`, raised by `resolve` is the answer of that
    query: its message is shown where the chart would be. Any other exception is logged (logger
    `bi_components`) and answered with "Query failed": the page never sees its detail.

    Raises `QueryError` when the body itself is not a batch: answer it with a 400.
    """
    queries = body_or_queries
    if isinstance(queries, dict) and "queries" in queries:
        queries = queries["queries"]
    if not isinstance(queries, dict):
        raise QueryError('A batch is { "queries": { id: query } }')
    if len(queries) > max_queries:
        raise QueryError(f"A batch is at most {max_queries} queries")
    return {"answers": {str(query_id): _answer(spec, resolve) for query_id, spec in queries.items()}}
