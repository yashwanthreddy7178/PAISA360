# Production FastAPI image for hosted environments (E2 staging and E3).
# Update the digest deliberately together with the 3.14.10 runtime pin.
ARG PYTHON_IMAGE=python:3.14.10-slim-bookworm@sha256:e60ad028afdcdd14772a3d46decf0eaf616720f9102aeb4397a2045ff6718c3d

FROM ${PYTHON_IMAGE} AS build
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1
COPY apps/api/requirements.lock.txt /tmp/requirements.lock.txt
# plaid-python is published only as an sdist. Install the locked setuptools
# first so it builds without fetching unpinned build dependencies.
RUN python -m venv /opt/paisa360 \
    && awk '{ sub(/\r$/, "") } /^setuptools==/ { found = 1 } found { print; if ($0 !~ /\\$/) exit }' \
        /tmp/requirements.lock.txt > /tmp/build-requirements.txt \
    && /opt/paisa360/bin/pip install --require-hashes --only-binary :all: --no-deps \
        -r /tmp/build-requirements.txt \
    && /opt/paisa360/bin/pip install --require-hashes --only-binary :all: \
        --no-binary plaid-python --no-deps --no-build-isolation -r /tmp/requirements.lock.txt
COPY apps/api/pyproject.toml /src/apps/api/
COPY apps/api/src/paisa360_api /src/apps/api/src/paisa360_api
RUN /opt/paisa360/bin/pip install --no-deps --no-build-isolation /src/apps/api \
    && /opt/paisa360/bin/pip check

FROM ${PYTHON_IMAGE} AS web
ENV PATH=/opt/paisa360/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
WORKDIR /app
COPY --from=build /opt/paisa360 /opt/paisa360
COPY apps/api/alembic.ini /app/alembic.ini
COPY apps/api/migrations /app/migrations
COPY apps/api/db/schema-design.sql /app/db/schema-design.sql
# Hosted state lives in PostgreSQL. Files and code stay owned by root.
USER 10001:10001
HEALTHCHECK --interval=10s --timeout=3s --retries=6 CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/health/live' % os.environ.get('PORT', '8000'), timeout=3).close()"]
# Heroku assigns PORT and sends SIGTERM 30 seconds before SIGKILL. Migration
# credentials are for the release task only, so the server drops them first.
CMD ["/bin/sh", "-c", "unset MIGRATION_DATABASE_URL; exec python -m uvicorn paisa360_api.main:app --host 0.0.0.0 --port \"${PORT:-8000}\" --no-server-header --timeout-graceful-shutdown 25"]

# Release task: apply Alembic migrations with MIGRATION_DATABASE_URL, then exit.
FROM web AS release
HEALTHCHECK NONE
CMD ["python", "-m", "alembic", "-c", "alembic.ini", "upgrade", "head"]
