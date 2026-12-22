# Built once on the runner's own CPU: the output is static files, and node under QEMU arm64 crashes and hangs.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY headers.conf /etc/nginx/headers.conf
COPY --from=build /web/dist /usr/share/nginx/html
EXPOSE 3000
