"""In-memory DuckDB semantic engine for the BI Components Python examples.

The browser side (embedDashboard) already validates what the sandboxed dashboard asks. This module
validates everything again on the server, because the page runs in the viewer's browser and cannot be
trusted either. The checks every application makes come from the Python package (`pip install bi-components`):

- `bi_components.validate_spec` rebuilds a clean QuerySpec from an untrusted payload. `validate_spec`, below,
  adds what only this engine knows: which measures, dimensions and params exist (white lists);
- `bi_components.restrict_filters` applies row-level security, failing closed;
- `SemanticEngine.query` turns the spec into SQL. Names come from the white lists below, every
  value goes through query parameters: no value is ever written into the SQL text.
"""

from __future__ import annotations

import datetime
from pathlib import Path
from typing import Any

import bi_components
import duckdb
from bi_components import restrict_filters

# name -> (SQL expression, display label, format understood by BI Components)
METRICS: dict[str, tuple[str, str, str]] = {
    "revenue": ("sum(revenue)", "Revenue", "eur"),
    "net_revenue": ("sum(revenue - discount)", "Net revenue", "eur"),
    "orders": ("count(*)", "Orders", "int"),
    "units": ("sum(quantity)", "Units", "int"),
    "avg_order_value": ("sum(revenue) / nullif(count(*), 0)", "Average order value", "eur"),
    "discount_rate": ("sum(discount) / nullif(sum(revenue), 0)", "Discount rate", "pct"),
}
DIMENSIONS = ("country", "channel", "category")
ATTRIBUTES: tuple[str, ...] = ()
GRANULARITIES = ("day", "week", "month", "quarter", "year")
# How a day of the comparison period is moved onto the current period
COMPARISONS = {"yoy": "d + interval 1 year", "mom": "d + interval 1 month", "prev_period": "d + $period_days"}
PARAMS = {"exclude_discounts": bool}
TIME_COLUMN = "date"
MAX_LIMIT = 10_000

# Queries the dashboard can only ask by name: their definition stays on the server.
NAMED_QUERIES = {
    "category_mix": {"metrics": ["revenue", "orders", "avg_order_value"], "dimensions": ["category"], "sort_by": "revenue"},
}
SPEC_KEYS = {
    "mode", "metrics", "dimensions", "attributes", "date_granularity", "date_range", "filters",
    "period_comparison_method", "sort_by", "sort_ascending", "limit", "params",
}


def _known(names: list[str] | None, allowed: tuple[str, ...] | dict, label: str) -> list[str]:
    unknown = [name for name in names or [] if name not in allowed]
    if unknown:
        raise ValueError(f"Unknown {label}: {', '.join(unknown)[:100]}")
    return list(names or [])


def _params(params: dict) -> dict:
    """Given to `bi_components.validate_spec`: the `param-*` this engine understands, or a refusal."""
    if any(key not in PARAMS or not isinstance(value, PARAMS[key]) for key, value in params.items()):
        raise ValueError("Invalid params")
    return params


def validate_spec(raw: Any) -> dict[str, Any]:
    """Rebuilds a clean semantic spec from an untrusted payload, or raises ValueError.

    The package checks the shape of the query (types, sizes, dates, limit, what can be sorted on). The names
    are checked here, against the dictionary of this engine."""
    if not isinstance(raw, dict) or raw.get("mode") != "semantic":
        raise ValueError("Only semantic queries are accepted")
    extra = set(raw) - SPEC_KEYS
    if extra:
        raise ValueError(f"Unexpected fields: {', '.join(sorted(extra))[:100]}")
    spec = bi_components.validate_spec(raw, max_limit=MAX_LIMIT, comparisons=list(COMPARISONS), time_column=TIME_COLUMN, sanitize_params=_params)

    filters = spec["filters"] or {}
    if any(dimension not in DIMENSIONS for dimension in filters):
        raise ValueError("Invalid filters")
    return {
        **spec,
        "metrics": _known(spec["metrics"], METRICS, "metrics"),
        "dimensions": _known(spec["dimensions"], DIMENSIONS, "dimensions"),
        "attributes": _known(spec["attributes"], ATTRIBUTES, "attributes"),
        "date_range": [datetime.date.fromisoformat(day) for day in spec["date_range"]] if spec["date_range"] else None,
        "filters": filters,
        "params": spec.get("params", {}),
    }


class SemanticEngine:
    """Answers semantic QuerySpecs over the orders dataset of the BI Components examples."""

    def __init__(self, csv_path: Path | str):
        self.connection = duckdb.connect(":memory:")
        # The dataset has no discount column: one is derived, so that the example has a ratio metric
        # and a business parameter (exclude_discounts) to show.
        self.connection.execute(
            """
            create table orders as
            select *, round(revenue * case
                when channel = 'Marketplace' then 0.05
                when channel = 'Web' and customer_type = 'Returning' then 0.10
                else 0 end, 2) as discount
            from read_csv(?, header = true)
            """,
            [str(csv_path)],
        )
        self.first_day, self.last_day = self.connection.execute("select min(date), max(date) from orders").fetchone()

    @property
    def dictionary(self) -> dict[str, list[str]]:
        return {"metrics": list(METRICS), "dimensions": list(DIMENSIONS), "attributes": list(ATTRIBUTES)}

    def resolve(self, payload: Any) -> dict[str, Any]:
        """A named query (`{"mode": "named", "name": id, ...context}`) becomes the spec stored on the server."""
        if isinstance(payload, dict) and payload.get("mode") == "named":
            named = NAMED_QUERIES.get(payload.get("name")) if isinstance(payload.get("name"), str) else None
            if named is None:
                raise ValueError("Unknown named query")
            context = {key: payload[key] for key in ("filters", "date_range", "params") if payload.get(key) is not None}
            return {"mode": "semantic", **context, **named}
        return payload

    def query(self, payload: Any, row_level_filters: dict | None = None) -> dict[str, Any]:
        """Validates, applies row-level security, runs. Returns `{"rows": [...], "meta": {...}}`."""
        spec = validate_spec(self.resolve(payload))
        filters = restrict_filters(spec["filters"], row_level_filters)
        metrics = spec["metrics"] or ["orders"]  # "which values does this dimension have?"
        start, end = spec["date_range"] or [self.first_day, self.last_day]
        params: dict[str, Any] = {"start": start, "end": end}

        conditions = ["true"]
        for index, (dimension, value) in enumerate(filters.items()):
            params[f"filter_{index}"] = [str(v) for v in (value if isinstance(value, list) else [value])]
            conditions.append(f"list_contains($filter_{index}, {dimension})")  # `dimension` is white-listed
        if spec["params"].get("exclude_discounts"):
            conditions.append("discount = 0")

        granularity = spec["date_granularity"]
        columns = [*([TIME_COLUMN] if granularity else []), *spec["dimensions"]]

        def aggregate(day: str) -> str:
            bucket = [f"strftime(date_trunc('{granularity}', {day}), '%Y-%m-%d') as {TIME_COLUMN}"] if granularity else []
            selected = [*bucket, *spec["dimensions"], *(f"{METRICS[name][0]} as {name}" for name in metrics)]
            group_by = f"group by {', '.join(str(i + 1) for i in range(len(columns)))}" if columns else ""
            return (
                f"select {', '.join(selected)} from (select *, cast(date as date) as d from orders) "
                f"where {' and '.join(conditions)} and cast({day} as date) between $start and $end {group_by}"
            )

        comparison = spec["period_comparison_method"]
        if comparison:
            params["period_days"] = (end - start).days + 1
            join = " and ".join(f"cur.{column} is not distinct from previous.{column}" for column in columns) or "true"
            compared = ", ".join(
                f"previous.{name} as {name}_prev, (cur.{name} - previous.{name}) / nullif(abs(previous.{name}), 0) as {name}_variation"
                for name in metrics
            )
            sql = f"select cur.*, {compared} from ({aggregate('d')}) cur left join ({aggregate(COMPARISONS[comparison])}) previous on {join}"
        else:
            sql = f"select * from ({aggregate('d')}) cur"

        sort_by = spec["sort_by"] or (TIME_COLUMN if granularity else (spec["dimensions"][0] if spec["dimensions"] else None))
        if sort_by:
            ascending = spec["sort_ascending"] or spec["sort_by"] is None
            sql += f" order by cur.{sort_by} {'asc' if ascending else 'desc'} nulls last"
        if spec["limit"]:
            sql += " limit $limit"
            params["limit"] = spec["limit"]

        used = {name: value for name, value in params.items() if f"${name}" in sql}
        cursor = self.connection.cursor().execute(sql, used)
        names = [column[0] for column in cursor.description]
        rows = [{name: _plain(value) for name, value in zip(names, row)} for row in cursor.fetchall()]
        if not spec["metrics"]:
            rows = [{column: row[column] for column in columns} for row in rows]
        meta: dict[str, Any] = {
            "formats": {name: METRICS[name][2] for name in metrics},
            "labels": {name: METRICS[name][1] for name in metrics},
        }
        if granularity:
            meta["time_col"] = TIME_COLUMN
        if comparison:
            meta["comparisons"] = {name: f"{name}_prev" for name in metrics}
        return {"rows": rows, "meta": meta}


def _plain(value: Any) -> Any:
    """JSON-friendly values for the browser."""
    if isinstance(value, (datetime.date, datetime.datetime)):
        return value.isoformat()
    if value is not None and not isinstance(value, (str, int, float, bool)):
        return float(value)  # Decimal
    return value
