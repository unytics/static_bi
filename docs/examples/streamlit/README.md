# BI Components in a Streamlit app

A sandboxed dashboard among native Streamlit widgets: a select box chooses the viewer, a toggle switches the theme, tabs show the dashboard and its HTML. Every query of the dashboard is answered by a DuckDB engine in the Streamlit server, with the rights of the viewer.

**Live:** <https://unytics.io/bi-components/examples/streamlit/>

From the root of the repository:

```bash
pip install -r docs/examples/playground/requirements.txt
```

```bash
streamlit run docs/examples/streamlit/app.py
```

| File | Role |
|---|---|
| `app.py` | The page: native widgets, the component, the loop that answers each batch of queries |
| `dashboard_component.js` | The component: mounts `<iframe sandbox="allow-scripts">` and drives it with `HostBridge` |

The bundler (`bundler.py`) and the engine (`semantic_engine.py`) are shared with the [playground](../playground), whose README explains how queries travel and what is checked on the server. The playground itself is a different kind of application: Streamlit is its server, and one full-page component draws its whole interface.
