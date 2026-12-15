FROM node:24-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY prisma.config.ts ./
COPY prisma ./prisma
COPY openapi/generated/mvp-v1.d.ts ./openapi/generated/mvp-v1.d.ts
COPY src ./src
RUN npm run build

FROM build AS migrate
CMD ["npm", "run", "db:migrate:prod"]

FROM base AS runtime
ARG APP_REVISION=development
ENV NODE_ENV=production APP_REVISION=${APP_REVISION}
LABEL org.opencontainers.image.revision=${APP_REVISION}
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
