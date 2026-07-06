'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas } = require('../validations/schemas');
const { asyncHandler } = require('../utils/http');
const { proximoNumero, gerarParcelas } = require('../services/parcelas');

const router = express.Router();

router.get('/api/pedidos-compra', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const offset = (page - 1) * limit;
  const conds = []; const params = [];
  if (search) {
    conds.push('(f.fornecedor LIKE ? OR pc.numero LIKE ? OR pc.status LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const [[{ total }]] = await db.pool.query(
    `SELECT COUNT(*) AS total FROM pedidos_compra pc JOIN fornecedores f ON f.id_fornecedor = pc.id_fornecedor ${where}`, params);
  const [rows] = await db.pool.query(
    `SELECT pc.*, f.fornecedor
     FROM pedidos_compra pc
     JOIN fornecedores f ON f.id_fornecedor = pc.id_fornecedor
     ${where} ORDER BY pc.id_pedido DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/pedidos-compra/:id', asyncHandler(async (req, res) => {
  const [[pc]] = await db.pool.query(
    `SELECT pc.*, f.fornecedor FROM pedidos_compra pc JOIN fornecedores f ON f.id_fornecedor = pc.id_fornecedor WHERE pc.id_pedido = ?`,
    [req.params.id]
  );
  if (!pc) return res.status(404).json({ error: 'Pedido não encontrado' });
  const [itens] = await db.pool.query(
    `SELECT ipc.*, p.produto, p.unidade FROM itens_pedido_compra ipc JOIN produtos p ON p.id_produto = ipc.id_produto WHERE ipc.id_pedido = ? ORDER BY ipc.num_item`,
    [req.params.id]
  );
  res.json({ ...pc, itens });
}));

router.post('/api/pedidos-compra', requirePerfil(['ADMIN','SUPERVISOR','COMPRAS'], 'operacoes:pedidosCompra'), validate(schemas.pedido_compra), asyncHandler(async (req, res) => {
  const { id_fornecedor, id_funcionario, id_condicao_pagamento, data_prevista, observacoes, itens } = req.body;
  if (!id_fornecedor) return res.status(400).json({ error: 'Fornecedor é obrigatório' });
  if (!itens?.length) return res.status(400).json({ error: 'Pedido deve ter ao menos um item' });

  const valor_total = itens.reduce((s, it) => s + (parseFloat(it.quantidade) * parseFloat(it.preco_unitario)), 0);

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const numero = await proximoNumero(conn, 'pedido_compra');
    const [r] = await conn.query(
      'INSERT INTO pedidos_compra (numero,id_fornecedor,id_funcionario,id_condicao_pagamento,data_prevista,valor_total,observacoes) VALUES (?,?,?,?,?,?,?)',
      [numero, id_fornecedor, id_funcionario || null, id_condicao_pagamento || null, data_prevista || null, valor_total, observacoes || null]
    );
    const id_pedido = r.insertId;
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      await conn.query(
        'INSERT INTO itens_pedido_compra (id_pedido,num_item,id_produto,quantidade,preco_unitario,valor_total) VALUES (?,?,?,?,?,?)',
        [id_pedido, i + 1, it.id_produto, it.quantidade, it.preco_unitario,
         parseFloat(it.quantidade) * parseFloat(it.preco_unitario)]
      );
    }
    await conn.commit();
    res.status(201).json({ id_pedido, numero, mensagem: 'Pedido de compra criado' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

router.put('/api/pedidos-compra/:id/status', requirePerfil(['ADMIN','SUPERVISOR','COMPRAS'], 'operacoes:pedidosCompra'), asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!['RASCUNHO','ENVIADO','PARCIAL','RECEBIDO','CANCELADO'].includes(status))
    return res.status(400).json({ error: 'Status inválido' });
  await db.pool.query('UPDATE pedidos_compra SET status=? WHERE id_pedido=?', [status, req.params.id]);
  res.json({ mensagem: 'Status atualizado' });
}));

router.post('/api/pedidos-compra/:id/receber', requirePerfil(['ADMIN','SUPERVISOR','COMPRAS','ESTOQUE'], 'operacoes:pedidosCompra'), validate(schemas.pedido_compra_receber), asyncHandler(async (req, res) => {
  const { recebimentos } = req.body; // [{ id_item, qtd_recebida }]
  if (!recebimentos?.length) return res.status(400).json({ error: 'Informe os recebimentos' });

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    // Trava a linha do pedido para evitar que duas chamadas concorrentes de /receber
    // passem ambas pela checagem de status antes de qualquer uma commitar.
    const [[pc]] = await conn.query('SELECT * FROM pedidos_compra WHERE id_pedido=? FOR UPDATE', [req.params.id]);
    if (!pc) { await conn.rollback(); return res.status(404).json({ error: 'Pedido não encontrado' }); }
    if (pc.status === 'RECEBIDO') { await conn.rollback(); return res.status(400).json({ error: 'Pedido já foi totalmente recebido' }); }
    if (pc.status === 'CANCELADO') { await conn.rollback(); return res.status(400).json({ error: 'Pedido cancelado não pode ser recebido' }); }

    for (const rec of recebimentos) {
      if (!rec.qtd_recebida || parseFloat(rec.qtd_recebida) <= 0) continue;
      // FOR UPDATE trava o item durante o cálculo de qtd_recebida, evitando "lost update"
      // quando dois recebimentos do mesmo pedido chegam quase ao mesmo tempo.
      const [[item]] = await conn.query('SELECT * FROM itens_pedido_compra WHERE id=? AND id_pedido=? FOR UPDATE', [rec.id_item, req.params.id]);
      if (!item) continue;
      const restante = parseFloat(item.quantidade) - parseFloat(item.qtd_recebida);
      if (restante <= 0) continue;
      // Nunca recebe mais do que o que ainda falta do item (evita estoque inflado além do pedido).
      const qtdRecebendo = Math.min(parseFloat(rec.qtd_recebida), restante);
      const novaQtdRec = parseFloat(item.qtd_recebida) + qtdRecebendo;
      await conn.query('UPDATE itens_pedido_compra SET qtd_recebida=? WHERE id=?', [novaQtdRec, item.id]);
      await conn.query(
        'INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_usuario) VALUES (?,?,?,?,?)',
        [item.id_produto, 'ENTRADA', 'COMPRA', qtdRecebendo, req.user.id_usuario || null]
      );
    }
    // Verifica se todos os itens foram totalmente recebidos
    const [itensPc] = await conn.query('SELECT * FROM itens_pedido_compra WHERE id_pedido=?', [req.params.id]);
    const todosRecebidos = itensPc.every(it => parseFloat(it.qtd_recebida) >= parseFloat(it.quantidade));
    const algumRecebido  = itensPc.some(it => parseFloat(it.qtd_recebida) > 0);
    const novoStatus = todosRecebidos ? 'RECEBIDO' : (algumRecebido ? 'PARCIAL' : pc.status);
    await conn.query('UPDATE pedidos_compra SET status=? WHERE id_pedido=?', [novoStatus, req.params.id]);

    let id_nfe = null;
    // Ao completar o recebimento, gera a NF-e de entrada correspondente e as parcelas
    // de Contas a Pagar — antes disso, Pedido de Compra e Contas a Pagar não tinham
    // nenhuma ligação, e a tela de Contas a Pagar nunca era populada no uso normal.
    if (novoStatus === 'RECEBIDO') {
      const [rNfe] = await conn.query(
        `INSERT INTO nfe (tipo_operacao,numero,serie,modelo,id_fornecedor,natureza_operacao,
           data_emissao,valor_produtos,valor_total,status,info_complementar,id_usuario)
         VALUES ('ENTRADA',?,1,55,?,?,CURDATE(),?,?,?,?,?)`,
        [pc.numero, pc.id_fornecedor, 'COMPRA', pc.valor_total, pc.valor_total,
         'AUTORIZADA', `Gerada automaticamente pelo recebimento do Pedido de Compra #${pc.numero}`,
         req.user.id_usuario || null]
      );
      id_nfe = rNfe.insertId;
      for (let i = 0; i < itensPc.length; i++) {
        const it = itensPc[i];
        await conn.query(
          'INSERT INTO itens_nfe (id_nfe,num_item,id_produto,quantidade,valor_unitario) VALUES (?,?,?,?,?)',
          [id_nfe, i + 1, it.id_produto, it.quantidade, it.preco_unitario]
        );
      }
      if (pc.id_condicao_pagamento) {
        await gerarParcelas(conn, {
          tabela: 'contas_pagar', colunaRef: 'id_nfe', idRef: id_nfe,
          id_condicao_pagamento: pc.id_condicao_pagamento, valor_total: pc.valor_total,
        });
      }
    }

    await conn.commit();
    res.json({ mensagem: 'Recebimento registrado', status: novoStatus, id_nfe });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

router.delete('/api/pedidos-compra/:id', strictLimiter, requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [[{ recebido }]] = await db.pool.query(
    `SELECT COUNT(*) AS recebido FROM itens_pedido_compra WHERE id_pedido = ? AND qtd_recebida > 0`,
    [req.params.id]
  );
  if (recebido > 0) {
    return res.status(409).json({ error: 'Pedido já teve recebimento (total ou parcial) — cancele o pedido em vez de excluir' });
  }
  await db.pool.query('DELETE FROM pedidos_compra WHERE id_pedido=?', [req.params.id]);
  res.json({ mensagem: 'Pedido removido' });
}));

module.exports = router;
