# Playground

What a "chat with your data" product looks like once a model writes the dashboards: conversations on the left, the dashboard they produced on the right, with the HTML and the system prompt behind it.

**Live:** <https://unytics.io/bi-components/examples/playground/>

No language model runs here: the conversations are recorded (`conversations.py`). Everything after the model is real. Each dashboard is the HTML a model would write; it runs in a sandboxed iframe inside a Streamlit page, and every query is answered by a DuckDB semantic engine in the Streamlit server, with the rights of the person looking at it.

"New chat" and the chat input open a dialog saying so, with a contact button (`CONTACT_URL` and `CONTACT_LABEL` environment variables; the issues of the repository when unset).

No npm, no build step, no copy of `src/`.

## Quickstart

From the root of the repository:

```bash
pip install -r docs/examples/playground/requirements.txt
```

```bash
streamlit run docs/examples/playground/app.py
```

The first start downloads ECharts, ssf and two open-source fonts from jsDelivr into `docs/examples/playground/.vendor_cache/` (git-ignored); later starts need no network. The data is `docs/examples/data/orders.csv`.

What to try:

- **The recorded conversations**: each assistant answer has a card that opens the dashboard as it was at that point.
- **The views of the panel**: the dashboard (Preview), the HTML written by the model (Code), and the system prompt it was given (Prompt).
- **"When the model invents a measure"**: the unknown name is refused and shown in the component, then corrected at the next turn.
- **"Stress test"**: a dashboard that tries to leave its sandbox and to read what it should not.
- **The account menu** (bottom of the sidebar): three viewer profiles for row-level security (one with no country granted, refused everywhere), light / dark, and the last batch of queries received in one rerun.
- **A phone**: the conversation, the sidebar and the dashboard take the screen in turn.

## Connecting a model

The loop to add is small: send the conversation and `system_prompt.md` (with the dictionary filled in, see `system_prompt()` in `app.py`) to a model, take the HTML block of its answer, and add it to the conversation as a new dashboard (the component puts it in the sandboxed frame). When a component reports an error, send that text back as the next message. Nothing else changes: the sandbox, the validation and the engine do not depend on who wrote the HTML.

## Files

| File | Role |
|---|---|
| `app.py` | The server: `st.components.v2.component` mount, viewer profiles, batch execution loop |
| `playground_ui.js`, `playground_ui.css` | The interface, as one component: sidebar, thread, composer, panel, dialog, and the `HostBridge` that drives the sandboxed frame |
| `conversations.py` | The recorded conversations and the HTML of each dashboard |
| `system_prompt.md` | What a model is given: the components and the data dictionary |
| `bundler.py` | Reads `src/` from disk and inlines it (modules + import map for the iframe, `HostBridge` for the page) into the component's JavaScript |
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

- A v2 component runs in the Streamlit page with the privileges of the page. The dashboard HTML is never inserted there: it only lives in `<iframe sandbox="allow-scripts">`, behind `HostBridge` (see the security model in [`docs/architecture.md`](../../architecture.md)).
- The page itself runs in the viewer's browser, so the server trusts nothing it receives: `semantic_engine.py` rebuilds every spec from white lists, rejects unknown fields, and applies `restrict_filters`, where an empty list of allowed values means "access denied", never "no restriction".
- SQL names come from white lists; every value is a query parameter.
- Answers are cached per session for the current batch only, and dropped when the profile changes.

## Deployment: Cloud Run behind Cloudflare

The public demo runs on Cloud Run and is served at `https://unytics.io/bi-components/examples/playground/`, next to the static documentation site.

**Image.** Built from the root of the repository; the bundling (and the download of ECharts) happens at build time, and the tests run during the build:

```bash
docker build -f docs/examples/playground/Dockerfile -t bi-components-playground .
```

```bash
docker run --rm -p 8080:8080 -e BASE_URL_PATH= bi-components-playground
```

The second command serves the app at <http://localhost:8080>. Environment variables adapt it to where it is published: `BASE_URL_PATH` (the path Streamlit is served under), `ALLOWED_ORIGIN` (the only site allowed to open its WebSocket), `CONTACT_URL` and `CONTACT_LABEL` (the contact button).

**Deployment.** [`.github/workflows/deploy-playground.yml`](../../../.github/workflows/deploy-playground.yml) builds and deploys on every push to `main` that touches `src/` or this folder. The one-time Google Cloud setup (a script to paste in Cloud Shell) and the repository secrets it needs are described in [`.github/workflows/README.md`](../../../.github/workflows/README.md). The service scales to zero and is limited to one instance, because Streamlit keeps each session in memory.

**Routing.** The workflow then deploys a Cloudflare Worker ([`.github/workflows/cloudflare/`](../../../.github/workflows/cloudflare)) on `unytics.io/bi-components/examples*`: the playground path is forwarded to Cloud Run with the path kept as is (Streamlit expects it, see `BASE_URL_PATH`) and WebSockets passing through, plus the addresses that moved (`/static_bi*`, `/bi-components/docs*`), redirected to the current ones.

## Tests

```bash
python3 -m unittest docs/examples/playground/test_integration.py
```
