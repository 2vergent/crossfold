# syntax=docker/dockerfile:1
FROM node:20.18-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npx tsc -b && npx vite build --outDir /ui

FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

COPY requirements.lock ./
RUN pip install --require-hashes -r requirements.lock

COPY pyproject.toml README.md LICENSE ./
COPY src ./src
COPY --from=web /ui ./src/crossfold/ui
RUN pip install --no-deps . \
    && useradd --system --uid 10001 --no-create-home crossfold

USER crossfold
ENTRYPOINT ["crossfold-gen"]
CMD ["run"]
