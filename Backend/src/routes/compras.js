'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { asyncHandler } = require('../utils/http');
const { emTransacao } = require('../utils/transacao');
const { auditar } = require('../services/auditoria');
const { Compra, NotaFiscalEletronica, ItemCompra } = require('../models');
const { registrarCompra, confirmarCompra, estornarCompra } = require('../services/compras');
const { exigirMotivo } = require('../config/governanca');

const router = express.Router();

// Leitura restrita a quem trabalha com o módulo (antes qualquer usuário logado lia tudo:
// custos, dados pessoais de clientes, financeiro). Permissões extras também liberam.
const LER_COMPRAS = requirePerfil(['SUPERVISOR','COMPRAS','ESTOQUE','FINANCEIRO'], ['operacoes:compras','financeiro:contasPagar']);
const PERFIS = ['ADMIN', 'SUPERVISOR', 'COMPRAS', 'ESTOQUE'];

router.get('/api/compras', LER_COMPRAS, asyncHandler(async (req, res) => {
  const page  = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await Compra.listar(db.pool, { search: req.query.search || '', page, limit });
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/compras/:id', LER_COMPRAS, asyncHandler(async (req, res) => {
  const compra = await Compra.buscar(db.pool, req.params.id);
  if (!compra) return res.status(404).json({ error: 'Compra não encontrada' });
  res.json(compra);
}));

// Lançamento manual da compra a partir da nota do fornecedor. Fica em RASCUNHO até ser
// confirmada, para nunca mexer no estoque antes de o usuário revisar os itens.
router.post('/api/compras', requirePerfil(PERFIS, 'operacoes:compras'), validate(Compra.schema), asyncHandler(async (req, res) => {
  // Desconto por unidade > valor unitário (custo negativo) e datas inválidas já são barrados
  // pelo schema (ItemCompra.schema / NotaFiscalEletronica.schema).
  const { nota, itens, idCondPagto, observacoes } = req.body;
  const r = await emTransacao((conn) => registrarCompra(conn, {
    nota, itens, idCondPagto, observacoes, idUsuario: req.user.id_usuario,
  }));
  res.status(201).json({ ...r, mensagem: 'Compra registrada como rascunho' });
}));

router.post('/api/compras/:id/confirmar', requirePerfil(PERFIS, 'operacoes:compras'), asyncHandler(async (req, res) => {
  await emTransacao(async (conn) => {
    await confirmarCompra(conn, { idCompra: req.params.id, idUsuario: req.user.id_usuario, user: req.user });
    await auditar(conn, { entidade: 'compras', id_registro: req.params.id, campo: 'status', antes: 'RASCUNHO', depois: 'CONFIRMADA', req });
  });
  res.json({ mensagem: 'Compra confirmada e estoque atualizado' });
}));

router.put('/api/compras/:id/cancelar', requirePerfil(['ADMIN', 'SUPERVISOR', 'COMPRAS'], 'operacoes:compras'), asyncHandler(async (req, res) => {
  const resultado = await emTransacao(async (conn) => {
    const compra = await Compra.travar(conn, req.params.id);
    if (!compra) return 404;
    if (compra.statusCompra !== Compra.STATUS.RASCUNHO) return 409;
    // Motivo obrigatório, como em todo cancelamento do sistema (venda, pedido, parcela).
    const motivo = exigirMotivo(req.body?.motivo, 'cancelar a compra');
    await Compra.atualizarStatus(conn, compra.idCompra, Compra.STATUS.CANCELADA);
    await auditar(conn, { entidade: 'compras', id_registro: compra.idCompra, campo: 'status', antes: compra.statusCompra, depois: 'CANCELADA', motivo, req });
    return 200;
  });
  if (resultado === 404) return res.status(404).json({ error: 'Compra não encontrada' });
  if (resultado === 409) return res.status(409).json({ error: 'Só é possível cancelar compras ainda em rascunho — uma compra confirmada já deu entrada no estoque' });
  res.json({ mensagem: 'Compra cancelada' });
}));

// Estorno de compra CONFIRMADA (devolução ao fornecedor / nota lançada errada): gestor + motivo.
router.post('/api/compras/:id/estornar', requirePerfil(['ADMIN', 'SUPERVISOR'], 'operacoes:compras'), asyncHandler(async (req, res) => {
  const r = await emTransacao((conn) => estornarCompra(conn, { idCompra: req.params.id, motivo: req.body?.motivo, req }));
  res.json({ ...r, mensagem: 'Compra estornada — estoque e contas a pagar desfeitos' });
}));

// Exclui a compra não confirmada e a sua nota (relação 1:1 — a nota não teria mais uso).
router.delete('/api/compras/:id', strictLimiter, requirePerfil(['ADMIN', 'SUPERVISOR']), asyncHandler(async (req, res) => {
  const resultado = await emTransacao(async (conn) => {
    const compra = await Compra.travar(conn, req.params.id);
    if (!compra) return 404;
    if (compra.statusCompra === Compra.STATUS.CONFIRMADA) return 409;
    await auditar(conn, { entidade: 'compras', id_registro: compra.idCompra, campo: 'exclusao', antes: compra, req });
    await Compra.excluir(conn, compra.idCompra);
    await NotaFiscalEletronica.excluir(conn, NotaFiscalEletronica.chaveDe(compra));
    return 200;
  });
  if (resultado === 404) return res.status(404).json({ error: 'Compra não encontrada' });
  if (resultado === 409) return res.status(409).json({ error: 'Compra já confirmada (gerou movimentação de estoque) — não pode ser excluída' });
  res.json({ mensagem: 'Compra removida' });
}));

// Itens de uma compra (útil para conferência da nota).
router.get('/api/compras/:id/itens', LER_COMPRAS, asyncHandler(async (req, res) => {
  res.json(await ItemCompra.listarPorCompra(db.pool, req.params.id));
}));

module.exports = router;
