FROM node:20-alpine

WORKDIR /app

RUN addgroup -S appgroup && adduser -S appuser -G appgroup

COPY package.json server.js ./
COPY lib ./lib
COPY scripts ./scripts
COPY seed ./seed
COPY data ./data
COPY public ./public

RUN chown -R appuser:appgroup /app
USER appuser

ENV NODE_ENV=production
ENV PORT=10000
ENV GITHUB_USERNAME=sarthak-panda
ENV DATA_DIR=/app/data

EXPOSE 10000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1

CMD ["node", "server.js"]
