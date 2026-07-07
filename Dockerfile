FROM node:20-alpine
WORKDIR /app

# mysql-client fornece o mysqldump usado pela rota de backup (GET /api/admin/backup);
# wget é usado pelo HEALTHCHECK abaixo (já vem no busybox do alpine, mas deixamos explícito).
RUN apk add --no-cache mysql-client

COPY Backend/package.json Backend/package-lock.json ./Backend/
# --omit=dev: sem devDependencies na imagem final. cache clean reduz o tamanho da camada.
RUN cd Backend && npm ci --omit=dev && npm cache clean --force

COPY Backend ./Backend
COPY Frontend ./Frontend

WORKDIR /app/Backend
ENV NODE_ENV=production
EXPOSE 3000

# Rodar como não-root: qualquer RCE na app fica sem privilégios de root no container.
# O usuário 'node' (uid 1000) já existe na imagem oficial.
USER node

# Distingue "processo vivo" de "app respondendo" — o orquestrador só roteia tráfego quando /health responde.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

CMD ["node", "server.js"]
