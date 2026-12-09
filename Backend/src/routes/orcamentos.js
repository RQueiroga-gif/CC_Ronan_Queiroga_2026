'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas } = require('../validations/schemas');
const { asyncHandler, HttpError, dataLocalISO } = require('../utils/http');
const { emTransacao } = require('../utils/transacao');
const { proximoNumero } = require('../services/parcelas');
const { registrarVenda } = require('../services/vendas');
const { auditar, registrarExclusao } = require('../services/auditoria');
const { verificarAlcadaDesconto } = require('../config/governanca');
const { Produto } = require('../models');

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const router = express.Router();

// Leitura restrita a quem trabalha com o módulo (antes qualquer usuário logado lia tudo:
// custos, dados pessoais de clientes, financeiro). Permissões extras também liberam.
const LER_ORCAMENTOS = requirePerfil(['SUPERVISOR','VENDAS','ATENDENTE'], ['operacoes:orcamentos']);

router.get('/api/orcamentos', LER_ORCAMENTOS, asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const offset = (page - 1) * limit;
  const conds = []; const params = [];
  if (search) {
    conds.push('(c.cliente LIKE ? OR o.numero LIKE ? OR o.status LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const [[{ total }]] = await db.pool.query(
    `SELECT COUNT(*) AS total FROM orcamentos o JOIN clientes c ON c.id_cliente = o.id_cliente ${where}`, params);
  const [rows] = await db.pool.query(
    `SELECT o.*, DATE_FORMAT(o.validade, '%Y-%m-%d') AS validade, c.cliente, f.funcionario AS vendedor
     FROM orcamentos o
     JOIN clientes c ON c.id_cliente = o.id_cliente
     LEFT JOIN funcionarios f ON f.id_funcionario = o.id_funcionario
     ${where} ORDER BY o.id_orcamento DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/orcamentos/:id', LER_ORCAMENTOS, asyncHandler(async (req, res) => {
  const [[orc]] = await db.pool.query(
    `SELECT o.*, DATE_FORMAT(o.validade, '%Y-%m-%d') AS validade, c.cliente FROM orcamentos o JOIN clientes c ON c.id_cliente = o.id_cliente WHERE o.id_orcamento = ?`,
    [req.params.id]
  );
  if (!orc) return res.status(404).json({ error: 'Orçamento não encontrado' });
  const [itens] = await db.pool.query(
    `SELECT io.*, p.produto, p.unidade FROM itens_orcamento io JOIN vw_produtos p ON p.id_produto = io.id_produto WHERE io.id_orcamento = ? ORDER BY io.num_item`,
    [req.params.id]
  );
  res.json({ ...orc, itens });
}));

// O orçamento é uma PROPOSTA de preço: os valores são calculados aqui, a partir do preço de
// venda do banco — antes preco_unitario e valor_total vinham do navegador e eram gravados
// como recebidos, e a conversão em venda herdava esse preço (venda por R$ 1,00 contornando
// a proteção de preço da venda direta). O desconto por item é limitado ao valor do item e
// à alçada de quem cria.
router.post('/api/orcamentos', requirePerfil(['ADMIN','SUPERVISOR','VENDAS','ATENDENTE'], 'operacoes:orcamentos'), validate(schemas.orcamento), asyncHandler(async (req, res) => {
  const { id_cliente, id_funcionario, validade, observacoes, itens } = req.body;
  if (!id_cliente) return res.status(400).json({ error: 'Cliente é obrigatório' });
  if (!itens?.length) return res.status(400).json({ error: 'Orçamento deve ter ao menos um item' });
  if (validade && validade < dataLocalISO())
    return res.status(400).json({ error: 'A validade do orçamento não pode estar no passado' });

  const resultado = await emTransacao(async (conn) => {
    const [[cli]] = await conn.query('SELECT cliente, status FROM clientes WHERE id_cliente = ?', [id_cliente]);
    if (!cli) throw new HttpError(400, 'Cliente não encontrado');
    if (cli.status !== 'ATIVO') throw new HttpError(400, `Cliente "${cli.cliente}" está inativo`);
    const calculados = [];
    let bruto = 0, desconto = 0;
    for (const it of itens) {
      const p = await Produto.buscar(conn, it.id_produto);
      if (!p) throw new HttpError(404, `Produto ${it.id_produto} não encontrado`);
      if (p.status !== 'ATIVO') throw new HttpError(400, `"${p.produto}" está inativo e não pode ser orçado`);
      const preco = parseFloat(p.preco_venda) || 0;
      if (preco <= 0) throw new HttpError(400, `"${p.produto}" está sem preço de venda — defina o preço antes de orçar`);
      const subtotal = preco * parseFloat(it.quantidade);
      const desc = Math.min(Math.max(0, parseFloat(it.valor_desconto || 0)), subtotal);
      bruto += subtotal; desconto += desc;
      calculados.push({ id_produto: it.id_produto, quantidade: it.quantidade, preco_unitario: preco, valor_desconto: desc });
    }
    bruto = round2(bruto); desconto = round2(desconto);
    verificarAlcadaDesconto(req.user, bruto, desconto);

    const numero = await proximoNumero(conn, 'orcamento');
    const [r] = await conn.query(
      `INSERT INTO orcamentos (numero,id_cliente,id_funcionario,validade,valor_bruto,valor_desconto,valor_total,observacoes)
       VALUES (?,?,?,?,?,?,?,?)`,
      [numero, id_cliente, id_funcionario || null, validade || null, bruto, desconto, round2(bruto - desconto), observacoes || null]
    );
    for (let i = 0; i < calculados.length; i++) {
      const it = calculados[i];
      // valor_total do item é coluna calculada pelo banco.
      await conn.query(
        `INSERT INTO itens_orcamento (id_orcamento,num_item,id_produto,quantidade,preco_unitario,valor_desconto)
         VALUES (?,?,?,?,?,?)`,
        [r.insertId, i + 1, it.id_produto, it.quantidade, it.preco_unitario, it.valor_desconto]
      );
    }
    return { id_orcamento: r.insertId, numero, valor_total: round2(bruto - desconto) };
  });
  res.status(201).json({ ...resultado, mensagem: 'Orçamento criado' });
}));

// Transições válidas. CONVERTIDO só pela conversão; RECUSADO/EXPIRADO/CONVERTIDO são finais.
const TRANSICOES_ORCAMENTO = { ABERTO: ['APROVADO', 'RECUSADO', 'EXPIRADO'], APROVADO: ['RECUSADO', 'EXPIRADO'] };

router.put('/api/orcamentos/:id/status', requirePerfil(['ADMIN','SUPERVISOR','VENDAS'], 'operacoes:orcamentos'), asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!['ABERTO','APROVADO','RECUSADO','EXPIRADO'].includes(status))
    return res.status(400).json({ error: 'Status inválido' });
  await emTransacao(async (conn) => {
    const [[orc]] = await conn.query('SELECT status FROM orcamentos WHERE id_orcamento = ? FOR UPDATE', [req.params.id]);
    if (!orc) throw new HttpError(404, 'Orçamento não encontrado');
    if (orc.status === status) return;
    if (!(TRANSICOES_ORCAMENTO[orc.status] || []).includes(status))
      throw new HttpError(400, `Orçamento ${orc.status} não pode passar para ${status}`);
    await conn.query('UPDATE orcamentos SET status=? WHERE id_orcamento=?', [status, req.params.id]);
    await auditar(conn, { entidade: 'orcamentos', id_registro: req.params.id, campo: 'status', antes: orc.status, depois: status, req });
  });
  res.json({ mensagem: 'Status atualizado' });
}));

// Converte em venda pelo MESMO serviço da venda direta (services/vendas.registrarVenda): trava
// e baixa estoque, gera NF-e e parcelas a receber (a prazo) ou registra a forma (à vista), e
// aplica alçada de desconto e limite de crédito. Antes a conversão tinha uma cópia própria
// que não gerava cobrança nenhuma — a mercadoria saía e o dinheiro não entrava em lugar algum.
// O preço combinado no orçamento é mantido; se estiver abaixo do preço atual, a diferença
// conta como desconto na alçada de quem converte.
router.post('/api/orcamentos/:id/converter', requirePerfil(['ADMIN','SUPERVISOR','VENDAS'], 'operacoes:orcamentos'), asyncHandler(async (req, res) => {
  const { id_condicao_pagamento, id_forma_pagamento, id_funcionario } = req.body || {};
  const r = await emTransacao(async (conn) => {
    // Trava o orçamento: duas conversões concorrentes não passam ambas pela checagem de status.
    const [[orc]] = await conn.query('SELECT * FROM orcamentos WHERE id_orcamento = ? FOR UPDATE', [req.params.id]);
    if (!orc) throw new HttpError(404, 'Orçamento não encontrado');
    if (!['ABERTO', 'APROVADO'].includes(orc.status))
      throw new HttpError(400, `Orçamento ${orc.status} não pode ser convertido`);
    const validade = orc.validade ? String(orc.validade).slice(0, 10) : null; // DATE já vem "AAAA-MM-DD"
    if (validade && validade < dataLocalISO())
      throw new HttpError(400, `Orçamento vencido em ${validade.split('-').reverse().join('/')} — gere um novo orçamento`);

    const [itens] = await conn.query('SELECT * FROM itens_orcamento WHERE id_orcamento = ? ORDER BY num_item', [orc.id_orcamento]);
    if (!itens.length) throw new HttpError(400, 'Orçamento sem itens');

    const venda = await registrarVenda(conn, {
      vendaData: {
        id_cliente: orc.id_cliente,
        id_funcionario: orc.id_funcionario || id_funcionario,
        id_condicao_pagamento: id_condicao_pagamento || null,
        id_forma_pagamento: id_forma_pagamento || null,
        observacoes: orc.observacoes,
        info_nfe: `Gerada automaticamente pela conversão do Orçamento #${orc.numero}`,
      },
      itens: itens.map((it) => ({ id_produto: it.id_produto, quantidade: it.quantidade, valor_desconto: it.valor_desconto })),
      precosFixos: new Map(itens.map((it) => [it.id_produto, parseFloat(it.preco_unitario)])),
      user: req.user,
    });
    await conn.query('UPDATE orcamentos SET status=?, id_venda=? WHERE id_orcamento=?', ['CONVERTIDO', venda.id_venda, orc.id_orcamento]);
    await auditar(conn, { entidade: 'orcamentos', id_registro: orc.id_orcamento, campo: 'status', antes: orc.status, depois: 'CONVERTIDO', req });
    return venda;
  });
  res.json({ ...r, mensagem: 'Orçamento convertido em venda com sucesso' });
}));

router.delete('/api/orcamentos/:id', strictLimiter, requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [[orc]] = await db.pool.query('SELECT * FROM orcamentos WHERE id_orcamento=?', [req.params.id]);
  if (!orc) return res.status(404).json({ error: 'Orçamento não encontrado' });
  if (orc.status === 'CONVERTIDO') {
    return res.status(409).json({ error: 'Orçamento já convertido em venda — não é possível excluir' });
  }
  await db.pool.query('DELETE FROM orcamentos WHERE id_orcamento=?', [req.params.id]);
  // Exclusão sem rastro era a única ação destrutiva do módulo fora da auditoria.
  registrarExclusao('orcamentos', req.params.id, orc, req.user.id_usuario, { ip: req.ip });
  res.json({ mensagem: 'Orçamento removido' });
}));

module.exports = router;
