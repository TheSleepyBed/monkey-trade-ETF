# Monkey Dart ETF backend (v2) — Node 20 on Alpine, non-root, healthchecked.
FROM node:20-alpine

WORKDIR /app

# Install dependencies first (better layer caching).
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy the app (public/ frontend, src/ backend, data/ snapshots).
COPY . .

# Data (portfolios + cache) and logs persist via volumes (see docker-compose.yml).
VOLUME ["/app/data", "/app/logs"]

# Run as the non-root `node` user that ships with the image.
USER node

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
