# Production FastAPI image for hosted environments (E2 staging and E3).
# E2 and E3 run it on AWS Lambda through the Lambda Web Adapter. Elsewhere the
# adapter is inert and the image serves on $PORT like any container platform.
# Update the digest deliberately together with the 3.14.10 runtime pin.
ARG PYTHON_IMAGE=python:3.14.10-slim-bookworm@sha256:e60ad028afdcdd14772a3d46decf0eaf616720f9102aeb4397a2045ff6718c3d
ARG LAMBDA_ADAPTER_IMAGE=public.ecr.aws/awsguru/aws-lambda-adapter:1.1.0@sha256:17cfd08eff1dfea3f6a9a1e9c65fdac80aa4919b6085e746615530f43f57d2f1

FROM ${LAMBDA_ADAPTER_IMAGE} AS lambda-adapter

FROM ${PYTHON_IMAGE} AS build
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1
COPY apps/api/requirements.lock.txt /tmp/requirements.lock.txt
# plaid-python is published only as an sdist. Install the locked setuptools
# first so it builds without fetching unpinned build dependencies.
RUN python -m venv /opt/paisa360 \
    && awk '{ sub(/\r$/, "") } /^setuptools==/ { found = 1 } found { print; if ($0 !~ /\\$/) exit }' \
        /tmp/requirements.lock.txt > /tmp/build-requirements.txt \
    && /opt/paisa360/bin/pip install --require-hashes --only-binary :all: --no-deps --no-compile \
        -r /tmp/build-requirements.txt \
    && /opt/paisa360/bin/pip install --require-hashes --only-binary :all: \
        --no-binary plaid-python --no-deps --no-build-isolation --no-compile \
        -r /tmp/requirements.lock.txt
COPY apps/api/pyproject.toml /src/apps/api/
COPY apps/api/src/paisa360_api /src/apps/api/src/paisa360_api
# pip would record each source file's install time in its .pyc, so no two builds
# would match. Compile once with hash-based .pyc instead: the same source always
# gives the same bytes. "unchecked-hash" skips the source check at import, because
# the image never changes. A fixed hash seed and one process keep the output stable.
RUN /opt/paisa360/bin/pip install --no-deps --no-build-isolation --no-compile /src/apps/api \
    && /opt/paisa360/bin/pip check \
    && PYTHONHASHSEED=0 /opt/paisa360/bin/python -m compileall -q -f -j 1 \
        --invalidation-mode unchecked-hash /opt/paisa360/lib

FROM ${PYTHON_IMAGE} AS web
# PORT is a default that hosting platforms may override. The Lambda Web Adapter
# forwards to the same port and waits for liveness before the first request.
ENV PATH=/opt/paisa360/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000 \
    AWS_LWA_READINESS_CHECK_PATH=/health/live
WORKDIR /app
COPY --from=lambda-adapter /lambda-adapter /opt/extensions/lambda-adapter
COPY --from=build /opt/paisa360 /opt/paisa360
COPY apps/api/alembic.ini /app/alembic.ini
COPY apps/api/migrations /app/migrations
COPY apps/api/db/schema-design.sql /app/db/schema-design.sql
# Public root CA for verify-full TLS to Supabase PostgreSQL and its pooler.
COPY infrastructure/certs/supabase-root-2021-ca.crt /app/certs/supabase-root-2021-ca.crt
# Hosted state lives in PostgreSQL. Files and code stay owned by root.
USER 10001:10001
HEALTHCHECK --interval=10s --timeout=3s --retries=6 CMD ["/opt/paisa360/bin/python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/health/live' % os.environ.get('PORT', '8000'), timeout=3).close()"]
# Absolute interpreter paths keep the venv even if a platform replaces PATH.
# Platforms send SIGTERM before SIGKILL. Migration credentials belong to the
# release task only, so the server drops them first.
CMD ["/bin/sh", "-c", "unset MIGRATION_DATABASE_URL; exec /opt/paisa360/bin/python -m uvicorn paisa360_api.main:app --host 0.0.0.0 --port \"${PORT:-8000}\" --no-server-header --timeout-graceful-shutdown 25"]

# Release task: apply Alembic migrations with MIGRATION_DATABASE_URL, then exit.
FROM web AS release
HEALTHCHECK NONE
CMD ["/opt/paisa360/bin/python", "-m", "alembic", "-c", "alembic.ini", "upgrade", "head"]
