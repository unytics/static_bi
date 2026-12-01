# Integrations

BI Components is native JavaScript (ES modules, no build step), so it can be embedded anywhere:

- in any frontend framework such as React, Vue, Svelte, etc.
- in any [static website generator](https://jamstack.org/generators/) such as this site (mkdocs-material), Docusaurus, Hugo, Gatsby, Jekyll, etc.
- in any website, as a static page (see the [standalone examples](examples/README.md));
- in a server application that owns the data, through the sandboxed iframe and its Host (see [Architecture](architecture.md)).

## Streamlit

[`docs/examples/streamlit/`](https://github.com/unytics/bi-components/tree/main/docs/examples/streamlit) is a reference integration for Python applications: a dashboard written as HTML (BI Components, optional custom scripts) runs in a sandboxed iframe inside a Streamlit page, and every query is answered by a DuckDB semantic engine in the Streamlit server.

```bash
pip install -r docs/examples/streamlit/requirements.txt
```

```bash
streamlit run docs/examples/streamlit/app.py
```

A live version runs on Cloud Run: [open the demo](https://unytics.io/bi-components/docs/examples/streamlit/). The folder contains the Dockerfile and its README explains the deployment.

How it is put together:

- **Custom Components v2** (`st.components.v2.component`): the component code runs in the Streamlit page and mounts `<iframe sandbox="allow-scripts">`, driven by `HostBridge` and `buildSrcdoc`. A v2 component has no isolation of its own, so the dashboard HTML never goes into the page itself.
- **No build step, no copy of `src/`**: a small Python bundler reads the ES modules from `src/` and inlines them, with ECharts cached on first run.
- **One rerun per batch of queries**: Streamlit's component state is a single value, not a message queue. `resolveQuery` therefore gathers the queries during a fixed 10 ms window (the iframe batches its score cards within 4 ms) and sends **every query still waiting** as one `pending_queries` value. Python answers the ones it has not answered yet and reruns once to deliver them. Because each batch holds all unsettled queries, nothing is lost when Streamlit abandons a run to start a newer one.
- **No flicker**: the iframe document is only replaced when the dashboard changes. Theme and user profile are pushed to the running dashboard with `bridge.setState`.
- **Checked again on the server**: the Streamlit page runs in the viewer's browser, so Python validates every spec again (white lists, no extra field), applies row-level security that fails closed, and only uses query parameters for values.
