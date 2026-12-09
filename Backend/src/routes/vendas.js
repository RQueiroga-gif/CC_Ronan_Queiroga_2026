'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas, FIELDS } = require('../validations/schemas');
const { asyncHandler, HttpError, paginatedQuery, csvLinha } = require('../utils/http');
const { emTransacao } = require('../utils/transacao');
const { auditar } = require('../services/auditoria');
const { exigirMotivo } = require('../config/governanca');
const { criarVenda, cancelarVenda, devolverVenda, devolvidoPorItem } = require('../services/vendas');
const { enviarExcel } = require('../utils/excel');

const router = express.Router();

// Leitura restrita a quem trabalha com o módulo (antes qualquer usuário logado lia tudo:
// custos, dados pessoais de clientes, financeiro). Permissões extras também liberam.
const LER_VENDAS = requirePerfil(['ATENDENTE','SUPERVISOR','VENDAS','FINANCEIRO'], ['operacoes:vendas','financeiro:contasReceber']);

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

router.get('/api/vendas', LER_VENDAS, asyncHandler(async (req, res) => {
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

router.get('/api/vendas/:id', LER_VENDAS, asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT v.*, n.numero AS numero_nfe, n.status AS status_nfe
     FROM vendas v LEFT JOIN nfe n ON n.id_venda = v.id_venda
     WHERE v.id_venda = ?`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Venda não encontrada' });
  const [itens] = await db.pool.query(
    'SELECT i.*, p.produto FROM itens_venda i JOIN vw_produtos p ON p.id_produto = i.id_produto WHERE i.id_venda = ?',
    [req.params.id]
  );
  const devolvido = await devolvidoPorItem(db.pool, req.params.id);
  const [devolucoes] = await db.pool.query(
    `SELECT d.*, u.login AS usuario FROM devolucoes_venda d LEFT JOIN usuarios u ON u.id_usuario = d.id_usuario
     WHERE d.id_venda = ? ORDER BY d.id_devolucao`, [req.params.id]);
  res.json({
    ...rows[0],
    itens: itens.map((i) => ({ ...i, quantidade_devolvida: devolvido.get(i.num_item) || 0 })),
    devolucoes,
  });
}));

router.post('/api/vendas', requirePerfil(['ATENDENTE','SUPERVISOR','VENDAS','FINANCEIRO'], 'operacoes:vendas'), validate(schemas.venda), asyncHandler(async (req, res) => {
  // Toda a lógica de negócio (validação de estoque, RECÁLCULO dos valores no servidor,
  // NF-e e parcelas) vive em services/vendas.js — a rota só faz HTTP.
  const { id_venda, id_nfe, numero_nfe, valor_total } = await criarVenda({
    vendaData: req.body.venda, itens: req.body.itens, user: req.user,
  });
  res.status(201).json({ id_venda, id_nfe, numero_nfe, valor_total, mensagem: 'Venda registrada com sucesso' });
}));

// Depois de registrada, a venda NÃO tem valores, cliente, data ou itens editáveis: eles já
// geraram NF-e, parcelas e baixa de estoque, e editar só a linha de `vendas` deixava
// tudo inconsistente (e permitia "vender 1.000, receber, e editar para 100"). Correção de
// venda errada = cancelar (com motivo) e lançar de novo. Aqui só: observações e o avanço
// do status logístico CONFIRMADA → FATURADA → ENTREGUE (nunca para trás, nunca reativar).
const AVANCO_STATUS = { CONFIRMADA: ['FATURADA', 'ENTREGUE'], FATURADA: ['ENTREGUE'] };

router.put('/api/vendas/:id', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const { status, observacoes, ...resto } = req.body;
  if (status === 'CANCELADA')
    return res.status(400).json({ error: 'Use POST /api/vendas/:id/cancelar para cancelar uma venda (estorna estoque e parcelas)' });
  const proibidos = Object.keys(resto).filter((k) => FIELDS.venda.includes(k));
  if (proibidos.length)
    return res.status(400).json({ error: `Venda registrada não pode ter ${proibidos.join(', ')} alterado(s) — cancele e lance novamente` });
  if (status === undefined && observacoes === undefined)
    return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });

  await emTransacao(async (conn) => {
    const [[venda]] = await conn.query('SELECT id_venda, status, observacoes FROM vendas WHERE id_venda = ? FOR UPDATE', [req.params.id]);
    if (!venda) throw new HttpError(404, 'Venda não encontrada');
    if (status !== undefined && status !== venda.status) {
      if (!(AVANCO_STATUS[venda.status] || []).includes(status))
        throw new HttpError(400, `Status não pode passar de ${venda.status} para ${status}`);
      await conn.query('UPDATE vendas SET status = ? WHERE id_venda = ?', [status, venda.id_venda]);
      await auditar(conn, { entidade: 'vendas', id_registro: venda.id_venda, campo: 'status', antes: venda.status, depois: status, req });
    }
    if (observacoes !== undefined && observacoes !== venda.observacoes) {
      await conn.query('UPDATE vendas SET observacoes = ? WHERE id_venda = ?', [observacoes || null, venda.id_venda]);
      await auditar(conn, { entidade: 'vendas', id_registro: venda.id_venda, campo: 'observacoes', antes: venda.observacoes, depois: observacoes, req });
    }
  });
  res.json({ mensagem: 'Venda atualizada' });
}));

// Cancela uma venda: estorna o estoque de cada item (ENTRADA compensatória) e cancela as
// parcelas de contas_receber ainda em aberto e a NF-e. Exige motivo (trilha de auditoria).
router.post('/api/vendas/:id/cancelar', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const motivo = exigirMotivo(req.body?.motivo, 'cancelar a venda');
  const { aviso } = await cancelarVenda({ idVenda: req.params.id, motivo, req });
  res.json({ mensagem: 'Venda cancelada — estoque e parcelas estornados', aviso });
}));

// Devolução (total ou parcial) de itens — estoque volta pelo custo da venda e o valor é abatido
// das parcelas em aberto (o que já foi pago vira reembolso). Ver services/vendas.js.
router.post('/api/vendas/:id/devolucao', requirePerfil(['SUPERVISOR','FINANCEIRO'], 'operacoes:vendas'), asyncHandler(async (req, res) => {
  const r = await devolverVenda({ idVenda: req.params.id, itens: req.body?.itens, motivo: req.body?.motivo, req });
  res.status(201).json({
    ...r,
    mensagem: r.valor_reembolso > 0
      ? `Devolução registrada — devolva ${r.valor_reembolso.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} ao cliente`
      : 'Devolução registrada — valor abatido das parcelas em aberto',
  });
}));

module.exports = router;
