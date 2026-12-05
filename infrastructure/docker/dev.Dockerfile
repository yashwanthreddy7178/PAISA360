FROM node:24.22.3-bookworm-slim AS web
WORKDIR /workspace
COPY package.json package-lock.json .npmrc ./
COPY apps/web/package.json apps/web/tsconfig.json apps/web/
COPY apps/web/next.config.mjs apps/web/postcss.config.mjs apps/web/
COPY packages/api-client/package.json packages/api-client/
RUN npm ci --no-audit
CMD ["npm", "run", "dev", "--workspace", "@paisa360/web", "--", "--hostname", "0.0.0.0"]

FROM python:3.14.10-slim-bookworm AS api
WORKDIR /workspace/apps/api
COPY apps/api/requirements.lock.txt /tmp/requirements.lock.txt
RUN python -m pip install --no-cache-dir --no-deps -r /tmp/requirements.lock.txt
ENV PYTHONPATH=/workspace/apps/api/src \
    PYTHONDONTWRITEBYTECODE=1
CMD ["python", "-m", "uvicorn", "paisa360_api.main:app", "--host", "0.0.0.0", "--reload", "--reload-dir", "src"]

FROM api AS e1
COPY tests/e1/requirements.lock.txt /tmp/e1-requirements.txt
RUN python -m venv /opt/e1-worker && /opt/e1-worker/bin/pip install --no-deps --require-hashes --only-binary=:all: -r /tmp/e1-requirements.txt && /opt/e1-worker/bin/pip check
# Match the PostgreSQL peer identity used by the disposable E1 database.
USER 999:999
