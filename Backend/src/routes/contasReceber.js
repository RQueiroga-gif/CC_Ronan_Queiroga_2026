'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');
const { atualizarTitulo, CONTAS_RECEBER } = require('../services/titulos');

const router = express.Router();

router.get('/api/contas-receber', requirePerfil(['FINANCEIRO','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`
    SELECT cr.*, (cr.valor - cr.valor_baixado) AS saldo, c.cliente, fp.forma_pagamento
    FROM contas_receber cr
    JOIN vendas v ON v.id_venda = cr.id_venda
    JOIN clientes c ON c.id_cliente = v.id_cliente
    JOIN formas_pagamento fp ON fp.id_forma_pagamento = cr.id_forma_pagamento
    ORDER BY cr.vencimento ASC
  `);
  res.json(rows);
}));

// Baixa / estorno (gestor + motivo) / cancelamento (gestor + motivo) — ver services/titulos.js.
router.put('/api/contas-receber/:idVenda/:numParcela', requirePerfil(['FINANCEIRO','SUPERVISOR'], 'financeiro:contasReceber'), asyncHandler(async (req, res) => {
  const r = await atualizarTitulo(CONTAS_RECEBER, { idRef: req.params.idVenda, numParcela: req.params.numParcela, body: req.body, req });
  res.json({ ...r, mensagem: 'Parcela atualizada' });
}));

// Título não é excluído: a exclusão apagava a dívida sem deixar rastro. Para anular uma
// parcela use PUT com status CANCELADA e motivo (fica na auditoria).
router.delete('/api/contas-receber/:idVenda/:numParcela', (req, res) => res.status(405).json({
  error: 'Parcelas não são excluídas — cancele a parcela (status CANCELADA) informando o motivo',
}));

module.exports = router;
