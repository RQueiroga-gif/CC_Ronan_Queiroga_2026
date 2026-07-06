'use strict';

const path    = require('path');
const express = require('express');

const env = require('./src/config/env');
const db  = require('./src/config/db');
const { corsMiddleware, securityHeaders, requestLogger } = require('./src/middleware/security');
const { asyncHandler, sendError } = require('./src/utils/http');
const mountRoutes = require('./src/routes');

const app = express();
const { PORT, NODE_ENV, FRONTEND_DIR, DB_NAME } = env;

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
dbReady.then(() => {
  if (NODE_ENV !== 'test') {
    app.listen(PORT, () => console.log(`Servidor em http://localhost:${PORT}`));
  }
});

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
