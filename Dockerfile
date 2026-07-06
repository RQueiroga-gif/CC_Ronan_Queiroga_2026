FROM node:20-alpine
WORKDIR /app

# mysql-client fornece o mysqldump usado pela rota de backup (GET /api/admin/backup)
RUN apk add --no-cache mysql-client

COPY Backend/package.json Backend/package-lock.json ./Backend/
RUN cd Backend && npm ci --omit=dev

COPY Backend ./Backend
COPY Frontend ./Frontend

WORKDIR /app/Backend
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.js"]
