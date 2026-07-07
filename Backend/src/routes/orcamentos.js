'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas } = require('../validations/schemas');
const { asyncHandler } = require('../utils/http');
const { proximoNumero } = require('../services/parcelas');
const { notificarEstoqueCritico } = require('../services/notificacoes');

const router = express.Router();

router.get('/api/orcamentos', asyncHandler(async (req, res) => {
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
    `SELECT o.*, c.cliente, f.funcionario AS vendedor
     FROM orcamentos o
     JOIN clientes c ON c.id_cliente = o.id_cliente
     LEFT JOIN funcionarios f ON f.id_funcionario = o.id_funcionario
     ${where} ORDER BY o.id_orcamento DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/orcamentos/:id', asyncHandler(async (req, res) => {
  const [[orc]] = await db.pool.query(
    `SELECT o.*, c.cliente FROM orcamentos o JOIN clientes c ON c.id_cliente = o.id_cliente WHERE o.id_orcamento = ?`,
    [req.params.id]
  );
  if (!orc) return res.status(404).json({ error: 'Orçamento não encontrado' });
  const [itens] = await db.pool.query(
    `SELECT io.*, p.produto, p.unidade FROM itens_orcamento io JOIN produtos p ON p.id_produto = io.id_produto WHERE io.id_orcamento = ? ORDER BY io.num_item`,
    [req.params.id]
  );
  res.json({ ...orc, itens });
}));

router.post('/api/orcamentos', requirePerfil(['ADMIN','SUPERVISOR','VENDAS','ATENDENTE'], 'operacoes:orcamentos'), validate(schemas.orcamento), asyncHandler(async (req, res) => {
  const { id_cliente, id_funcionario, validade, valor_bruto, valor_desconto, valor_total, observacoes, itens } = req.body;
  if (!id_cliente) return res.status(400).json({ error: 'Cliente é obrigatório' });
  if (!itens?.length) return res.status(400).json({ error: 'Orçamento deve ter ao menos um item' });

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const numero = await proximoNumero(conn, 'orcamento');
    const [r] = await conn.query(
      `INSERT INTO orcamentos (numero,id_cliente,id_funcionario,validade,valor_bruto,valor_desconto,valor_total,observacoes)
       VALUES (?,?,?,?,?,?,?,?)`,
      [numero, id_cliente, id_funcionario || null, validade || null,
       valor_bruto || 0, valor_desconto || 0, valor_total || 0, observacoes || null]
    );
    const id_orcamento = r.insertId;
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      await conn.query(
        `INSERT INTO itens_orcamento (id_orcamento,num_item,id_produto,quantidade,preco_unitario,valor_desconto,valor_total)
         VALUES (?,?,?,?,?,?,?)`,
        [id_orcamento, i + 1, it.id_produto, it.quantidade, it.preco_unitario, it.valor_desconto || 0,
         (parseFloat(it.quantidade) * parseFloat(it.preco_unitario) - parseFloat(it.valor_desconto || 0))]
      );
    }
    await conn.commit();
    res.status(201).json({ id_orcamento, numero, mensagem: 'Orçamento criado' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

router.put('/api/orcamentos/:id/status', requirePerfil(['ADMIN','SUPERVISOR','VENDAS'], 'operacoes:orcamentos'), asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!['ABERTO','APROVADO','RECUSADO','EXPIRADO'].includes(status))
    return res.status(400).json({ error: 'Status inválido' });
  await db.pool.query('UPDATE orcamentos SET status=? WHERE id_orcamento=?', [status, req.params.id]);
  res.json({ mensagem: 'Status atualizado' });
}));

router.post('/api/orcamentos/:id/converter', requirePerfil(['ADMIN','SUPERVISOR','VENDAS'], 'operacoes:orcamentos'), asyncHandler(async (req, res) => {
  const { id_condicao_pagamento } = req.body;
  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    // Trava a linha do orçamento para impedir que duas conversões concorrentes do
    // mesmo orçamento passem ambas pela checagem de status antes de qualquer uma commitar.
    const [[orc]] = await conn.query('SELECT * FROM orcamentos WHERE id_orcamento = ? FOR UPDATE', [req.params.id]);
    if (!orc) { await conn.rollback(); return res.status(404).json({ error: 'Orçamento não encontrado' }); }
    if (orc.status === 'CONVERTIDO') { await conn.rollback(); return res.status(400).json({ error: 'Orçamento já foi convertido' }); }
    if (orc.status === 'RECUSADO')   { await conn.rollback(); return res.status(400).json({ error: 'Não é possível converter orçamento recusado' }); }

    const [itens] = await conn.query('SELECT * FROM itens_orcamento WHERE id_orcamento = ?', [req.params.id]);
    if (!itens.length) { await conn.rollback(); return res.status(400).json({ error: 'Orçamento sem itens' }); }

    // Valida estoque — soma a quantidade por produto antes de checar (ver comentário
    // equivalente em vendas.js: evita vender mais do que existe quando o mesmo produto
    // aparece em duas linhas do orçamento).
    const qtdPorProduto = new Map();
    for (const it of itens) {
      qtdPorProduto.set(it.id_produto, (qtdPorProduto.get(it.id_produto) || 0) + parseFloat(it.quantidade));
    }
    for (const [id_produto, qtdTotal] of qtdPorProduto) {
      const [[p]] = await conn.query('SELECT saldo_atual, produto, estoque_minimo FROM produtos WHERE id_produto = ? FOR UPDATE', [id_produto]);
      if (!p) { await conn.rollback(); return res.status(404).json({ error: `Produto ${id_produto} não encontrado` }); }
      if (parseFloat(p.saldo_atual) < qtdTotal) {
        await conn.rollback();
        return res.status(400).json({ error: `Estoque insuficiente para "${p.produto}". Disponível: ${p.saldo_atual}` });
      }
      await notificarEstoqueCritico(conn, {
        produto: p.produto, saldo_atual: parseFloat(p.saldo_atual) - qtdTotal, estoque_minimo: p.estoque_minimo,
      });
    }
    const [rv] = await conn.query(
      `INSERT INTO vendas (id_cliente,id_funcionario,id_condicao_pagamento,id_usuario,status,valor_bruto,valor_desconto,valor_frete,valor_total,observacoes)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [orc.id_cliente, orc.id_funcionario, id_condicao_pagamento || null, req.user.id_usuario,
       'CONFIRMADA', orc.valor_bruto, orc.valor_desconto, 0, orc.valor_total, orc.observacoes]
    );
    const id_venda = rv.insertId;
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      await conn.query(
        'INSERT INTO itens_venda (id_venda,num_item,id_produto,quantidade,preco_unitario_aplicado,valor_desconto) VALUES (?,?,?,?,?,?)',
        [id_venda, i + 1, it.id_produto, it.quantidade, it.preco_unitario, it.valor_desconto || 0]
      );
      await conn.query(
        'INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_venda,id_usuario) VALUES (?,?,?,?,?,?)',
        [it.id_produto, 'SAIDA', 'VENDA', it.quantidade, id_venda, req.user.id_usuario || null]
      );
    }
    await conn.query('UPDATE orcamentos SET status=?,id_venda=? WHERE id_orcamento=?', ['CONVERTIDO', id_venda, req.params.id]);

    // Gera a NF-e de saída automaticamente, igual ao que acontece em POST /api/vendas —
    // essa rota cria a venda diretamente, sem passar por lá.
    const numero_nfe = await proximoNumero(conn, 'nfe_saida');
    const [rNfe] = await conn.query(
      `INSERT INTO nfe (tipo_operacao,numero,serie,modelo,id_cliente,id_venda,natureza_operacao,
         data_emissao,valor_produtos,valor_desconto,valor_frete,valor_total,status,info_complementar,id_usuario)
       VALUES ('SAIDA',?,1,55,?,?,?,CURDATE(),?,?,0,?,?,?,?)`,
      [numero_nfe, orc.id_cliente, id_venda, 'VENDA', orc.valor_bruto || 0, orc.valor_desconto || 0,
       orc.valor_total || 0, 'AUTORIZADA', `Gerada automaticamente pela conversão do Orçamento #${orc.numero}`,
       req.user.id_usuario || null]
    );
    const id_nfe = rNfe.insertId;
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      await conn.query(
        'INSERT INTO itens_nfe (id_nfe,num_item,id_produto,quantidade,valor_unitario) VALUES (?,?,?,?,?)',
        [id_nfe, i + 1, it.id_produto, it.quantidade, it.preco_unitario]
      );
    }

    await conn.commit();
    res.json({ id_venda, id_nfe, numero_nfe, mensagem: 'Orçamento convertido em venda com sucesso' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

router.delete('/api/orcamentos/:id', strictLimiter, requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [[orc]] = await db.pool.query('SELECT status FROM orcamentos WHERE id_orcamento=?', [req.params.id]);
  if (!orc) return res.status(404).json({ error: 'Orçamento não encontrado' });
  if (orc.status === 'CONVERTIDO') {
    return res.status(409).json({ error: 'Orçamento já convertido em venda — não é possível excluir' });
  }
  await db.pool.query('DELETE FROM orcamentos WHERE id_orcamento=?', [req.params.id]);
  res.json({ mensagem: 'Orçamento removido' });
}));

module.exports = router;
