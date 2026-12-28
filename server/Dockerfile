# Build from the repo root: docker build -f server/Dockerfile .
FROM ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f AS uv

FROM python:3.15.3-alpine3.25@sha256:13776e2caf0d34b5e76aedb7cec8682d4912b694e2cfda15ec7391124c1d211b AS base

FROM base AS build
COPY --from=uv /uv /bin/uv
ENV UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1
WORKDIR /app
COPY server/pyproject.toml server/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

FROM node:26.15.1-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS app
WORKDIR /src/app
COPY app/package.json app/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY config/categories.json /src/config/categories.json
COPY app ./
# CI type-checks; its test files are not in the image.
RUN npx vite build

FROM base
# Upgrade: the pinned base can lag behind Alpine's security fixes.
# tzdata: JACOB_BACKUP_HOUR is local time, chosen with TZ.
RUN apk upgrade --no-cache \
    && apk add --no-cache tzdata \
    && python -m pip uninstall -y pip \
    && rm -rf /usr/local/lib/python*/ensurepip \
    && mkdir /data /backups \
    && chown 10001:10001 /data /backups
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    VIPS_CONCURRENCY=1 \
    JACOB_LEDGER_DIR=/data/ledgers \
    JACOB_BACKUP_DIR=/backups \
    JACOB_CATEGORIES_FILE=/config/categories.json \
    JACOB_APP_DIR=/srv/app
WORKDIR /app
COPY --from=build /app/.venv ./.venv
COPY server/jacob ./jacob
COPY server/import_csv.py server/backup.py server/accuracy.py ./
COPY config/categories.json /config/categories.json
COPY --from=app /src/app/dist /srv/app

# The access log keeps the path only: no query string (uvicorn never logs headers).
COPY <<PY ./logfilter.py
import logging


class DropQuery(logging.Filter):
    def filter(self, record):
        client, method, path, version, status = record.args
        record.args = (client, method, path.partition("?")[0], version, status)
        return True
PY
COPY <<PY /tmp/logconfig.py
import json

from uvicorn.config import LOGGING_CONFIG as config

config["filters"] = {"drop_query": {"()": "logfilter.DropQuery"}}
config["handlers"]["access"]["filters"] = ["drop_query"]
with open("/app/logging.json", "w") as handle:
    json.dump(config, handle)
PY
RUN python /tmp/logconfig.py && rm /tmp/logconfig.py

USER 10001:10001
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --start-interval=2s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8787/health', timeout=4)"]
# CMD rather than ENTRYPOINT, so `compose run` can start the scripts instead.
CMD ["uvicorn", "--factory", "jacob.main:create_app", "--host", "0.0.0.0", "--port", "8787", \
     "--workers", "1", "--limit-concurrency", "64", "--no-server-header", \
     "--log-config", "/app/logging.json"]
