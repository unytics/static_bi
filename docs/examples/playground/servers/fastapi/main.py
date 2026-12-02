"""The playground served by FastAPI. One of two interchangeable servers (the other is servers/streamlit).

    uvicorn main:app --app-dir docs/examples/playground/servers/fastapi --port 8000

The page is static; it calls two endpoints:

    GET  api/config    what the interface shows (conversations, dictionary, viewer profiles)
    POST api/queries   { "profile": ..., "queries": { id: query } }  ->  { "answers": { id: { rows, meta } | { error } } }

Each query was already checked in the page by HostBridge. It is checked again here (the page runs in
the visitor's browser), then answered by DuckDB with the rights of the viewer.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Any

from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from pydantic import BaseModel

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # the playground folder: core/ and frontend/

from core import playground  # noqa: E402

# Path the app is published under ("" at the root), e.g. bi-components/examples/playground
BASE = "/" + os.environ.get("BASE_URL_PATH", "").strip("/") if os.environ.get("BASE_URL_PATH", "").strip("/") else ""

PAGE = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BI Components playground</title>
  <link rel="icon" href="{playground.logo()}">
  <link rel="stylesheet" href="playground.css">
  <style>html, body {{ margin: 0; background: #faf9f5; }}</style>
</head>
<body>
  <div class="pg"></div>
  <script type="module">
    import {{ startHttp }} from "./playground.js";
    startHttp(document.querySelector(".pg"), {{ api: "api" }});
  </script>
</body>
</html>
"""


class Batch(BaseModel):
    profile: str | None = None   # who is looking; a real application reads it from the signed-in session
    queries: dict[str, Any]


app = FastAPI(title="BI Components playground", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=1024)
router = APIRouter(prefix=BASE)


@router.get("/", response_class=HTMLResponse)
def page() -> HTMLResponse:
    return HTMLResponse(PAGE, headers={"Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"})


@router.get("/playground.js")
def interface_js() -> Response:
    return Response(playground.interface_js(), media_type="text/javascript", headers={"Cache-Control": "no-cache"})


@router.get("/playground.css")
def interface_css() -> Response:
    return Response(playground.interface_css(), media_type="text/css", headers={"Cache-Control": "no-cache"})


@router.get("/api/config")
def config() -> dict:
    return playground.static_data(server="FastAPI")


@router.post("/api/queries")
def queries(batch: Batch) -> dict:
    try:
        answers, figures = playground.answer_batch(batch.queries, batch.profile)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return {"answers": answers, "last_batch": figures}


@router.get("/health")
def health() -> dict:
    return {"status": "ok"}


app.include_router(router)

if BASE:
    @app.get(BASE, include_in_schema=False)
    def with_trailing_slash() -> RedirectResponse:
        return RedirectResponse(f"{BASE}/", status_code=308)  # the page uses relative addresses


@app.on_event("startup")
def build_once() -> None:
    """The interface and the engine are built before the first visitor, not for them."""
    playground.interface_js()
    playground.engine()
