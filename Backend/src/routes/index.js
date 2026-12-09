'use strict';

const { requireAuth } = require('../middleware/auth');
const { apiLimiter } = require('../middleware/rateLimiters');

// Monta os routers na mesma ordem em que as rotas viviam no server.js monolítico:
// rotas públicas de /auth primeiro, depois o gate de autenticação, depois tudo
// que vive sob /api. A ordem importa porque o gate só protege o que é registrado depois dele.
module.exports = function mountRoutes(app) {
  app.use(require('./auth'));

  // Todas as rotas /api exigem auth + rate limit
  app.use('/api', requireAuth, apiLimiter);

  app.use(require('./me'));
  app.use(require('./logs'));
  app.use(require('./localidades'));
  app.use(require('./cadastrosAuxiliares'));

  app.use(require('./funcionarios'));
  app.use(require('./usuarios'));
  app.use(require('./clientes'));
  app.use(require('./fornecedores'));
  app.use(require('./produtos'));

  app.use(require('./nfe'));
  app.use(require('./vendas'));
  app.use(require('./contasPagar'));
  app.use(require('./contasReceber'));
  app.use(require('./baixasTitulo'));

  app.use(require('./estoque'));
  app.use(require('./dashboard'));
  app.use(require('./notificacoes'));
  app.use(require('./metas'));
  app.use(require('./tokens'));

  app.use(require('./orcamentos'));
  app.use(require('./pedidosCompra'));
  app.use(require('./compras'));
  app.use(require('./financeiro'));
  app.use(require('./admin'));
};
