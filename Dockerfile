# syntax=docker/dockerfile:1

FROM node:26-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Codegen and the web app's bundle. The server isn't compiled: its sources are the build output.
RUN npm run build

# Optional: docker build --target test
FROM builder AS test
CMD ["npm", "test"]

FROM node:26-slim AS runtime
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server server
# The worker protocol the server shares with ai-router-worker.
COPY protocol protocol
# Applied at boot.
COPY drizzle drizzle
COPY --from=builder /app/dist dist

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
USER node

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD node -e "const port=process.env.PORT?.trim()??'';fetch('http://127.0.0.1:'+(port===''?3000:port)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Exec form, so node is PID 1 and gets SIGTERM itself.
CMD ["node", "server/index.ts"]
