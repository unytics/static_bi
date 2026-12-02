#!/bin/sh
# Starts what SERVER names (see the Dockerfile). Run from the root of the repository.
set -eu
case "${SERVER:-fastapi}" in
  fastapi)
    exec uvicorn main:app --app-dir docs/examples/playground/servers/fastapi --host 0.0.0.0 --port "${PORT:-8080}" ;;
  streamlit)
    APP=docs/examples/playground/servers/streamlit/app.py ;;
  streamlit-basic)
    APP=docs/examples/streamlit-basic/app.py ;;
  *)
    echo "Unknown SERVER: ${SERVER}" >&2; exit 1 ;;
esac
# Production settings: no file watching, no developer menu, and no Python traceback shown to visitors
exec streamlit run "$APP" --server.port="${PORT:-8080}" --server.address=0.0.0.0 --server.headless=true \
  --server.fileWatcherType=none --server.runOnSave=false --browser.gatherUsageStats=false \
  --client.showErrorDetails=none --client.toolbarMode=minimal \
  --server.baseUrlPath="${BASE_URL_PATH:-}" --server.corsAllowedOrigins="${ALLOWED_ORIGIN:-}"
