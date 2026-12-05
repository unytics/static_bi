# Playground

What a "chat with your data" product looks like once a model writes the dashboards: conversations on the left, the dashboard they produced on the right, with the HTML and the system prompt behind it.

**Live:** <https://unytics.io/bi-components/examples/playground/>

No language model runs here: the conversations are recorded (`core/conversations.py`). Everything after the model is real. Each dashboard is the HTML a model would write; it runs in a sandboxed iframe, and every query is answered by a DuckDB semantic engine on the server, with the rights of the person looking at it.

## Two interchangeable servers: run one

The interface and the logic are shared. Only the server differs, and **you only need one**:

| Server | Choose it when | Run it (from the root of the repository) |
|---|---|---|
| **[FastAPI](servers/fastapi)** | Your application is a web page with an HTTP backend. This is the one behind the live address. | `npm ci && npm run build`, `pip install -r docs/examples/playground/servers/fastapi/requirements.txt` then `uvicorn main:app --app-dir docs/examples/playground/servers/fastapi --port 8000` |
| **[Streamlit](servers/streamlit)** | Your team already builds with Streamlit. [Live](https://unytics.io/bi-components/examples/playground-streamlit/) | `npm ci && npm run build`, `pip install -r docs/examples/playground/servers/streamlit/requirements.txt` then `streamlit run docs/examples/playground/servers/streamlit/app.py` |

Both serve the same page and give the same answers (a test checks it). The page says which one served it, under the reply box.

The FastAPI server also answers [`fastapi-direct.md`](../fastapi-direct.md), a Markdown page of the documentation site that calls its `POST api/queries` without a frame: the same endpoint, nothing more to deploy.

The first start downloads two open-source fonts from jsDelivr into `.vendor_cache/` (git-ignored); later starts need no network. The data is `docs/examples/data/orders.csv`. The page imports the published build of BI Components. `npm run build` is for the Python package (`python/`), which the requirements install from this repository and which carries the built files; an application of your own writes `bi-components` in its requirements and needs no npm.

The visitor's browser needs internet access: each dashboard loads BI Components from this site, daisyUI and the Tailwind runtime from jsDelivr (see [What the frame loads](#what-the-frame-loads)).

## Layout

```
playground/
├── frontend/            the interface, identical for both servers
│   ├── playground_ui.js     sidebar, thread, composer, panel, dialog, and the sandboxed frame (embedDashboard)
│   └── playground_ui.css
├── core/                what any server needs; no web framework in it
│   ├── playground.py        viewer profiles, what the interface shows, how a batch of queries is answered
│   ├── semantic_engine.py   DuckDB engine; every query validated and row-level security applied with the Python package
│   ├── bundler.py           the code of the interface, with where it imports BI Components from
│   ├── conversations.py     the recorded conversations and the HTML of each dashboard
│   ├── system_prompt.md     what a model is given: the components, the CSS framework and the data dictionary
│   └── dashboard.css        what the Host adds to every dashboard: its colors, the spacing of the page
├── servers/
│   ├── fastapi/main.py      option A: a static page and two endpoints
│   └── streamlit/app.py     option B: one full-page component
├── test_playground.py   unittest suite (no browser, no network)
└── Dockerfile, start.sh one image; SERVER chooses what runs
```

Neither server imports the other. Each one imports `core/` and serves `frontend/`.

## What to try

- **The recorded conversations**: each assistant answer has a card that opens the dashboard as it was at that point.
- **The views of the panel**: the dashboard (Preview), the HTML written by the model (Code), and the system prompt it was given (Prompt). "Expand" shows the dashboard alone.
- **"A report with tabs and a ranking"**: a band of figures, tabs, badges and a ranking with progress bars, written with daisyUI and Tailwind classes only.
- **"When the model invents a measure"**: the unknown name is refused and shown in the component, then corrected at the next turn.
- **"Stress test"**: a dashboard that tries to leave its sandbox and to read what it should not.
- **The account menu** (bottom of the sidebar): three viewer profiles for row-level security (one with no country granted, refused everywhere), light / dark, and the figures of the last batch of queries.
- **A phone**: the conversation, the sidebar and the dashboard take the screen in turn.

"New chat" and the reply box open a dialog saying that no model is connected, with a contact button (`CONTACT_URL` and `CONTACT_LABEL` environment variables; the issues of the repository when unset).

## How queries travel

```
Sandboxed iframe                 The page (frontend/playground_ui.js)            The server
components, custom scripts  ->   embedDashboard validates each query
                                 gathers them for 10 ms                     ->   validate again, row-level security, DuckDB
                                 resolves each waiting query                <-   one answer per query
```

The interface hands batches to a `send` function and receives answers through `settle`. The two servers plug these differently:

- **FastAPI**: `POST api/queries` with the batch, answers in the response. Nothing is kept between two requests.
- **Streamlit**: a component has a single value, not a message queue. The batch (every query still waiting) leaves as that value; the script answers the queries it has not answered yet, and one rerun delivers them. Because each batch holds all waiting queries, nothing is lost when Streamlit abandons a run to start a newer one.

In both cases the 10 ms window opens with the first query and is never restarted, so charts (sent at once) and score cards (batched by the iframe within 4 ms) leave together. The frame's document is replaced only when the dashboard changes; theme and viewer are pushed with `dashboard.setState`.

## What the frame loads

A dashboard is HTML with class names and no CSS. The frame gets what gives them a meaning from the Host (`DASHBOARD_RESOURCES` in `core/playground.py`):

| File | Role | How it reaches the frame |
|---|---|---|
| `bi-components-host.js` | `embedDashboard`, in the page | imported by the page from `https://unytics.io/bi-components/dist/` (the build of the main branch) |
| `bi-components.js` | what the frame runs: the components and ECharts | downloaded by each frame from the same folder (one download: the browser caches it) |
| daisyUI 5 | the look: cards, tabs, badges, the light and dark themes | downloaded by the frame from jsDelivr |
| Tailwind 4 browser runtime | layout classes, generated in the frame from the classes a dashboard uses | downloaded by the frame from jsDelivr |
| `core/dashboard.css` | the colors of the playground, the spacing of the page | copied into each frame |

The policy of the frame names these three files, with their exact address; the frame can request nothing else.

`BI_COMPONENTS_URL` gives another address for `bi-components.js`, for instance a released version: `https://cdn.jsdelivr.net/npm/bi-components@1.4.0/dist/bi-components.js`. The page imports `bi-components-host.js` from the same folder.

Because both files come from the published site, a change you make to `src/` here is not seen. Run `npm ci && npm run build` at the root of the repository, serve it (`python3 -m http.server 8000`), then start the server with `BI_COMPONENTS_URL=http://localhost:8000/dist/bi-components.js`.

The [smaller Streamlit example](../streamlit-basic) gives its dashboards no other file: its frames download `bi-components.js` and nothing else. Reference: [Give dashboards a look](../../guides/sandbox.md#6-give-dashboards-a-look).

## Security

- The frame can only download the files listed above. A dashboard that asks for another address, even on the same CDN, is refused by the browser.
- The interface runs in the page with the privileges of the page. The dashboard HTML is never inserted there: it only lives in `<iframe sandbox="allow-scripts">`, behind `embedDashboard` (see the [security model](../../guides/security.md)). In the Code view it is shown as escaped text.
- The page runs in the visitor's browser, so the server trusts nothing it receives: `semantic_engine.py` rebuilds every query from white lists, rejects unknown fields, and applies `restrict_filters`, where an empty list of allowed values means "access denied", never "no restriction".
- SQL names come from white lists; every value is a query parameter.
- The viewer travels with each batch. Here it is a choice in the account menu; a real application reads it from the signed-in session. An unknown viewer sees nothing.

## Connecting a model

The loop to add is small: send the conversation and `core/system_prompt.md` (with the dictionary filled in, see `system_prompt()` in `core/playground.py`) to a model, take the HTML block of its answer, and add it to the conversation as a new dashboard. When a component reports an error, send that text back as the next message. Nothing else changes: the sandbox, the validation and the engine do not depend on who wrote the HTML.

## Deployment: Cloud Run behind Cloudflare

One image serves three Cloud Run services; the `SERVER` environment variable chooses what runs (`fastapi`, `streamlit`, or `streamlit-basic` for the [smaller Streamlit example](../streamlit-basic)).

```bash
docker build -f docs/examples/playground/Dockerfile -t bi-components-playground .
```

```bash
docker run --rm -p 8080:8080 -e BASE_URL_PATH= bi-components-playground
```

The second command serves the FastAPI playground at <http://localhost:8080>; add `-e SERVER=streamlit` for the Streamlit one. `BASE_URL_PATH` is the path the application is published under. The interface code is prepared (and the fonts downloaded) at build time, and the tests run during the build. The image holds no copy of BI Components: the pages import it from the published site.

[`.github/workflows/deploy-playground.yml`](../../../.github/workflows/deploy-playground.yml) builds and deploys on every push to `main` that touches these folders, then deploys a Cloudflare Worker ([`.github/workflows/cloudflare/`](../../../.github/workflows/cloudflare)) that forwards each address of `unytics.io` to its service. The one-time Google Cloud setup is described in [`.github/workflows/README.md`](../../../.github/workflows/README.md).

## Tests

```bash
python3 -m unittest docs/examples/playground/test_playground.py
```
