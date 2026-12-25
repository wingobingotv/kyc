# One file, one image per service: `--target api | web | admin | engine | writer | officer | simulator`.
FROM node:24-bookworm-slim AS base
# openssl: Prisma's migration engine. ca-certificates: webhooks and mail.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1 CHECKPOINT_DISABLE=1
WORKDIR /app

FROM base AS manifests
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY apps/platform-simulator/package.json apps/platform-simulator/
COPY packages/ui/package.json packages/ui/

FROM manifests AS source
RUN npm ci
COPY . .

# ---- API, worker, setup and command line: the same image with another command
FROM source AS build-api
RUN npm run build -w @kyc/api

FROM manifests AS packages-api
RUN npm ci --omit=dev -w @kyc/api && mkdir -p apps/api/node_modules

FROM base AS api
ENV NODE_ENV=production
COPY --from=packages-api /app/node_modules ./node_modules
COPY --from=packages-api /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build-api /app/apps/api/dist ./apps/api/dist
COPY apps/api/package.json apps/api/prisma.config.ts ./apps/api/
COPY apps/api/prisma ./apps/api/prisma
WORKDIR /app/apps/api
USER node
CMD ["node", "--enable-source-maps", "dist/main.js"]

# ---- The two sites
FROM source AS build-web
RUN npm run build -w @kyc/web
FROM base AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build-web --chown=node /app/apps/web/.next/standalone ./
COPY --from=build-web --chown=node /app/apps/web/.next/static ./apps/web/.next/static
USER node
CMD ["node", "apps/web/server.js"]

FROM source AS build-admin
RUN npm run build -w @kyc/admin
FROM base AS admin
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build-admin --chown=node /app/apps/admin/.next/standalone ./
COPY --from=build-admin --chown=node /app/apps/admin/.next/static ./apps/admin/.next/static
USER node
CMD ["node", "apps/admin/server.js"]

# ---- Documents, faces and speech (Python)
# The models are 3.4 GB. They are fetched again only when their list changes. Each file must have the checksum of the one that was tested.
FROM python:3.13-slim-bookworm AS engine-models
WORKDIR /app
COPY apps/engine/kyc_engine/__init__.py apps/engine/kyc_engine/models.py ./kyc_engine/
RUN python -m kyc_engine.models /models

FROM python:3.13-slim-bookworm AS engine
# What OpenCV and MediaPipe load, also without a screen.
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 libegl1 libgles2 && rm -rf /var/lib/apt/lists/*
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/tmp HF_HUB_OFFLINE=1
WORKDIR /app
COPY apps/engine/requirements.lock ./
RUN pip install --no-cache-dir --require-hashes -r requirements.lock
COPY --from=engine-models /models /models
COPY apps/engine/kyc_engine ./kyc_engine
USER nobody
CMD ["uvicorn", "--factory", "kyc_engine.app:from_environment", "--host", "0.0.0.0", "--port", "8100", "--no-access-log"]

# ---- The language model for reports: llama.cpp for NVIDIA cards and for processors. The model itself is not in the image but in a volume.
FROM ghcr.io/ggml-org/llama.cpp:server-cuda-b13681@sha256:c6ad467a2ce52c369a72e9f81140c0ebfd725b176f1351dfdb247d8d96d79f47 AS writer
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
# A new volume takes over the owner of this folder.
RUN install -d -o nobody -g nogroup /models
COPY infra/writer /writer
ENV HOME=/tmp
USER nobody
ENTRYPOINT ["sh"]
CMD ["/writer/start.sh"]

# ---- The AI officer for voice calls (Python)
FROM python:3.13-slim-bookworm AS officer
# libasound2 and libssl3: Azure's speech library. It loads them even when it only streams.
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libasound2 libssl3 && rm -rf /var/lib/apt/lists/*
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HOME=/tmp
WORKDIR /app
COPY apps/agent/requirements.lock ./
RUN pip install --no-cache-dir --require-hashes -r requirements.lock
COPY apps/agent/kyc_officer ./kyc_officer
USER nobody
CMD ["python", "-m", "kyc_officer", "start"]

# ---- Test platform. It has no packages of its own.
FROM base AS simulator
ENV NODE_ENV=production PORT=8090
COPY apps/platform-simulator/package.json ./
COPY apps/platform-simulator/src ./src
USER node
CMD ["node", "src/server.ts"]
