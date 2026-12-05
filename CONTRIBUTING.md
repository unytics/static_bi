# Contributing

Contributions are welcome: bug reports, examples, connectors, documentation.

## Run the project

There is no build step. Serve the repository and open an example:

```bash
python3 -m http.server 8000
```

Then <http://localhost:8000/docs/examples/sales-dashboard/>.

## Run the tests

```bash
npm test
```

```bash
npm install && npm install --no-save playwright && npx playwright install chromium && npm run test:e2e
```

```bash
npm ci && npm run build && pip install -r docs/examples/playground/servers/fastapi/requirements.txt -r docs/examples/playground/servers/streamlit/requirements.txt httpx && python3 -m unittest discover python/tests && python3 -m unittest docs/examples/playground/test_playground.py
```

```bash
pip install mkdocs-material mkdocs-redirects && mkdocs build --strict
```

The same checks run on every pull request, with the browser tests in Chromium, Firefox and WebKit (`BROWSER=firefox npm run test:e2e`).

## Where things are

| Folder | Content |
|---|---|
| `src/` | The library: `dashboard.js` (the `window.dashboard` contract), `connectors/`, `components/` |
| `python/` | The Python package (`pip install bi-components`): the checks and the SQL compiler of `src/connectors/`, ported, and the Streamlit component |
| `docs/` | The documentation site (mkdocs): `index.md`, `components.md`, `guides/` (one page per setup, then topics and reference) and `examples/` |
| `docs/examples/playground/` | The playground: one interface, two interchangeable servers (FastAPI, Streamlit), DuckDB |
| `tests/` | Unit tests (`*.test.mjs`), the cases shared with the Python package (`fixtures/`) and browser tests (`e2e/`) |

## Guidelines

- Vanilla ES modules, no build step, no new runtime dependency without discussion.
- A change in behaviour comes with a test, and a line in `CHANGELOG.md`.
- `python/src/bi_components/spec.py` and `sql.py` are ports of `sanitizeSpec`, `restrictFilters` and `src/connectors/sql_compiler.js`. A change to one goes to the other, with a case in `tests/fixtures/`, which both test suites read.
- Anything that touches the sandboxed frame or the validation of its queries: explain the threat it addresses. See [SECURITY.md](SECURITY.md) for reporting a vulnerability.
- Existing dashboards should keep working. Until 2.0.0 a minor version may break the API, with what to change in `CHANGELOG.md`; from 2.0.0, no breaking change outside a major version.

## Releases

Maintainers release by adding a section to `CHANGELOG.md`, then running the **Release** workflow from the Actions tab with the version number; it creates the tag and the GitHub release.
