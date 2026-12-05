# bi-components for Python

[BI Components](https://unytics.io/bi-components/) are HTML tags for dashboards: `<bar-chart>`, `<score-card>`, `<data-table>`... Each tag asks a query. This package is what a Python server needs to answer them: it checks the queries, applies the rights of the user, compiles them to SQL, and shows sandboxed dashboards in Streamlit.

```bash
pip install bi-components
```

It has no dependency. Python 3.10 or later. Full guide: <https://unytics.io/bi-components/guides/python/>.

## FastAPI

A page with `<source-api url="/api/queries">` sends the queries of its components in one request. This server answers them from DuckDB:

```python
import duckdb
from fastapi import FastAPI, HTTPException
from bi_components import QueryError, answer_batch, compile_sql, restrict_filters, validate_spec

app = FastAPI()
db = duckdb.connect()
db.execute("create table sales as select * from (values (date '2026-01-05', 'Bretagne', 120.0), (date '2026-01-06', 'Normandie', 80.0), (date '2026-02-01', 'Corse', 50.0)) t(date, region, revenue)")
TABLES = {"sales": ["date", "region", "revenue"]}  # what a page may read
REGIONS = ["Bretagne", "Normandie"]  # in your application: the rights of the signed-in user

def resolve(spec):
    spec = validate_spec(spec, max_limit=5000)
    spec["filters"] = restrict_filters(spec["filters"], {"region": REGIONS})
    cursor = db.cursor().execute(compile_sql(spec, tables=TABLES, date_columns={"sales": "date"}))
    names = [column[0] for column in cursor.description]
    return {"rows": [dict(zip(names, row)) for row in cursor.fetchall()], "meta": {}}

@app.post("/api/queries")
def queries(body: dict):
    try:
        return answer_batch(body, resolve)
    except QueryError as error:  # the body is not a batch of queries
        raise HTTPException(400, str(error))
```

## Streamlit

```bash
pip install "bi-components[streamlit]"
```

```python
import streamlit as st
from bi_components.streamlit import dashboard

dashboard(html, resolve_query=resolve, height=600, key="sales")
```

`html` is a dashboard written by someone else, a user or a model. It runs in a sandboxed frame, with no network: all it can do is ask queries, which `resolve` answers. The JavaScript of the components is in the package: no CDN.

## What each function does

| Function | What it does |
|---|---|
| `validate_spec(raw, max_limit=10000, ...)` | Rebuilds a clean query from what a page sent. Unknown fields are dropped; a wrong type, a size over the limits, or SQL where a name is expected is refused. |
| `restrict_filters(filters, {"region": [...]})` | Row-level security. Keeps the values asked that the user may see. Refuses when none is allowed, or when the user is allowed nothing. |
| `compile_sql(spec, tables=..., date_columns=...)` | The DuckDB SQL of a table-mode query. With `tables`, the table and every word of every expression must be known. |
| `answer_batch(body, resolve)` | Answers a request of `<source-api>`: calls `resolve` for each query, and turns what it raises into the error of that query alone. |
| `bi_components.streamlit.dashboard(html, resolve_query=...)` | Shows a sandboxed dashboard in a Streamlit app. |

A refused query raises `bi_components.QueryError`, a `ValueError`. Its message is written for the author of the dashboard: `answer_batch` shows it where the chart would be. Any other exception is logged and answered with "Query failed".

`compile_sql` writes DuckDB SQL. For another database, translate it with [sqlglot](https://github.com/tobymao/sqlglot), which this package does not depend on: `sqlglot.transpile(sql, read="duckdb", write="bigquery")[0]`.

## The same rules as the JavaScript

`validate_spec`, `restrict_filters` and `compile_sql` are ports of `sanitizeSpec`, `restrictFilters` and `compileSQL`, in [`src/connectors/`](https://github.com/unytics/bi-components/tree/main/src/connectors) of the repository. The test cases are data, in [`tests/fixtures/`](https://github.com/unytics/bi-components/tree/main/tests/fixtures): both languages read the same files, so the same query gives the same SQL, or is refused with the same message.

Three things differ, on purpose:

- A named query (`{"mode": "named", "name": "top"}`) keeps the filters and the period sent with it, once checked. In JavaScript they come from the Host, which holds the selection of the viewer; a server holds none. Give `state=` to get the JavaScript behaviour.
- A table-mode query written by hand with a wrong type (`"metrics": "sum(x)"` instead of a list) is refused with a `QueryError`. The JavaScript stops on a `TypeError`, or reads the text letter by letter.
- `restrict_filters` also takes a tuple or a set of allowed values.

## Develop

From the root of the repository. The package carries `dist/bi-components.js` and `dist/bi-components-host.js`: build them first, the installation fails without them.

```bash
npm ci && npm run build
```

```bash
pip install "./python[streamlit]"
```

```bash
python3 -m unittest discover python/tests
```

The tests of the checks and of the compiler need nothing installed. Those of the FastAPI example are skipped without `fastapi`, `httpx` and `duckdb`.
