FROM node:22-slim

ENV NODE_ENV=production \
    API_PORT=8081

WORKDIR /app/api

COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev

COPY api ./

EXPOSE 8081

CMD ["node", "http/server.js"]
