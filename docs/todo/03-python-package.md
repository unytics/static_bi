---
title: 3 · A Python package
search:
  exclude: true
robots: noindex, nofollow
---

# 3 · A Python package

Priority 3 of the [roadmap](index.md). Size: L. Needs nothing.

## Why

Two of the three setups need a server: it receives the queries of the components, checks them, applies the rights of the user, runs them and returns rows. For a JavaScript server the library gives `validateTableSpec`, `restrictFilters` and `compileSQL`. For Python, which is what most data teams write, there is an example to copy: `docs/examples/playground/core/semantic_engine.py` (validation and row-level filters for named measures, no SQL compiler) and `docs/examples/streamlit-basic/` (a component to copy, with its JavaScript file).

Streamlit and nao are one `pip install` away. And validation is where security mistakes are made: a copied file does not get fixes.

## Goal

```bash
pip install bi-components
```

```python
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

```python
import streamlit as st
from bi_components.streamlit import dashboard

dashboard(html, resolve_query=resolve, height=600, key="sales")
```

## Design

A new folder `python/` at the root, with `pyproject.toml` (name `bi-components`, import name `bi_components`, Python 3.10+, no required dependency) and `python/src/bi_components/`.

### `spec.py`: the query, checked

Port `sanitizeSpec`, `sanitizeFilters`, `sanitizeDateRange` and `restrictFilters` from `src/connectors/host-bridge.js`. The playground already has a Python version of part of it (`validate_spec` and `restrict_filters` in `docs/examples/playground/core/semantic_engine.py`): start from it, and make it cover the three modes (`semantic`, `table`, `named`) as the JavaScript does.

- `validate_spec(raw, *, max_limit=10000, comparisons=None, time_column="date", values_metric=None) -> dict`
- `restrict_filters(filters, row_level_filters) -> dict`, same rules: intersection with the allowed values, an error when nothing asked is allowed, an error when the allowed list is empty.
- Errors are `bi_components.QueryError(ValueError)`, with the same messages as the JavaScript.

### `sql.py`: SQL expressions, compiled

Port `src/connectors/sql_compiler.js` whole: `compile_sql(spec, *, tables=None, date_columns=None)`, `check_table_spec`, `validate_table_spec`, `validate_expression`, `check_expression`, `applicable_filters`. The JavaScript is 291 lines and has no dependency; the Python has none either. Keep the function order and the comments so the two files can be read side by side.

The output is DuckDB SQL, as in JavaScript. For another database, document the use of `sqlglot.transpile(sql, read="duckdb", write="bigquery")` in the guide; do not depend on it.

### The two compilers must not drift

Move the cases of `tests/sql_compiler.test.mjs` and `tests/query_spec.test.mjs` that are "this query gives this SQL" or "this query is refused" into JSON files in a new `tests/fixtures/` folder (the SQL below shows the shape; take the real text from the compiler):

```json
[
  { "name": "group by a dimension", "spec": { "mode": "table", "table": "sales", "metrics": ["sum(revenue)"], "dimensions": ["region"] }, "sql": "select region as \"region\", sum(revenue) as \"sum(revenue)\"\nfrom sales\ngroup by 1" },
  { "name": "a statement in a measure", "spec": { "...": "..." }, "error": "..." }
]
```

Both test suites read the same files: `tests/sql_compiler.test.mjs` in Node, `python/tests/test_fixtures.py` with `unittest`. Do the same for `sanitizeSpec` (`tests/host_bridge.test.mjs`) and `restrictFilters`. A case added on one side then fails on the other until it is ported.

### `batch.py`: the protocol of `<source-api>`

The protocol is at the top of `src/connectors/http-api.js`: `POST { ...body, "queries": { id: spec } }`, answered with `{ "answers": { id: { rows, meta } | { error } } }`.

- `answer_batch(body_or_queries, resolve, *, max_queries=100) -> dict`: calls `resolve(spec)` for each query, catches `QueryError` and `ValueError` into `{ "error": message }` for that query alone, lets any other exception become a generic `"Query failed"` (the detail goes to the log, never to the browser).
- Values are made plain for JSON (dates to ISO text, `Decimal` to number), as `_plain` does in `semantic_engine.py`.

### `streamlit.py`: the sandboxed dashboard

Package the component of `docs/examples/streamlit-basic/` (`app.py` and `dashboard_component.js`): read both first, they explain how the queries travel between the frame and Python.

- `dashboard(html, *, resolve_query, height=600, theme=None, state=None, key=None)`.
- The JavaScript files it needs (`dist/bi-components.js`, `dist/bi-components-host.js`) are copied into the package at build time, so the component works without a CDN. Add this copy to the build of the wheel, and fail the build when `dist/` is missing.
- `streamlit` is an optional dependency: `pip install "bi-components[streamlit]"`. Import it inside the function.

### What the examples become

- `docs/examples/streamlit-basic/app.py` uses the package and loses its copy of the component.
- `docs/examples/playground/core/semantic_engine.py` imports `validate_spec` and `restrict_filters` from the package. Its `Dockerfile` and the two `requirements.txt` install the package from the repository (`pip install ./python`).
- `docs/examples/playground/test_playground.py` must still pass.

## Files

| File | Change |
|---|---|
| `python/pyproject.toml`, `python/README.md` | New |
| `python/src/bi_components/{__init__,spec,sql,batch,streamlit}.py` | New |
| `python/tests/` | New: fixtures, batch, Streamlit import |
| `tests/fixtures/*.json` | New, shared by the two languages |
| `tests/sql_compiler.test.mjs`, `tests/host_bridge.test.mjs` | Read the fixtures |
| `.github/workflows/` | The test workflow runs `python -m unittest discover python/tests` |
| `docs/guides/python.md` | Rewritten around the package: install, FastAPI in ten lines, Streamlit in five, what each function checks |
| `docs/guides/backend.md`, `docs/guides/query-engine.md` | A Python tab next to each JavaScript sample |
| `docs/examples/streamlit-basic/`, `docs/examples/playground/` | Use the package |
| `CHANGELOG.md` | One entry under "Added" |

## Steps

1. The fixtures, with the JavaScript tests reading them. No behaviour changes: the suite stays green.
2. `spec.py` and its tests.
3. `sql.py` and its tests.
4. `batch.py`, then a FastAPI example of fifteen lines in `python/README.md` that the tests run with `httpx` when it is installed.
5. `streamlit.py`, then `docs/examples/streamlit-basic/` on it.
6. The playground on the package.
7. The documentation.

## For a maintainer, not the agent

- Reserve the name on PyPI and set up trusted publishing.
- Add the publication to the Release workflow. Leave a commented step and say so in the pull request.

## Out of scope

- A semantic layer. The package checks and compiles; which measures exist is the application's business. A guide page on MetricFlow or Cube can follow.
- Connectors to databases. `compile_sql` returns text; the application runs it.
- Django or Flask helpers. `answer_batch` takes a `dict` and returns one.

## Done when

- The example of "Goal" runs as written against DuckDB.
- Every fixture passes in both languages, and changing one expected SQL makes both suites fail.
- `docs/examples/streamlit-basic/app.py` has no JavaScript file next to it any more.
- `python -m unittest docs/examples/playground/test_playground.py` passes.

## Rules of the repository

Read `CONTRIBUTING.md` first. What matters most for this task:

- Vanilla ES modules in `src/`, no build step needed to run them, no new runtime dependency. `npm run build` (esbuild, `scripts/build.mjs`) only bundles `src/` into `dist/`.
- A component never builds SQL and never imports a connector. It turns its attributes into a query (`buildQuerySpec` in `src/query_spec.js`), asks `window.dashboard.query(spec)`, and draws `{ rows, meta }`. Keep it that way.
- The same dashboard must work in the three setups: a static page (DuckDB-WASM, `src/connectors/duckdb-wasm.js`), your backend (`<source-api>`, `src/connectors/http-api.js`) and the sandbox (`embedDashboard`, `src/connectors/host-bridge.js` and `iframe-bridge.js`).
- A field added to the query must be accepted by `sanitizeSpec` in `src/connectors/host-bridge.js`, which builds a clean copy and drops what it does not know. Anything that touches the sandboxed frame or the validation of its queries must say which threat it addresses.
- Existing dashboards keep working: new attributes only, no change of a default.
- Code that can be tested without a browser goes in a pure module (no DOM, no CDN import), as `src/query_spec.js` and `src/format.js` do. `src/components/echarts.js` imports ECharts from a CDN and cannot be imported in Node.
- A change in behaviour comes with a test and a line in `CHANGELOG.md` (a new section above `## 1.4.0`).
- Documentation is in English, in short plain sentences. Every tag and attribute is listed in `docs/components.md`.

Checks to run before you finish:

```bash
npm test
```

```bash
npm install && npm install --no-save playwright && npx playwright install chromium && npm run test:e2e
```

```bash
pip install mkdocs-material mkdocs-redirects && mkdocs build --strict
```

[Back to the list](index.md)
