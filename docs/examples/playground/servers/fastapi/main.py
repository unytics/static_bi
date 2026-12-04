"""The playground served by FastAPI. One of two interchangeable servers (the other is servers/streamlit).

    uvicorn main:app --app-dir docs/examples/playground/servers/fastapi --port 8000

The page is static; it calls two endpoints:

    GET  api/config    what the interface shows (conversations, viewer profiles)
    POST api/queries   { "profile": ..., "queries": { id: query } }  ->  { "answers": { id: { rows, meta } | { error } } }

Each query was already checked in the page by embedDashboard. It is checked again here (the page runs in
the visitor's browser), then answered by DuckDB with the rights of the viewer.

`POST api/queries` also answers pages that call it directly, without a frame: the example
docs/examples/fastapi-direct.md, a page of the documentation site, uses it through <source-api>. On
unytics.io that page and this server share the same address (a Cloudflare Worker forwards this path), so
no CORS is needed. To call it from a page served elsewhere, for instance `mkdocs serve` during
development, list that page's origin: CORS_ORIGINS=http://127.0.0.1:8000
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from pydantic import BaseModel

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # the playground folder: core/ and frontend/

from core import playground  # noqa: E402

# Path the app is published under ("" at the root), e.g. bi-components/examples/playground
BASE = "/" + os.environ.get("BASE_URL_PATH", "").strip("/") if os.environ.get("BASE_URL_PATH", "").strip("/") else ""

# What a link to the playground looks like when shared (LinkedIn, Slack, X)
TITLE = "BI Components playground: AI-generated dashboards, safe to embed"
DESCRIPTION = "A chat that builds dashboards: see the conversations, the dashboards they produced, the HTML behind them, and a hostile dashboard being stopped by the sandbox."

# The interface files never change while the server runs. The page names them with a fingerprint of
# their content, so a browser keeps them for good and a new version gets a new address.
IMMUTABLE = "public, max-age=31536000, immutable"


def fingerprint(content: str) -> str:
    return hashlib.sha256(content.encode()).hexdigest()[:16]


@lru_cache(maxsize=1)
def page_html() -> str:
    script = fingerprint(playground.interface_js())
    style = fingerprint(playground.interface_css())
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BI Components playground</title>
  <meta name="description" content="{DESCRIPTION}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="BI Components">
  <meta property="og:title" content="{TITLE}">
  <meta property="og:description" content="{DESCRIPTION}">
  <meta property="og:image" content="{playground.DOCS_URL}assets/social.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="{TITLE}">
  <meta name="twitter:description" content="{DESCRIPTION}">
  <meta name="twitter:image" content="{playground.DOCS_URL}assets/social.png">
  <link rel="icon" href="{playground.logo()}">
  <link rel="stylesheet" href="playground.css?v={style}">
  <style>html, body {{ margin: 0; background: #faf9f5; }}</style>
</head>
<body>
  <div class="pg"></div>
  <script type="module">
    import {{ startHttp }} from "./playground.js?v={script}";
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
# Pages of other origins allowed to call the API (none by default): "http://localhost:8000,https://example.com"
CORS_ORIGINS = [origin.strip() for origin in os.environ.get("CORS_ORIGINS", "").split(",") if origin.strip()]
if CORS_ORIGINS:
    app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_methods=["GET", "POST"], allow_headers=["content-type"])
router = APIRouter(prefix=BASE)


@router.get("/", response_class=HTMLResponse)
def page() -> HTMLResponse:
    return HTMLResponse(page_html(), headers={"Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"})


def cached_file(content: str, media_type: str, version: str | None) -> Response:
    """Kept for good when asked by its fingerprint; checked again at each visit otherwise."""
    current = fingerprint(content)
    return Response(content, media_type=media_type, headers={"Cache-Control": IMMUTABLE if version == current else "no-cache", "ETag": f'"{current}"'})


@router.get("/playground.js")
def interface_js(v: str | None = None) -> Response:
    return cached_file(playground.interface_js(), "text/javascript", v)


@router.get("/playground.css")
def interface_css(v: str | None = None) -> Response:
    return cached_file(playground.interface_css(), "text/css", v)


@lru_cache(maxsize=1)
def config_body() -> tuple[str, str]:
    body = json.dumps(playground.static_data(server="FastAPI"))
    return body, f'"{fingerprint(body)}"'


@router.get("/api/config")
def config(request: Request) -> Response:
    """What the interface shows. A returning visitor is told "unchanged" instead of receiving it again."""
    body, etag = config_body()
    headers = {"Cache-Control": "no-cache", "ETag": etag}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/json", headers=headers)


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
    page_html()
    config_body()
    playground.engine()
