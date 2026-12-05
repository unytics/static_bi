# BI Components in a Streamlit app: the basic example

A sandboxed dashboard among native Streamlit widgets: a select box chooses the viewer, a toggle switches the theme, tabs show the dashboard and its HTML. Every query of the dashboard is answered by a DuckDB engine in the Streamlit server, with the rights of the viewer.

**Live:** <https://unytics.io/bi-components/examples/streamlit-basic/>

From the root of the repository:

```bash
npm ci && npm run build
```

```bash
pip install -r docs/examples/playground/servers/streamlit/requirements.txt
```

```bash
streamlit run docs/examples/streamlit-basic/app.py
```

`app.py` is the whole example: native widgets, then one call.

```python
from bi_components.streamlit import dashboard

dashboard(html, resolve_query=resolve_query, height=720, theme="light", state={"variables": {"profile": profile}}, key="sales")
```

`dashboard` comes from the Python package of BI Components. In an application of your own: `pip install "bi-components[streamlit]"`. Here the requirements install it from this repository (`./python`), which is why `npm run build` comes first: the package carries the built `bi-components.js` and `bi-components-host.js`, and Streamlit serves them. The browser of the visitor downloads nothing from a CDN.

`resolve_query` gets each query of the dashboard and returns its rows. The engine it calls comes from the playground's [`core/`](../playground/core) folder; the playground's README explains what is checked on the server. The [playground](../playground) itself is a different kind of application, a chat product with two interchangeable servers (FastAPI or Streamlit).

What the answers depend on besides the queries (the viewer) is given in `state["variables"]`: when one changes, the dashboard asks again. See the [Python guide](https://unytics.io/bi-components/guides/python/).
