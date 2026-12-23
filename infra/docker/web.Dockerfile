# Build from the repository root: docker build -f infra/docker/web.Dockerfile .
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/e2e/package.json apps/e2e/
COPY apps/landing/package.json apps/landing/
RUN npm ci --workspace=@library/web --workspace=@library/contracts --include-workspace-root --no-audit --no-fund
COPY packages/contracts packages/contracts
COPY apps/web apps/web
RUN npm run build --workspace=@library/contracts && npm run build --workspace=@library/web

FROM nginxinc/nginx-unprivileged:1.28-alpine
COPY infra/docker/web.nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
