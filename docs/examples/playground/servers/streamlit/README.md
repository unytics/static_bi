# Playground server: Streamlit

One of two interchangeable servers for the [playground](../../README.md). You only need one.

From the root of the repository:

```bash
pip install -r docs/examples/playground/servers/streamlit/requirements.txt
```

```bash
streamlit run docs/examples/playground/servers/streamlit/app.py
```

The interface is one full-page component (`st.components.v2`). Queries leave the page as the component's value and their answers come back at the next rerun; `app.py` is the whole server.

To add a dashboard to an ordinary Streamlit app, with native widgets around it, see [`streamlit-basic`](../../../streamlit-basic).
