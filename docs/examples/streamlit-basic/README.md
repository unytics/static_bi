# BI Components in a Streamlit app: the basic example

A sandboxed dashboard among native Streamlit widgets: a select box chooses the viewer, a toggle switches the theme, tabs show the dashboard and its HTML. Every query of the dashboard is answered by a DuckDB engine in the Streamlit server, with the rights of the viewer.

**Live:** <https://unytics.io/bi-components/examples/streamlit-basic/>

From the root of the repository:

```bash
pip install -r docs/examples/playground/servers/streamlit/requirements.txt
```

```bash
streamlit run docs/examples/streamlit-basic/app.py
```

| File | Role |
|---|---|
| `app.py` | The page: native widgets, the component, the loop that answers each batch of queries |
| `dashboard_component.js` | The component: shows the dashboard with `embedDashboard`, in a sandboxed iframe |

The component imports `embedDashboard` from `bi-components-host.js`; each frame it creates downloads the `bi-components.js` next to it (the components and ECharts), and nothing else. Both come from the published site; `BI_COMPONENTS_URL` gives another `bi-components.js`, for instance your own build served locally (see the [playground's README](../playground/README.md#what-the-frame-loads)).

The bundler and the engine come from the playground's [`core/`](../playground/core) folder; the playground's README explains how queries travel and what is checked on the server. The [playground](../playground) itself is a different kind of application, a chat product with two interchangeable servers (FastAPI or Streamlit).
