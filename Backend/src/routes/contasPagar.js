'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { strictLimiter } = require('../middleware/rateLimiters');
const { asyncHandler } = require('../utils/http');

const router = express.Router();

router.get('/api/contas-pagar', requirePerfil(['FINANCEIRO','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`
    SELECT cp.*, n.numero AS numero_nfe, n.serie,
           f.fornecedor, fp.forma_pagamento
    FROM contas_pagar cp
    LEFT JOIN nfe n ON n.id_nfe = cp.id_nfe
    LEFT JOIN fornecedores f ON f.id_fornecedor = n.id_fornecedor
    LEFT JOIN formas_pagamento fp ON fp.id_forma_pagamento = cp.id_forma_pagamento
    ORDER BY cp.vencimento ASC
  `);
  res.json(rows);
}));

router.put('/api/contas-pagar/:idNfe/:numParcela', requirePerfil(['FINANCEIRO','SUPERVISOR'], 'financeiro:contasPagar'), asyncHandler(async (req, res) => {
  const { status, data_pagamento } = req.body;
  const [r] = await db.pool.query(
    'UPDATE contas_pagar SET status=?, data_pagamento=? WHERE id_nfe=? AND numero_parcela=?',
    [status||'PAGA', data_pagamento||null, req.params.idNfe, req.params.numParcela]
  );
  if (!r.affectedRows) return res.status(404).json({ error: 'Conta a pagar não encontrada' });
  res.json({ mensagem: 'Conta a pagar atualizada' });
}));
router.delete('/api/contas-pagar/:idNfe/:numParcela', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM contas_pagar WHERE id_nfe=? AND numero_parcela=?', [req.params.idNfe, req.params.numParcela]);
  res.json({ mensagem: 'Conta a pagar removida' });
}));

module.exports = router;
