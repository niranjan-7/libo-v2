# Build from the repository root: docker build -f infra/docker/api.Dockerfile .
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/e2e/package.json apps/e2e/
COPY apps/landing/package.json apps/landing/
RUN npm ci --workspace=@library/api --workspace=@library/contracts --include-workspace-root --no-audit --no-fund
COPY packages/contracts packages/contracts
COPY apps/api apps/api
RUN npm run build --workspace=@library/contracts && npm run build --workspace=@library/api
RUN npm prune --omit=dev --workspace=@library/api --workspace=@library/contracts --no-audit --no-fund

# pg_dump and pg_restore, for backups, have to be the same major version as the database in
# docker-compose.yml. Each Alpine release has only some of them, so its version is fixed too.
FROM node:22-alpine3.22
RUN apk add --no-cache postgresql16-client tini
ENV NODE_ENV=production BACKUP_DIR=/backups
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/contracts packages/contracts
COPY --from=build /app/apps/api/package.json apps/api/
COPY --from=build /app/apps/api/dist apps/api/dist
COPY infra/docker/libo.sh /usr/local/bin/libo
RUN chmod 755 /usr/local/bin/libo && mkdir /backups && chown node:node /backups
USER node
VOLUME /backups
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--", "libo"]
CMD ["start"]
