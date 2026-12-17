FROM node:25-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV PORT=3000
USER node
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "src/http.ts"]
