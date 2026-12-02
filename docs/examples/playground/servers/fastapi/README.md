# Playground server: FastAPI

One of two interchangeable servers for the [playground](../../README.md). You only need one.

From the root of the repository:

```bash
pip install -r docs/examples/playground/servers/fastapi/requirements.txt
```

```bash
uvicorn main:app --app-dir docs/examples/playground/servers/fastapi --port 8000
```

Then open <http://localhost:8000/>.

The page is static. It calls `GET api/config` once, then `POST api/queries` for each batch of queries of the dashboard. `main.py` is the whole server.
