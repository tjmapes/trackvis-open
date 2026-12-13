# ── Build stage: install ALL deps (incl. Vite) and produce the Vite bundle ──
# Without this, prod served the raw public/main.js and bare-specifier dynamic
# imports (mp4-muxer, mp4box) failed to resolve → WebCodecs export silently
# fell back to the slow server path.
FROM node:20-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci 2>/dev/null || npm install

COPY vite.config.js ./
COPY public ./public
# Optional: `docker build --build-arg GIT_COMMIT=$(git rev-parse HEAD) .`
# puts the commit in the build stamp (no .git in this build context).
ARG GIT_COMMIT=""
ENV GIT_COMMIT=$GIT_COMMIT
RUN npm run build

# ── Runtime stage: prod deps only + the built dist/ ──
FROM node:20-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev

COPY server.js ./
COPY lib ./lib
COPY public ./public
COPY --from=builder /app/dist ./dist

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "server.js"]
