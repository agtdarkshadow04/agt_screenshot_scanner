# syntax=docker/dockerfile:1

# ---- build: compile native modules, build the SPA and the server bundle
FROM node:26-bookworm-slim AS build
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The commit the bundle's Source code link points at (AGPL-3.0 §13). The build has no .git, so Compose passes it:
# SOURCE_COMMIT=$(git rev-parse HEAD) docker compose build. Empty: the link points at the release tag or the repository.
ARG SOURCE_COMMIT=""
ENV SOURCE_COMMIT=$SOURCE_COMMIT
RUN npm run build && npm prune --omit=dev

# ---- runtime: slim Node 26 image, non-root user
FROM node:26-bookworm-slim AS runtime
# Inside the container the app listens on every interface; docker-compose.yml publishes the port on the host's
# loopback interface only (SEC-4).
ENV NODE_ENV=production \
    AGT_SCREENSHOT_SCANNER_CONFIG_FILE=/app/config.yaml \
    AGT_SCREENSHOT_SCANNER_SERVER_HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/dist-server ./dist-server
RUN mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 8085
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8085/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "dist-server/index.mjs"]
