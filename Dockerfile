# Универсальный Dockerfile — годится для Render Docker-плана, Fly.io, любого VPS.
FROM node:22-bookworm-slim AS base
WORKDIR /app

# better-sqlite3 нативный — нужны build-tools только на стадии сборки
FROM base AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev

FROM base AS runtime
ENV NODE_ENV=production
ENV DATA_DIR=/data
RUN mkdir -p /data && chown -R node:node /data
COPY --from=build /app/node_modules ./node_modules
COPY --chown=node:node . .
USER node
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "server.js"]
