FROM node:22-alpine AS builder

WORKDIR /app

# Install dependencies for better-sqlite3 build just in case prebuilt binaries are missing
RUN apk add --no-cache python3 make g++

COPY package*.json ./
COPY apps/web/package*.json ./apps/web/
COPY apps/api/package*.json ./apps/api/

RUN npm install

COPY . .

RUN npm run build --workspace=apps/web

FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8301
ENV DATA_DIR=/app/data

# Install runtime dependencies for native addons and drop privileges via entrypoint
RUN apk add --no-cache libstdc++ su-exec && mkdir -p /app/data && chown -R node:node /app/data

# Only copy necessary files from builder
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/package.json ./package.json
COPY --chown=node:node --from=builder /app/apps/web/dist ./apps/web/dist
COPY --chown=node:node --from=builder /app/apps/api ./apps/api
COPY --chown=node:node --from=builder /app/apps/web/package.json ./apps/web/package.json
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

EXPOSE 8301

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8301) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "apps/api/src/server.js"]
