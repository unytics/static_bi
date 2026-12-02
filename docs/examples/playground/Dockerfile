# BI Components playground (Streamlit), for Cloud Run (or any container platform).
# Build from the root of the repository, which holds src/ and the example data:
#
#   docker build -f docs/examples/playground/Dockerfile -t bi-components-playground .
#   docker run --rm -p 8080:8080 -e BASE_URL_PATH= bi-components-playground      # http://localhost:8080
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    # Path the app is served under, and the only site allowed to open its WebSocket:
    # the app is published at https://unytics.io/bi-components/examples/playground/
    BASE_URL_PATH=bi-components/examples/playground \
    ALLOWED_ORIGIN=https://unytics.io \
    # Where the "set this up at my company" button leads (empty: the issues of the repository)
    CONTACT_URL="" \
    CONTACT_LABEL="Get in touch"

WORKDIR /app

COPY docs/examples/playground/requirements.txt docs/examples/playground/requirements.txt
RUN pip install --no-cache-dir -r docs/examples/playground/requirements.txt

# Same layout as the repository: the app reads src/ and the example data relative to itself
COPY src/ src/
COPY docs/examples/examples.css docs/examples/examples.css
COPY docs/examples/data/orders.csv docs/examples/data/orders.csv
COPY docs/assets/bi_components_logo.svg docs/assets/bi_components_logo.svg
COPY docs/examples/playground/*.py docs/examples/playground/playground_ui.* docs/examples/playground/system_prompt.md docs/examples/playground/
COPY docs/examples/playground/.streamlit/ docs/examples/playground/.streamlit/
# The component of the smaller Streamlit example is covered by the same tests
COPY docs/examples/streamlit/dashboard_component.js docs/examples/streamlit/dashboard_component.js

# Bundling happens here, not at start-up: ECharts, ssf and the fonts are downloaded into the image
# (the disk of a container does not survive a restart), then the tests run against the result.
RUN cd docs/examples/playground \
    && python -c "import bundler; print(len(bundler.build_host_component_js()), 'bytes of component code')" \
    && python -m unittest test_integration.py

RUN useradd --create-home app && chown -R app /app
USER app
EXPOSE 8080

CMD ["sh", "-c", "exec streamlit run docs/examples/playground/app.py --server.port=${PORT} --server.address=0.0.0.0 --server.headless=true --server.fileWatcherType=none --browser.gatherUsageStats=false --server.baseUrlPath=${BASE_URL_PATH} --server.corsAllowedOrigins=${ALLOWED_ORIGIN}"]
