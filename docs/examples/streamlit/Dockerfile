# BI Components Streamlit example, for Cloud Run (or any container platform).
# Build from the root of the repository, which holds src/ and the example data:
#
#   docker build -f docs/examples/streamlit/Dockerfile -t bi-components-streamlit .
#   docker run --rm -p 8080:8080 -e BASE_URL_PATH= bi-components-streamlit      # http://localhost:8080
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    # Path the app is served under, and the only site allowed to open its WebSocket:
    # the app is published at https://unytics.io/bi-components/docs/examples/streamlit/
    BASE_URL_PATH=bi-components/docs/examples/streamlit \
    ALLOWED_ORIGIN=https://unytics.io

WORKDIR /app

COPY docs/examples/streamlit/requirements.txt docs/examples/streamlit/requirements.txt
RUN pip install --no-cache-dir -r docs/examples/streamlit/requirements.txt

# Same layout as the repository: the app reads src/ and the example data relative to itself
COPY src/ src/
COPY docs/examples/examples.css docs/examples/examples.css
COPY docs/examples/data/orders.csv docs/examples/data/orders.csv
COPY docs/examples/streamlit/*.py docs/examples/streamlit/

# Bundling happens here, not at start-up: ECharts and ssf are downloaded into the image
# (the disk of a container does not survive a restart), then the tests run against the result.
RUN cd docs/examples/streamlit \
    && python -c "import bundler; print(len(bundler.build_host_component_js()), 'bytes of component code')" \
    && python -m unittest test_integration.py

RUN useradd --create-home app && chown -R app /app
USER app
EXPOSE 8080

CMD ["sh", "-c", "exec streamlit run docs/examples/streamlit/app.py --server.port=${PORT} --server.address=0.0.0.0 --server.headless=true --server.fileWatcherType=none --browser.gatherUsageStats=false --server.baseUrlPath=${BASE_URL_PATH} --server.corsAllowedOrigins=${ALLOWED_ORIGIN}"]
