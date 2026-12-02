# ==============================================================================
# VitaLedger API — Multi-Stage Production Dockerfile
# Build from monorepo root: docker build -f apps/api/Dockerfile -t vitaledger-api .
# On Render:
#   Root Directory: (leave empty / ".")
#   Docker Build Context Directory: "."
#   Dockerfile Path: "./apps/api/Dockerfile"
# ==============================================================================
FROM node:22-alpine AS base
RUN apk add --no-cache openssl \
 && corepack enable && corepack prepare pnpm@10.34.9 --activate
WORKDIR /app

# --- Build stage ---
FROM base AS builder
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json .npmrc ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/api/prisma apps/api/prisma

RUN pnpm install --frozen-lockfile --filter @vitaledger/shared --filter @vitaledger/api...

COPY packages/shared packages/shared
COPY apps/api apps/api

RUN pnpm --filter @vitaledger/shared build \
 && pnpm --filter @vitaledger/api build

# --- Runtime stage ---
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000

COPY --from=builder /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml /app/.npmrc ./
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/prisma ./apps/api/prisma
COPY --from=builder /app/apps/api/dist ./apps/api/dist

RUN pnpm install --prod --frozen-lockfile --filter @vitaledger/shared --filter @vitaledger/api \
 && PRISMA_VER=$(node -p "require('./apps/api/node_modules/@prisma/client/package.json').version") \
 && pnpm dlx "prisma@${PRISMA_VER}" generate --schema=apps/api/prisma/schema.prisma

RUN addgroup -S vitaledger && adduser -S vitaledger -G vitaledger \
 && mkdir -p /app/apps/api/storage && chown -R vitaledger:vitaledger /app
USER vitaledger

WORKDIR /app/apps/api
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-4000}/health" || exit 1'

CMD ["node", "dist/server.js"]
