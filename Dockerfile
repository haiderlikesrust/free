# syntax=docker/dockerfile:1
# One Node server: the desk, its read-only API and the engine. Dokploy runs it as a Swarm service
# and updates it start-first, so the new version takes over before the old one stops (docs/DOKPLOY.md).
# Node 26: the pump SDK does not load on Node 22 (its ESM build imports names from a CommonJS package).
FROM node:26-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM dependencies AS build
COPY . .
# A new id per build: a page still open on the previous version reloads itself when it next
# reaches the server. Pass the commit as DEPLOYMENT_ID if you like; the build time is the fallback.
ARG DEPLOYMENT_ID
RUN BUILD_ID="${DEPLOYMENT_ID:-$(date +%s)}" \
 && echo "$BUILD_ID" > build-id \
 && BUILD_ID="$BUILD_ID" npm run build \
 && mv dist/assets assets-build

FROM dependencies AS production-dependencies
RUN npm prune --omit=dev --no-audit --no-fund

FROM node:26-bookworm-slim AS app
WORKDIR /app
# DATA_DIR holds the engine's memory and the lock that says which server owns the engine. It must be
# a volume shared by the old and the new version, or an update would start from nothing.
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0 STATIC_DIR=dist DATA_DIR=/app/data
COPY --from=production-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json tsconfig.json tsconfig.app.json tsconfig.node.json tsconfig.engine.json ./
COPY --chown=node:node engine ./engine
COPY --chown=node:node src/types ./src/types
COPY --chown=node:node deploy ./deploy
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/assets-build ./assets-build
COPY --from=build --chown=node:node /app/build-id ./build-id
# dist/assets is filled at start (deploy/publish-static.mjs); a Dokploy volume there keeps earlier builds' files.
RUN mkdir -p dist/assets data && chown node:node dist/assets data
USER node
EXPOSE 3000
# Healthy includes "standby": during an update the new server waits for the old one to hand over the engine.
HEALTHCHECK --interval=5s --timeout=3s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["sh", "deploy/start.sh"]
