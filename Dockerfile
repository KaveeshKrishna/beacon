# syntax=docker/dockerfile:1

FROM node:26-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY scripts ./scripts
RUN npm ci --no-audit --no-fund

FROM node:26-alpine AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Client-inlined public UI variables may be supplied at build time via build-args.
ARG NEXT_PUBLIC_MAP_STYLE_LIGHT=https://tiles.openfreemap.org/styles/positron
ARG NEXT_PUBLIC_MAP_STYLE_DARK=https://tiles.openfreemap.org/styles/dark
ARG NEXT_PUBLIC_APK_URL=
ARG NEXT_PUBLIC_GITHUB_URL=
ARG NEXT_PUBLIC_OPERATOR_NAME="Beacon Project"
ARG NEXT_PUBLIC_CONTACT_EMAIL=security@example.com

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_OPTIONS=--max-old-space-size=1024
ENV NEXT_PUBLIC_MAP_STYLE_LIGHT=$NEXT_PUBLIC_MAP_STYLE_LIGHT
ENV NEXT_PUBLIC_MAP_STYLE_DARK=$NEXT_PUBLIC_MAP_STYLE_DARK
ENV NEXT_PUBLIC_APK_URL=$NEXT_PUBLIC_APK_URL
ENV NEXT_PUBLIC_GITHUB_URL=$NEXT_PUBLIC_GITHUB_URL
ENV NEXT_PUBLIC_OPERATOR_NAME=$NEXT_PUBLIC_OPERATOR_NAME
ENV NEXT_PUBLIC_CONTACT_EMAIL=$NEXT_PUBLIC_CONTACT_EMAIL

# Pass non-secret build-time placeholders inline so Next page compilation never
# touches runtime secrets and BuildKit records zero ENV/ARG secret warnings.
RUN APP_URL=https://beacon.example.com \
    DATABASE_URL=postgresql://beacon:placeholder@127.0.0.1:5432/beacon \
    AUTH_SECRET=build-placeholder-not-a-real-secret-32bytes \
    ENCRYPTION_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= \
    CRON_SECRET=build-placeholder-not-a-real-cron-secret \
    EMAIL_DEV_LOG=false \
    EMAIL_PROVIDER_PRIORITY=relay_first \
    npm run build

FROM node:26-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup -S -g 1001 nodejs \
  && adduser -S -u 1001 -G nodejs nextjs \
  && mkdir -p /app/.next/cache \
  && chown -R nextjs:nodejs /app/.next

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health/live').then((r) => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1));"]

CMD ["node", "server.js"]
