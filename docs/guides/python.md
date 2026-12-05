# Python, FastAPI, Streamlit

BI Components run in the browser. A Python application answers their queries, and the Python package does the part every application repeats: it checks each query, applies the rights of the user, compiles SQL expressions, and shows sandboxed dashboards in Streamlit.

``` bash
pip install bi-components
```

It has no dependency, and needs Python 3.10 or later. Both server-side setups use it:

| Setup | In Python you write | Example |
|---|---|---|
| [2 · Your backend](backend.md) | One endpoint that answers batches of queries | [A dashboard on a FastAPI backend](../examples/fastapi-direct.md) |
| [3 · Sandbox](sandbox.md) | The same endpoint and a page that calls `embedDashboard`, or one call in a Streamlit app | The [playground](https://unytics.io/bi-components/examples/playground/), on FastAPI or Streamlit |

## FastAPI in ten lines

A page with `<source-api url="/api/queries">` sends the queries of its components in one request. `answer_batch` calls your function for each of them:

``` python
from bi_components import answer_batch, validate_spec, restrict_filters, compile_sql

@app.post("/api/queries")
def queries(body: dict, user = Depends(current_user)):
    def resolve(spec):
        spec = validate_spec(spec, max_limit=5000)
        spec["filters"] = restrict_filters(spec["filters"], {"region": user.regions})
        sql = compile_sql(spec, tables={"sales": ["date", "region", "revenue"]}, date_columns={"sales": "date"})
        return {"rows": run(sql), "meta": {}}
    return answer_batch(body, resolve)
```

`run` is yours: it sends the SQL to your database and returns a list of rows, each a `dict`. A complete server, with DuckDB, is in the [README of the package](https://github.com/unytics/bi-components/tree/main/python#fastapi).

This endpoint answers the components written with `table="sales"` (SQL expressions). For named measures (`measure="revenue"`), `resolve` looks the names up in your own dictionary instead of calling `compile_sql`: see [Answer the queries](query-engine.md).

## Streamlit in five lines { #streamlit }

``` bash
pip install "bi-components[streamlit]"
```

``` python
import streamlit as st
from bi_components.streamlit import dashboard

dashboard(html, resolve_query=resolve, height=600, key="sales")
```

`html` is a dashboard written by someone else: a user, a model. It runs in a sandboxed frame with no network, created by `embedDashboard`; all it can do is ask queries, which `resolve` answers, the same function as above. The JavaScript of the components is in the package and served by Streamlit: the browser downloads nothing from a CDN.

| Argument | |
|---|---|
| `html` | The dashboard. A `<style>` block in it styles the frame. |
| `resolve_query` | Your function: one query in, `{"rows": [...], "meta": {...}}` out. |
| `height` | In pixels (600). |
| `theme` | `"light"` or `"dark"`. |
| `state` | What the dashboard starts with: `{"filters": {...}, "date_range": [start, end], "options": {...}, "variables": {...}}`. When you change one of them later, it is pushed to the running dashboard, without a reload, and its components ask again. |
| `key` | As for any Streamlit element. Give one when a page shows several dashboards. |

!!! warning "Say what the answers depend on"
    Whatever changes the answers besides the query (who is looking, a widget of the page) goes in `state["variables"]`. The dashboard then asks again when it changes, and an answer computed before is never shown.

A switch inside the dashboard (`<ui-filter option="with_tax" type="toggle">`) is an option of the page, not a part of a query. `resolve_query` gets the options next to the query, under `"options"`; `validate_spec` drops that key, so read it first, and check it as any input.

How it works: a Streamlit component has a single value, overwritten by each call, so queries cannot be sent one by one. The component gathers them during a fixed 10 ms window and sends every query still waiting as one value. Python answers those it has not answered yet, and one rerun delivers them. Nothing is lost when Streamlit abandons a run to start a newer one.

## What each function checks

A page runs in the browser of a visitor: anyone can send your endpoint any query. A refused query raises `bi_components.QueryError`, a `ValueError`, with a message written for the author of the dashboard.

| Function | It checks | It leaves to you |
|---|---|---|
| `validate_spec(raw, max_limit=10000)` | The shape of the query: a known `mode`, lists of at most 50 names, filter values that are plain and short, dates as `YYYY-MM-DD`, a `limit` between 1 and `max_limit`, a sort on a column of the query. Unknown fields are dropped. In table mode: a plain table name, and expressions with no statement, sub-query, comment or unsafe function. | Which measures, dimensions, tables and named queries exist. |
| `restrict_filters(filters, {"region": [...]})` | Row-level security. The values asked are intersected with the allowed ones, so a click on an allowed value still narrows the result. Refused: only values outside the allowed ones, or a user allowed nothing (an empty list never means "no restriction"). | Who the user is, and what they may see. |
| `compile_sql(spec, tables=..., date_columns=...)` | With `tables`: the table is one of them, and every word of every expression is one of its columns or a safe function. Values are written as escaped literals. | Running the SQL. Without `tables` nothing is checked: only for queries your own code wrote. |
| `answer_batch(body, resolve, max_queries=100)` | The body is a batch, of at most `max_queries` queries. A `QueryError` or a `ValueError` raised by `resolve` becomes the error of that query alone. Any other exception is logged (logger `bi_components`) and answered with "Query failed": its detail never reaches the browser. Dates and `Decimal` values are made plain for JSON. | The HTTP layer: `answer_batch` takes a `dict` and returns one. Answer a `QueryError` it raises itself with a 400. |

Other arguments of `validate_spec`: `comparisons` (the values of `compare` you know), `time_column` (the name of the time column of a time series, `"date"`), `values_metric` (a metric to add when a filter asks for the values of a dimension), and `sanitize_params`, a function that gets the [`param-*` attributes](query-engine.md#your-own-parameters) and returns those to keep. Without it they are dropped.

The package also exports `check_table_spec`, `validate_table_spec`, `validate_expression`, `check_expression` and `applicable_filters`, the parts of the two functions above.

## Another database than DuckDB

`compile_sql` writes DuckDB SQL. For another database, translate the result with [sqlglot](https://github.com/tobymao/sqlglot), which the package does not depend on:

``` python
import sqlglot

sql = sqlglot.transpile(compile_sql(spec, tables=TABLES), read="duckdb", write="bigquery")[0]
```

## The same rules as the JavaScript

`validate_spec`, `restrict_filters` and `compile_sql` are ports of `sanitizeSpec`, `restrictFilters` and `compileSQL`, which a JavaScript Host or a Node server uses. The test cases are data, in [`tests/fixtures/`](https://github.com/unytics/bi-components/tree/main/tests/fixtures), read by both test suites: the same query gives the same SQL, or is refused with the same message.

One difference matters. A named query (`dashboard.query('category_mix')`) arrives with the filters and the period of the page. In JavaScript the Host replaces them with the selection it holds; a server holds none, so `validate_spec` checks and keeps the ones it received. They only narrow a result: the rights of the user are yours to add, as for any query.

## Four examples, one engine

All four run on the same DuckDB engine, [`semantic_engine.py`](https://github.com/unytics/bi-components/blob/main/docs/examples/playground/core/semantic_engine.py), which answers named measures: it calls `validate_spec` and `restrict_filters`, then looks the names up in its own dictionary.

| | What it is | Source |
|---|---|---|
| **[A dashboard on a FastAPI backend](../examples/fastapi-direct.md)** | Setup 2. No frame: the components of a Markdown page of this site call `POST api/queries` through `<source-api>`. | [`fastapi-direct.md`](https://github.com/unytics/bi-components/blob/main/docs/examples/fastapi-direct.md) |
| **The [playground](https://unytics.io/bi-components/examples/playground/), served by FastAPI** | Setup 3. A chat product: a static page and two endpoints, one for the configuration of the page, one for each batch of queries. The usual shape of a web application. | [`servers/fastapi`](https://github.com/unytics/bi-components/tree/main/docs/examples/playground/servers/fastapi) |
| **The [same playground](https://unytics.io/bi-components/examples/playground-streamlit/), served by Streamlit** | Setup 3. The same interface as one full-page Streamlit component of its own. | [`servers/streamlit`](https://github.com/unytics/bi-components/tree/main/docs/examples/playground/servers/streamlit) |
| **[A dashboard in a Streamlit app](https://unytics.io/bi-components/examples/streamlit-basic/)** | Setup 3. Native widgets (a select box for the viewer, a toggle, tabs) and one call to `dashboard`. Start here to add dashboards to an existing Streamlit app. | [`streamlit-basic`](https://github.com/unytics/bi-components/tree/main/docs/examples/streamlit-basic) |

The first two share one server: the endpoint that answers the frames of the playground also answers the page without a frame. The two playground servers are interchangeable: one interface, one core, and a test checking that they give the same answers.

Each example has a README with its commands: the [playground](https://github.com/unytics/bi-components/tree/main/docs/examples/playground) (FastAPI or Streamlit, Docker, deployment on Cloud Run) and [`streamlit-basic`](https://github.com/unytics/bi-components/tree/main/docs/examples/streamlit-basic).
