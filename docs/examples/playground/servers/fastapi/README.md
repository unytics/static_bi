# Playground server: FastAPI

One of two interchangeable servers for the [playground](../../README.md). You only need one.

From the root of the repository:

```bash
npm ci && npm run build
```

```bash
pip install -r docs/examples/playground/servers/fastapi/requirements.txt
```

The first command builds `dist/`, which the Python package of BI Components carries: the requirements install it from the repository (`./python`).

```bash
uvicorn main:app --app-dir docs/examples/playground/servers/fastapi --port 8000
```

Then open <http://localhost:8000/>.

The page is static. It calls `GET api/config` once, then `POST api/queries` for each batch of queries of the dashboard. `main.py` is the whole server.

`POST api/queries` also answers pages that call it without a frame: [`fastapi-direct.md`](../../../fastapi-direct.md) is a Markdown page of the documentation site whose components send their queries there, through `<source-api>`. On unytics.io it shares this server's address. To call the server from a page of another origin (another port during development), list that origin:

```bash
CORS_ORIGINS=http://127.0.0.1:8000 uvicorn main:app --app-dir docs/examples/playground/servers/fastapi --port 8001
```
