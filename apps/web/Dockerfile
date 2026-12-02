# ==============================================================================
# VitaLedger Web SPA — Multi-Stage Production Dockerfile (Vite -> Nginx)
# Build from monorepo root: docker build -f apps/web/Dockerfile -t vitaledger-web .
# ==============================================================================
FROM node:22-alpine AS builder
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate
WORKDIR /app

ARG VITE_API_URL=/api/v1
ARG VITE_FEATURE_EXTERNAL_WALLETS=false
ARG VITE_CHAIN_ID=31337

ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_FEATURE_EXTERNAL_WALLETS=${VITE_FEATURE_EXTERNAL_WALLETS}
ENV VITE_CHAIN_ID=${VITE_CHAIN_ID}

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/web/package.json apps/web/package.json

RUN pnpm install --frozen-lockfile --filter @vitaledger/shared --filter @vitaledger/web...

COPY packages/shared packages/shared
COPY apps/web apps/web

RUN pnpm --filter @vitaledger/shared build \
 && pnpm --filter @vitaledger/web build

# --- Nginx Runtime ---
FROM nginx:1.27-alpine AS runner
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:80/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]

