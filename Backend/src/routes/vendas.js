'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas, FIELDS } = require('../validations/schemas');
const { asyncHandler, buildUpdate, paginatedQuery, csvLinha } = require('../utils/http');
const { criarVenda, cancelarVenda } = require('../services/vendas');
const { enviarExcel } = require('../utils/excel');

const router = express.Router();

router.get('/api/vendas/export.csv', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT v.*, c.cliente FROM vendas v JOIN clientes c ON c.id_cliente = v.id_cliente ORDER BY v.id_venda`
  );
  const header = Object.keys(rows[0] || {}).join(',') + '\n';
  const csv = rows.map(csvLinha).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="vendas.csv"');
  res.send(header + csv);
}));

router.get('/api/vendas/export.xlsx', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT v.id_venda, v.data_venda, c.cliente, f.funcionario AS vendedor, v.status,
            v.valor_bruto, v.valor_desconto, v.valor_frete, v.valor_total
     FROM vendas v
     JOIN clientes c ON c.id_cliente = v.id_cliente
     LEFT JOIN funcionarios f ON f.id_funcionario = v.id_funcionario
     ORDER BY v.id_venda`
  );
  await enviarExcel(res, 'vendas.xlsx', [
    { header: 'ID', key: 'id_venda' },
    { header: 'Data', key: 'data_venda' },
    { header: 'Cliente', key: 'cliente' },
    { header: 'Vendedor', key: 'vendedor' },
    { header: 'Status', key: 'status' },
    { header: 'Valor Bruto', key: 'valor_bruto' },
    { header: 'Desconto', key: 'valor_desconto' },
    { header: 'Frete', key: 'valor_frete' },
    { header: 'Valor Total', key: 'valor_total' },
  ], rows);
}));

router.get('/api/vendas', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    `vendas v
     JOIN clientes c ON c.id_cliente = v.id_cliente
     LEFT JOIN funcionarios f ON f.id_funcionario = v.id_funcionario`,
    'v.*, c.cliente, f.funcionario',
    ['c.cliente'],
    search, 'v.id_venda DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/vendas/:id', asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT v.*, n.numero AS numero_nfe, n.status AS status_nfe
     FROM vendas v LEFT JOIN nfe n ON n.id_venda = v.id_venda
     WHERE v.id_venda = ?`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Venda não encontrada' });
  const [itens] = await db.pool.query(
    'SELECT i.*, p.produto FROM itens_venda i JOIN produtos p ON p.id_produto = i.id_produto WHERE i.id_venda = ?',
    [req.params.id]
  );
  res.json({ ...rows[0], itens });
}));

router.post('/api/vendas', requirePerfil(['ATENDENTE','SUPERVISOR','VENDAS','FINANCEIRO'], 'operacoes:vendas'), validate(schemas.venda), asyncHandler(async (req, res) => {
  // Toda a lógica de negócio (validação de estoque, RECÁLCULO dos valores no servidor,
  // NF-e, parcelas e caixa) vive em services/vendas.js — a rota só faz HTTP.
  const { id_venda, id_nfe, numero_nfe, valor_total, aviso_caixa } = await criarVenda({
    vendaData: req.body.venda, itens: req.body.itens, usuarioId: req.user.id_usuario,
  });
  res.status(201).json({ id_venda, id_nfe, numero_nfe, valor_total, mensagem: 'Venda registrada com sucesso', aviso_caixa });
}));

router.put('/api/vendas/:id', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  if (req.body.status === 'CANCELADA') {
    return res.status(400).json({ error: 'Use POST /api/vendas/:id/cancelar para cancelar uma venda (estorna estoque e parcelas)' });
  }
  const upd = buildUpdate(req.body, FIELDS.venda);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE vendas SET ${set} WHERE id_venda = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Venda atualizada' });
}));

// Cancela uma venda: estorna o estoque de cada item (ENTRADA compensatória),
// cancela as parcelas de contas_receber ainda em aberto e, se a venda tinha gerado
// uma entrada de caixa (venda à vista), lança a saída compensatória no caixa
// ATUALMENTE aberto — nunca no caixa original, que pode já estar fechado/conferido.
router.post('/api/vendas/:id/cancelar', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const { aviso_caixa } = await cancelarVenda({ idVenda: req.params.id, usuarioId: req.user.id_usuario });
  res.json({ mensagem: 'Venda cancelada — estoque e parcelas estornados', aviso_caixa });
}));

module.exports = router;
