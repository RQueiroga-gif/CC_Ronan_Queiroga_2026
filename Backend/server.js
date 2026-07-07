'use strict';

const path    = require('path');
const express = require('express');

const env = require('./src/config/env');
const db  = require('./src/config/db');
const { corsMiddleware, securityHeaders, requestLogger, iniciarPodaDeLogs } = require('./src/middleware/security');
const { asyncHandler, sendError } = require('./src/utils/http');
const mountRoutes = require('./src/routes');

const app = express();
const { PORT, NODE_ENV, FRONTEND_DIR, DB_NAME, TRUST_PROXY } = env;

// Atrás de um proxy reverso (nginx/traefik/Docker), sem isto o req.ip é o IP do proxy e o
// rate limit/lockout por IP passa a ser compartilhado por todos os usuários (DoS acidental de
// login). Com trust proxy configurado, o Express resolve X-Forwarded-For de forma confiável.
if (TRUST_PROXY) app.set('trust proxy', TRUST_PROXY);

app.use(corsMiddleware());
app.use(securityHeaders);
app.use(express.json({ limit: '1mb' }));
app.use('/app', express.static(FRONTEND_DIR));

const dbReady = db.initDatabase().catch((err) => {
  console.error('Erro ao inicializar:', err.message);
  if (NODE_ENV !== 'test') process.exit(1);
  throw err;
});

// Em testes (Jest/Supertest), o app é usado diretamente sem precisar escutar uma porta real.
let server;
dbReady.then(() => {
  if (NODE_ENV !== 'test') {
    server = app.listen(PORT, () => console.log(`Servidor em http://localhost:${PORT}`));
    iniciarPodaDeLogs(); // poda periódica dos logs (fora do caminho da request)
  }
});

// Encerramento gracioso: docker stop / Ctrl+C enviam SIGTERM/SIGINT. Sem tratar, o Node morre
// no meio de qualquer transação em curso e derruba conexões (cliente vê ECONNRESET). Aqui o
// servidor para de aceitar novas requisições, deixa as em andamento terminarem e fecha o pool.
let encerrando = false;
async function shutdown(sinal) {
  if (encerrando) return;
  encerrando = true;
  console.log(`${sinal} recebido — encerrando graciosamente...`);
  try {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (db.pool) await db.pool.end();
    process.exit(0);
  } catch (err) {
    console.error('Erro no encerramento:', err.message);
    process.exit(1);
  }
}
if (NODE_ENV !== 'test') {
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
}

app.use(requestLogger);

// ─── ROTAS PÚBLICAS ────────────────────────────────────────────────────────────
app.get('/', (req, res) => res.json({
  mensagem: 'API Kaneko online', versao: '2.0', banco: DB_NAME,
  frontend: `http://localhost:${PORT}/app`,
  timestamp: new Date().toISOString(),
}));
app.get('/app',    (req, res) => res.sendFile(path.join(FRONTEND_DIR, 'Sistema_RQShop.html')));
app.get('/health', asyncHandler(async (req, res) => {
  await db.pool.query('SELECT 1');
  res.json({ status: 'ok', banco: DB_NAME, timestamp: new Date().toISOString() });
}));

mountRoutes(app);

// ─── ERRO HANDLER ──────────────────────────────────────────────────────────────
app.use((err, req, res, _next) => sendError(res, err));

// Exporta para os testes (Jest/Supertest); `node server.js` continua funcionando igual,
// já que o listen() é chamado logo acima, depois que dbReady resolve.
module.exports = { app, dbReady };
