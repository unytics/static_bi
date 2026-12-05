"""Compiles a QuerySpec (`mode: "table"`) into a DuckDB SQL query: a port of `src/connectors/sql_compiler.js`.

This is the only place where SQL strings are built: BI components never see SQL.
Pure functions, no dependency. The functions come in the order of the JavaScript file, with its comments,
so the two can be read side by side. The cases of `tests/fixtures/` run in both languages: the same query
gives the same SQL, character for character, and is refused with the same message.

For another database than DuckDB, translate the result: `sqlglot.transpile(sql, read="duckdb", write="bigquery")[0]`.
"""

from __future__ import annotations

import re
from typing import Any

from ._js import SPACE, QueryError, fail, is_blank, is_number, length, number_text, parse_int, pattern, text, truthy

__all__ = [
    "QueryError", "compile_sql", "applicable_filters", "validate_expression", "check_expression",
    "check_table_spec", "validate_table_spec", "split_alias", "is_aggregate",
]


# ---------------------------------------------------------------------------
# From src/query_spec.js: the two functions the compiler needs
# ---------------------------------------------------------------------------

_ALIAS = pattern(r'(.*\S)\s+as\s+(?:"([^"]+)"|([A-Za-z_]\w*))', re.IGNORECASE | re.DOTALL)


# "sum(ca) as ca" -> { expression: "sum(ca)", alias: "ca" }  (only a top-level, trailing alias)
def split_alias(value: Any) -> dict[str, str | None]:
    value = "" if value is None else text(value)
    match = _ALIAS.fullmatch(value)
    if match and match[1].count("(") == match[1].count(")"):  # balanced: the alias is not inside a call such as cast(x as date)
        return {"expression": match[1], "alias": match[2] or match[3]}
    return {"expression": value, "alias": None}


_AGGREGATE = pattern(
    r"\b(sum|avg|mean|min|max|count|median|mode|any_value|first|last|arg_max|arg_min|max_by|min_by|string_agg|group_concat|listagg|list|array_agg"
    r"|product|bool_and|bool_or|bit_and|bit_or|bit_xor|histogram|entropy|kurtosis|skewness|mad|corr|stddev\w*|var_\w+|variance|covar_\w+|regr_\w+"
    r"|quantile\w*|percentile_\w+|approx_\w+)\s*\(",
    re.IGNORECASE,
)


def is_aggregate(expression: Any) -> bool:
    return _AGGREGATE.search(text(expression) if truthy(expression) else "") is not None


# ---------------------------------------------------------------------------
# src/connectors/sql_compiler.js
# ---------------------------------------------------------------------------

# The SQL of a measure / dimension written with an alias: "sum(ca) as ca" -> "sum(ca)".
# Result columns are always named after the full string of the spec, so the alias never reaches the SQL.
def _sql(value: Any) -> str:
    return split_alias(value)["expression"]


_DATE = pattern(r"\d{4}-\d{2}-\d{2}")
_WORD = pattern(r"\w+")


# A spec that went through `validate_spec` holds lists and a dict where they are expected. One written by hand
# may not: where the JavaScript stops on a TypeError, or reads a text as a list of letters, this port refuses.
def _list(spec: dict, key: str) -> list:
    value = spec.get(key)
    if not truthy(value):
        return []
    return list(value) if isinstance(value, (list, tuple)) else fail(f"{key} must be a list of strings")


def _filters(spec: dict) -> dict:
    filters = spec.get("filters")
    if not truthy(filters):
        return {}
    return filters if isinstance(filters, dict) else fail("filters must be an object")


def _literal(value: Any) -> str:
    if is_number(value) and value == value and value not in (float("inf"), float("-inf")):
        return number_text(value)
    if isinstance(value, bool):
        return text(value)
    return "'" + text(value).replace("'", "''") + "'"


def _alias(name: Any) -> str:
    return '"' + text(name).replace('"', '""') + '"'


def _where_clause(spec: dict, date_columns: dict[str, str] | None = None) -> str:
    conditions = []
    if truthy(spec.get("where")):
        conditions.append(f"({text(spec['where'])})")
    for dimension, value in _filters(spec).items():
        # A filter key may be an expression (date_trunc('month', date)): it is isolated in parentheses
        # so that it can never change the meaning of the other conditions.
        column = dimension if _WORD.fullmatch(dimension) else f"({_sql(dimension)})"
        if isinstance(value, (list, tuple)):
            if value:
                conditions.append(f"{column} in ({', '.join(map(_literal, value))})")
        elif value is not None:
            conditions.append(f"{column} = {_literal(value)}")
    date_column = spec.get("date_column") or (date_columns or {}).get(spec.get("table"))
    if truthy(spec.get("date_range")) and date_column:
        date_range = spec["date_range"]
        if not isinstance(date_range, (list, tuple)) or len(date_range) < 2 or not all(isinstance(date, str) and _DATE.fullmatch(date) for date in date_range[:2]):
            fail('date_range must be ["YYYY-MM-DD", "YYYY-MM-DD"]')
        start, end = date_range[:2]
        conditions.append(f"cast({text(date_column)} as date) between date '{start}' and date '{end}'")
    return f"where {' and '.join(conditions)}" if conditions else ""


def _order_clause(spec: dict, fallback: str | None = None) -> str:
    expression = _sql(spec.get("sort_by") or fallback or "")
    return f"{expression} {'asc' if truthy(spec.get('sort_ascending')) else 'desc'} nulls last" if expression else ""


# Options:
# - date_columns: { table: column } used to apply `spec["date_range"]`
# - tables: { table: [columns] } when given, the spec is validated in strict mode
#   (see `validate_table_spec`) before any SQL is produced.
def compile_sql(spec: dict, *, tables: dict[str, list[str]] | None = None, date_columns: dict[str, str] | None = None) -> str:
    """The DuckDB SQL of a table-mode query. Raises `QueryError` when the query is refused.

    Give `tables` (`{"sales": ["date", "region", "revenue"]}`) for a query that comes from a page: the table
    and every word of every expression must then be known. Without it nothing is checked: the query must
    come from your own code. `date_columns` (`{"sales": "date"}`) names the column `date_range` applies to.
    """
    if not isinstance(spec, dict) or spec.get("mode") != "table" or not truthy(spec.get("table")):
        fail('compileSQL only accepts a QuerySpec with mode "table"')
    if not isinstance(spec["table"], str):  # the JavaScript writes String(table): ["sales"] reads as sales
        fail(f"Invalid table: {text(spec['table'])[:50]}")
    if tables is not None:  # an empty dict is a list of tables too: it allows none
        validate_table_spec(spec, tables)
    limit = None if spec.get("limit") is None else parse_int(spec["limit"])
    if spec.get("limit") is not None and not (limit is not None and limit > 0):
        fail("limit must be a positive integer")
    where = _where_clause(spec, date_columns)
    metrics = _list(spec, "metrics")
    by = _list(spec, "dimensions")

    if truthy(spec.get("breakdown")):
        return _compile_breakdown(spec, where, limit)

    columns = [*by, *_list(spec, "attributes")]
    aggregated = any(is_aggregate(metric) for metric in metrics)

    def measure(metric):
        return f"({_sql(metric)}) / nullif(sum({_sql(metric)}) over (), 0)" if truthy(spec.get("normalized")) and is_aggregate(metric) else _sql(metric)

    selected = [
        *(f"{_sql(column)} as {_alias(column)}" for column in columns),
        *(f"{measure(metric)} as {_alias(metric)}" for metric in metrics),
    ]

    group_by = ""
    if aggregated:
        group_by = f"group by {', '.join(str(i + 1) for i in range(len(columns)))}" if columns else ""
    elif selected and (is_aggregate(spec.get("sort_by")) or not metrics):
        # No aggregated measure: distinct rows (optionally sorted by an aggregate)
        group_by = f"group by {', '.join(str(i + 1) for i in range(len(selected)))}"

    order = _order_clause(spec)
    return "\n".join(filter(None, [
        f"select {', '.join(selected) if selected else '*'}",
        f"from {spec['table']}",
        where,
        group_by,
        f"order by {order}" if order else "",
        f"limit {limit}" if limit else "",
    ]))


# One row per (dimension, breakdown) pair, restricted to the top breakdown values
# and to the first `limit` dimension values. The components pivot the result.
def _compile_breakdown(spec: dict, where: str, limit: int | None) -> str:
    dimensions = _list(spec, "dimensions")
    metrics = _list(spec, "metrics")
    if not dimensions or not truthy(dimensions[0]) or not metrics or not truthy(metrics[0]):
        fail("A breakdown needs one dimension (by) and one measure")
    by = _sql(dimensions[0])
    metric = _sql(metrics[0])
    breakdown = _sql(spec["breakdown"])
    breakdown_limit = parse_int(spec.get("breakdown_limit")) or 6
    measure = f"({metric}) / nullif(sum({metric}) over (partition by {by}), 0)" if truthy(spec.get("normalized")) else metric
    return "\n".join([
        "with",
        f"__by__ as (select {by} as k, row_number() over (order by {_order_clause(spec, by)}) as rn from {spec['table']} {where} group by 1),",
        f"__breakdown__ as (select {breakdown} as k from {spec['table']} {where} group by 1 order by {metric} desc nulls last limit {breakdown_limit}),",
        f"__groups__ as (select {by} as d, {breakdown} as b, {measure} as m from {spec['table']} {where} group by 1, 2)",
        f"select g.d as {_alias(dimensions[0])}, g.b as {_alias(spec['breakdown'])}, g.m as {_alias(metrics[0])}",
        "from __groups__ g join __by__ on g.d is not distinct from __by__.k",
        f"where g.b in (select k from __breakdown__){f' and __by__.rn <= {limit}' if limit else ''}",
        "order by __by__.rn, g.b",
    ])


_STRING = pattern(r"'(?:[^']|'')*'")
_FILTER_WORD = pattern(r"[A-Za-z_]\w*(?!\w*\s*\()")


# Global filters are shared by every component of a page, whatever its table.
# Keeps the filters this table can answer: those whose columns all exist in the table.
def applicable_filters(filters: dict[str, Any] | None, columns: list[str]) -> dict[str, Any]:
    known = {column.lower() for column in columns}
    applicable = {}
    for dimension, value in (filters or {}).items():
        # Words of the expression, without string literals and function names. SQL keywords and type
        # names (cast(created_at as date), extract(year from date)) are not columns.
        words = [word.lower() for word in _FILTER_WORD.findall(_STRING.sub(" ", dimension))]
        columns_used = [word for word in words if word in known]
        if columns_used and all(word in known or word in SAFE_WORDS or word == "from" for word in words):
            applicable[dimension] = value
    return applicable


# ---------------------------------------------------------------------------
# Strict mode: used by a server running SQL on behalf of an untrusted page.
# Every identifier of every expression must be a known column or a safe keyword,
# which rules out sub-queries, table functions (read_csv, ...), attach, pragma, etc.
# ---------------------------------------------------------------------------

SAFE_WORDS = frozenset("""
  sum avg min max count median mode any_value first last distinct
  round floor ceil ceiling abs sign sqrt power pow ln log greatest least coalesce nullif ifnull
  cast try_cast as case when then else end and or not is null in between like ilike true false
  date_trunc date_part datepart extract strftime year month day week quarter hour minute dayofweek
  lower upper trim ltrim rtrim length concat substr substring replace left right
  date timestamp varchar text integer int bigint double float decimal numeric boolean interval
""".split())

_IDENTIFIER = pattern(r"[A-Za-z_]\w*")
# A word, in strict mode: letters of any alphabet (every character that is neither ASCII nor a space), since DuckDB
# takes them in a name. With ASCII letters only, a column whose whole name is in another alphabet was never looked at.
_WORD_OF_ANY_ALPHABET = re.compile(f"(?:[A-Za-z_]|[^\\x00-\\x7f{SPACE}])(?:\\w|[^\\x00-\\x7f{SPACE}])*", re.ASCII)
# What an expression never holds outside its string literals. Quotes, `;`, comments and `\` (statements, and
# text the checks below would not read as the engine does). `$`: in DuckDB $$...$$ is a string too, so
# $$'$$ || (select ...) || $$'$$ would hide a sub-query between what looks like two quotes. U+200B and U+2060:
# invisible characters DuckDB reads as a space and `\s` does not, so read_csv\u200b('x') would not look like a call.
_FORBIDDEN_CHARACTERS = pattern(r"""['"`;$\\\u200b\u2060]|--|/\*""")
# "(from sales)" is a whole sub-query in DuckDB (select * from sales): `from` never comes first after a parenthesis.
_OPENS_GROUP = pattern(r"\(\s*\Z")
_CALLED = pattern(r"\s*\(")


def _without_strings(expression: Any) -> str:
    """The first checks of an expression, the same in both modes. Returns its SQL without the string literals."""
    if not isinstance(expression, str) or is_blank(expression) or length(expression) > 500:
        fail("Invalid expression")
    # A trailing alias ("sum(ca) as ca") only ever becomes a quoted column name: the SQL part is what is checked.
    without_strings = _STRING.sub(" ", _sql(expression))
    if _FORBIDDEN_CHARACTERS.search(without_strings):
        fail(f"Forbidden characters in expression: {expression}")
    depth = 0
    for char in without_strings:
        depth += 1 if char == "(" else -1 if char == ")" else 0
        if depth < 0:
            break
    if depth != 0:
        fail(f"Forbidden unbalanced parentheses in expression: {expression}")
    return without_strings


def validate_expression(expression: str, columns: list[str] | tuple[str, ...] = ()) -> str:
    """One SQL expression over `columns`, and nothing else. Returns it, or raises `QueryError`."""
    without_strings = _without_strings(expression)
    known = {column.lower() for column in columns}
    for match in _WORD_OF_ANY_ALPHABET.finditer(without_strings):
        word = match[0].lower()
        # `from` is only accepted inside a call: extract(year from date), substring(x from 2)
        before = without_strings[:match.start()]
        in_call = before.count("(") > before.count(")")
        from_in_call = word == "from" and in_call and not _OPENS_GROUP.search(before)
        if (not from_in_call) if word == "from" else (word not in known and word not in SAFE_WORDS):
            fail(f'Unknown column or forbidden keyword "{match[0]}" in expression: {expression}')
    return expression


# Obvious checks, without a list of columns: what `validate_spec` does to a table-mode query.
# Each expression stays one expression over the columns of the table: no statement, no sub-query, no
# comment, no call to a function outside SAFE_WORDS. Any other word is taken as the name of a column, which
# the engine knows, or refuses.
FORBIDDEN_WORDS = frozenset("""
  select from where union intersect except join with values returning
  table pivot unpivot show describe summarize
  insert update delete merge drop create alter truncate rename replace
  attach detach copy export import pragma install load call set reset use
  execute exec prepare deallocate grant revoke vacuum checkpoint begin commit rollback
  current_user session_user user current_role current_catalog current_schema system_user
""".split())
# The second line: in DuckDB each starts a sub-query with no `select`, as (pivot other_table using max(secret)).
# All six are reserved words there: none can be the name of a column in an expression.
# `replace` is also a string function: allowed when it is called, as replace(name, 'a', 'b')
SAFE_CALLS = frozenset(["replace"])


def check_expression(expression: str) -> str:
    """One SQL expression, with no statement, sub-query, comment or unsafe function. Its words are not
    checked against a list of columns: use `validate_expression` for that."""
    without_strings = _without_strings(expression)
    for match in _IDENTIFIER.finditer(without_strings):
        word = match[0].lower()
        before = without_strings[:match.start()]
        in_call = before.count("(") > before.count(")")
        called = _CALLED.match(without_strings, match.end()) is not None
        if word == "from" and in_call and not _OPENS_GROUP.search(before):
            continue  # extract(year from date), substring(x from 2); a sub-query is refused by its `select`, or by `from` coming first
        if word in FORBIDDEN_WORDS and not (called and word in SAFE_CALLS):
            fail(f'Forbidden keyword "{match[0]}" in expression: {expression}')
        if called and word not in SAFE_WORDS:
            fail(f'Forbidden function "{match[0]}" in expression: {expression}')
    return expression


_TABLE_NAME = pattern(r"[A-Za-z_]\w*(?:\.[A-Za-z_]\w*){0,2}")


def _table_expressions(spec: dict) -> list:
    return [
        *_list(spec, "metrics"),
        *_list(spec, "dimensions"),
        *_list(spec, "attributes"),
        *_filters(spec),
        *(value for value in (spec.get("breakdown"), spec.get("sort_by"), spec.get("date_column")) if truthy(value)),
    ]


# The obvious checks of a whole table-mode spec: a plain table name (`sales`, `schema.sales`), one expression
# each. Which table and which columns exist, and who may read them, is for the engine to say.
def check_table_spec(spec: dict) -> dict:
    table = spec.get("table")
    if not isinstance(table, str) or not _TABLE_NAME.fullmatch(table):
        fail(f"Invalid table: {text(table, 'table' not in spec)[:50]}")
    if truthy(spec.get("where")):
        fail('Raw "where" clauses are not allowed')
    for expression in _table_expressions(spec):
        check_expression(expression)
    return spec


# Strict: the table and every word of every expression must be known (`tables: { name: [columns] }`). For a
# server whose engine runs these expressions as SQL without checking them itself.
def validate_table_spec(spec: dict, tables: dict[str, list[str]]) -> dict:
    table = spec.get("table")
    columns = tables.get(table) if isinstance(table, str) else None
    if columns is None:
        fail(f"Unknown table: {text(table, 'table' not in spec)}")
    if truthy(spec.get("where")):
        fail('Raw "where" clauses are not allowed in strict mode')
    for expression in _table_expressions(spec):
        validate_expression(expression, columns)
    return spec
