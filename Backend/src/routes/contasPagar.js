'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');
const { atualizarTitulo, CONTAS_PAGAR } = require('../services/titulos');

const router = express.Router();

router.get('/api/contas-pagar', requirePerfil(['FINANCEIRO','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`
    SELECT cp.*, (cp.valor - cp.valor_baixado) AS saldo, c.numNfe AS numero_nfe, c.serie, c.modelo,
           f.fornecedor, fp.forma_pagamento
    FROM contas_pagar cp
    JOIN Compras c ON c.idCompra = cp.id_compra
    LEFT JOIN fornecedores f ON f.id_fornecedor = c.codForn
    LEFT JOIN formas_pagamento fp ON fp.id_forma_pagamento = cp.id_forma_pagamento
    ORDER BY cp.vencimento ASC
  `);
  res.json(rows);
}));

// Parcelas são identificadas pela compra que as gerou (contas_pagar.id_compra + número da parcela).
// Baixa / estorno (gestor + motivo) / cancelamento (gestor + motivo) — ver services/titulos.js.
router.put('/api/contas-pagar/:idCompra/:numParcela', requirePerfil(['FINANCEIRO','SUPERVISOR'], 'financeiro:contasPagar'), asyncHandler(async (req, res) => {
  const r = await atualizarTitulo(CONTAS_PAGAR, { idRef: req.params.idCompra, numParcela: req.params.numParcela, body: req.body, req });
  res.json({ ...r, mensagem: 'Parcela atualizada' });
}));

// Título não é excluído: a exclusão apagava a dívida sem deixar rastro. Para anular uma
// parcela use PUT com status CANCELADA e motivo (fica na auditoria).
router.delete('/api/contas-pagar/:idCompra/:numParcela', (req, res) => res.status(405).json({
  error: 'Parcelas não são excluídas — cancele a parcela (status CANCELADA) informando o motivo',
}));

module.exports = router;
