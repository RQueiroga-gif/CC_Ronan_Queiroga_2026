'use strict';

// Baixas parciais de títulos (contas a pagar e a receber) — ver services/titulos.js.
//   GET  /api/<contas>/:id/:parcela/baixas      histórico de baixas da parcela
//   GET  /api/<contas>/:id/:parcela/encargos    simulação (saldo, juros, multa, desconto)
//   POST /api/<contas>/:id/:parcela/baixas      registra uma baixa (total ou parcial)
//   POST /api/<contas>/baixas/:idBaixa/estorno  estorna uma baixa (gestor + motivo)

const express = require('express');
const { requirePerfil } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');
const { emTransacao } = require('../utils/transacao');
const db = require('../config/db');
const {
  registrarBaixa, estornarBaixa, listarBaixas, simularBaixa, CONTAS_PAGAR, CONTAS_RECEBER,
} = require('../services/titulos');

function rotasDe(router, url, cfg, permissao) {
  const LER = requirePerfil(['FINANCEIRO', 'SUPERVISOR']);
  const ESCREVER = requirePerfil(['FINANCEIRO', 'SUPERVISOR'], permissao);

  router.get(`/api/${url}/:idRef/:numParcela/baixas`, LER, asyncHandler(async (req, res) => {
    res.json(await listarBaixas(db.pool, cfg, req.params.idRef, req.params.numParcela));
  }));

  router.get(`/api/${url}/:idRef/:numParcela/encargos`, LER, asyncHandler(async (req, res) => {
    res.json(await simularBaixa(cfg, {
      idRef: req.params.idRef, numParcela: req.params.numParcela, data: req.query.data, valor: req.query.valor,
    }));
  }));

  router.post(`/api/${url}/:idRef/:numParcela/baixas`, ESCREVER, asyncHandler(async (req, res) => {
    const r = await emTransacao((conn) => registrarBaixa(conn, cfg, {
      idRef: req.params.idRef, numParcela: req.params.numParcela, body: req.body || {}, req,
    }));
    res.status(201).json({ ...r, mensagem: r.status === 'ABERTA' ? 'Baixa parcial registrada' : 'Parcela quitada' });
  }));

  router.post(`/api/${url}/baixas/:idBaixa/estorno`, ESCREVER, asyncHandler(async (req, res) => {
    const r = await emTransacao((conn) => estornarBaixa(conn, cfg, { idBaixa: req.params.idBaixa, motivo: req.body?.motivo, req }));
    res.json({ ...r, mensagem: 'Baixa estornada' });
  }));
}

const router = express.Router();
// "baixas/:idBaixa/estorno" é registrada junto, mas tem 3 segmentos fixos + POST: não colide
// com "/:idRef/:numParcela/baixas" (que termina em "baixas").
rotasDe(router, 'contas-pagar', CONTAS_PAGAR, 'financeiro:contasPagar');
rotasDe(router, 'contas-receber', CONTAS_RECEBER, 'financeiro:contasReceber');

module.exports = router;
