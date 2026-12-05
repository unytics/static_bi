# One image for the Python examples, for Cloud Run (or any container platform). SERVER chooses what runs:
#
#   fastapi (default)   the playground, served by FastAPI     docs/examples/playground/servers/fastapi
#   streamlit           the playground, served by Streamlit   docs/examples/playground/servers/streamlit
#   streamlit-basic     a dashboard among Streamlit widgets   docs/examples/streamlit-basic
#
# Build from the root of the repository, which holds the example data:
#
#   docker build -f docs/examples/playground/Dockerfile -t bi-components-playground .
#   docker run --rm -p 8080:8080 -e BASE_URL_PATH= bi-components-playground                      # http://localhost:8080
#   docker run --rm -p 8080:8080 -e BASE_URL_PATH= -e SERVER=streamlit bi-components-playground

# dist/bi-components.js and dist/bi-components-host.js: the Python package carries them (python/setup.py)
FROM node:22-slim AS build
WORKDIR /repo
COPY package.json package-lock.json ./
RUN npm ci
COPY scripts/ scripts/
COPY src/ src/
RUN npm run build

FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    SERVER=fastapi \
    # Path the app is served under, and (Streamlit) the only site allowed to open its WebSocket:
    # the playground is published at https://unytics.io/bi-components/examples/playground/
    BASE_URL_PATH=bi-components/examples/playground \
    ALLOWED_ORIGIN=https://unytics.io \
    # Where the "set this up at my company" button leads (empty: the issues of the repository)
    CONTACT_URL="" \
    CONTACT_LABEL="Get in touch"

WORKDIR /app

# The Python package of BI Components is installed from the repository (./python in the requirements):
# its build reads the version in package.json and copies dist/
COPY package.json package.json
COPY --from=build /repo/dist/ dist/
COPY python/ python/

# An application needs only one of the two servers; the image carries both, and httpx for the tests
COPY docs/examples/playground/servers/fastapi/requirements.txt requirements-fastapi.txt
COPY docs/examples/playground/servers/streamlit/requirements.txt requirements-streamlit.txt
RUN pip install --no-cache-dir -r requirements-fastapi.txt -r requirements-streamlit.txt httpx

# Same layout as the repository: the code reads the example data relative to itself
COPY docs/examples/examples.css docs/examples/examples.css
COPY docs/examples/data/orders.csv docs/examples/data/orders.csv
COPY docs/assets/bi_components_logo.svg docs/assets/bi_components_logo.svg
COPY docs/examples/playground/ docs/examples/playground/
COPY docs/examples/streamlit-basic/ docs/examples/streamlit-basic/

# The interface is prepared here, not at start-up: the fonts are downloaded into the image (the disk of a
# container does not survive a restart), then the tests run against the result. The pages import
# bi-components-host.js from its address (BI_COMPONENTS_URL), and their frames load bi-components.js.
RUN cd docs/examples/playground \
    && python -c "from core import playground; print(len(playground.interface_js()), 'bytes of interface code')" \
    && python -m unittest test_playground.py

RUN useradd --create-home app && chown -R app /app
USER app
EXPOSE 8080

CMD ["sh", "docs/examples/playground/start.sh"]
