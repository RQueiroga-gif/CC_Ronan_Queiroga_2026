'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { strictLimiter } = require('../middleware/rateLimiters');
const { asyncHandler } = require('../utils/http');

const router = express.Router();

router.get('/api/contas-receber', requirePerfil(['FINANCEIRO','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`
    SELECT cr.*, c.cliente, fp.forma_pagamento
    FROM contas_receber cr
    JOIN vendas v ON v.id_venda = cr.id_venda
    JOIN clientes c ON c.id_cliente = v.id_cliente
    JOIN formas_pagamento fp ON fp.id_forma_pagamento = cr.id_forma_pagamento
    ORDER BY cr.vencimento ASC
  `);
  res.json(rows);
}));

router.put('/api/contas-receber/:idVenda/:numParcela', requirePerfil(['FINANCEIRO','SUPERVISOR'], 'financeiro:contasReceber'), asyncHandler(async (req, res) => {
  const { status, data_recebimento } = req.body;
  const [r] = await db.pool.query(
    'UPDATE contas_receber SET status=?, data_recebimento=? WHERE id_venda=? AND numero_parcela=?',
    [status||'RECEBIDA', data_recebimento||null, req.params.idVenda, req.params.numParcela]
  );
  if (!r.affectedRows) return res.status(404).json({ error: 'Conta a receber não encontrada' });
  res.json({ mensagem: 'Conta a receber atualizada' });
}));
router.delete('/api/contas-receber/:idVenda/:numParcela', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM contas_receber WHERE id_venda=? AND numero_parcela=?', [req.params.idVenda, req.params.numParcela]);
  res.json({ mensagem: 'Conta a receber removida' });
}));

module.exports = router;
