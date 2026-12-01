# BI Components in Streamlit

A reference integration: a dashboard written as HTML (BI Components, optional custom scripts) runs in a sandboxed iframe inside a Streamlit page, and every query is answered by a DuckDB semantic engine in the Streamlit server.

No npm, no build step, no copy of `src/`.

## Quickstart

From the root of the repository:

```bash
pip install -r docs/examples/streamlit/requirements.txt
```

```bash
streamlit run docs/examples/streamlit/app.py
```

The first start downloads ECharts and ssf from jsDelivr into `docs/examples/streamlit/.vendor_cache/` (git-ignored); later starts need no network. The data is `docs/examples/data/orders.csv`.

In the sidebar: two dashboards (components only, and components mixed with a hand-written ECharts chart), a light / dark switch, three user profiles for row-level security (one of them with no country granted, which is refused everywhere), and the last batch of queries received in one rerun.

## Files

| File | Role |
|---|---|
| `app.py` | Streamlit page: sidebar, `st.components.v2.component` mount, batch execution loop |
| `bundler.py` | Reads `src/` from disk and inlines it (modules + import map for the iframe, `HostBridge` for the page); holds the component's JavaScript |
| `semantic_engine.py` | DuckDB engine, server-side validation of every spec, fail-closed row-level security |
| `test_integration.py` | `unittest` suite (no browser, no network) |

## How queries travel

```
Sandboxed iframe                Streamlit page (component JS)               Python
components, custom scripts  ->  HostBridge validates each query
                                gathers them for 10 ms                 ->   pending_queries = every query still waiting
                                                                             validate again, row-level security, DuckDB
                                resolves each waiting query            <-   settled_queries (one rerun)
```

- **Fixed 10 ms window.** The window opens with the first query and is never restarted, so charts (sent at once) and score cards (batched by the iframe within 4 ms) leave together.
- **Every unsettled query in each batch.** Streamlit may abandon a run when a newer value arrives. Since a batch always holds all the queries still waiting, the newer run answers them too.
- **Idempotent settlement.** Python keeps the answers of the current batch in `st.session_state`, executes only the queries it has not answered, reruns once to deliver them, and stops.
- **No flicker.** The iframe document is replaced only when the dashboard changes. Theme and profile changes are pushed with `bridge.setState`.

## Security

- A v2 component runs in the Streamlit page with the privileges of the page. The dashboard HTML is never inserted there: it only lives in `<iframe sandbox="allow-scripts">`, behind `HostBridge` (see the security model in [`docs/architecture.md`](../../docs/architecture.md)).
- The page itself runs in the viewer's browser, so the server trusts nothing it receives: `semantic_engine.py` rebuilds every spec from white lists, rejects unknown fields, and applies `restrict_filters`, where an empty list of allowed values means "access denied", never "no restriction".
- SQL names come from white lists; every value is a query parameter.
- Answers are cached per session for the current batch only, and dropped when the profile changes.

## Deployment: Cloud Run behind Cloudflare

The public demo runs on Cloud Run and is served at `https://unytics.io/bi-components/docs/examples/streamlit/`, next to the static documentation site.

**Image.** Built from the root of the repository; the bundling (and the download of ECharts) happens at build time, and the tests run during the build:

```bash
docker build -f docs/examples/streamlit/Dockerfile -t bi-components-streamlit .
```

```bash
docker run --rm -p 8080:8080 -e BASE_URL_PATH= bi-components-streamlit
```

The second command serves the app at <http://localhost:8080>. Two environment variables adapt it to where it is published: `BASE_URL_PATH` (the path Streamlit is served under) and `ALLOWED_ORIGIN` (the only site allowed to open its WebSocket).

**Deployment.** [`.github/workflows/deploy-streamlit.yml`](../../../.github/workflows/deploy-streamlit.yml) builds and deploys on every push to `main` that touches `src/` or this folder. The one-time Google Cloud setup (a script to paste in Cloud Shell) and the four repository variables it needs are described in [`.github/workflows/README.md`](../../../.github/workflows/README.md). The service scales to zero and is limited to one instance, because Streamlit keeps each session in memory.

**Routing.** The workflow then deploys a Cloudflare Worker ([`.github/workflows/cloudflare/`](../../../.github/workflows/cloudflare)) on the routes `unytics.io/bi-components/docs/examples/streamlit*`, forwarded to Cloud Run with the path kept as is (Streamlit expects it, see `BASE_URL_PATH`) and WebSockets passing through, and `unytics.io/static_bi*`, redirected to the new name of the project.

## Tests

```bash
python3 -m unittest docs/examples/streamlit/test_integration.py
```
