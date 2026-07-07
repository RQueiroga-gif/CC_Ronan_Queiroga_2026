'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas } = require('../validations/schemas');
const { asyncHandler } = require('../utils/http');
const { notificarEstoqueCritico } = require('../services/notificacoes');

const router = express.Router();

router.get('/api/estoque', asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`
    SELECT p.id_produto, p.produto, p.unidade, p.saldo_atual, p.estoque_minimo,
           p.preco_venda, p.custo_medio, p.status,
           m.marca, g.grupo
    FROM produtos p
    LEFT JOIN marcas m ON m.id_marca = p.id_marca
    LEFT JOIN grupos g ON g.id_grupo = p.id_grupo
    WHERE p.status = 'ATIVO'
    ORDER BY p.saldo_atual ASC
  `);
  res.json(rows);
}));

router.get('/api/estoque/movimentos-recentes', asyncHandler(async (req, res) => {
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '10', 10)));
  const [rows] = await db.pool.query(
    `SELECT m.id_movimento, m.tipo_movimento, m.quantidade, m.origem, m.data_inclusao, p.produto
     FROM movimentacao_estoque m
     JOIN produtos p ON p.id_produto = m.id_produto
     ORDER BY m.data_inclusao DESC LIMIT ?`,
    [limit]
  );
  res.json(rows);
}));

router.get('/api/estoque/:id/movimentos', asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    'SELECT * FROM movimentacao_estoque WHERE id_produto = ? ORDER BY data_inclusao DESC LIMIT 100',
    [req.params.id]
  );
  res.json(rows);
}));

router.post('/api/estoque/ajuste', requirePerfil(['ESTOQUE','SUPERVISOR'], 'operacoes:estoque'), validate(schemas.estoque_ajuste), asyncHandler(async (req, res) => {
  const { id_produto, quantidade, tipo_movimento, custo_unitario } = req.body;
  if (!id_produto || !quantidade || !tipo_movimento)
    return res.status(400).json({ error: 'id_produto, quantidade e tipo_movimento são obrigatórios' });

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const [prodRows] = await conn.query('SELECT produto, saldo_atual, estoque_minimo FROM produtos WHERE id_produto = ? FOR UPDATE', [id_produto]);
    if (!prodRows.length) { await conn.rollback(); return res.status(404).json({ error: 'Produto não encontrado' }); }

    const delta = tipo_movimento === 'SAIDA' ? -Math.abs(quantidade) : Math.abs(quantidade);
    const novoSaldo = parseFloat(prodRows[0].saldo_atual) + delta;
    if (novoSaldo < 0) { await conn.rollback(); return res.status(400).json({ error: 'Ajuste resultaria em estoque negativo' }); }

    // O trigger trg_mov_estoque_ai atualiza saldo_atual automaticamente
    await conn.query(
      `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,custo_unitario,id_usuario)
       VALUES (?,?,?,?,?,?)`,
      [id_produto, tipo_movimento, 'AJUSTE', Math.abs(quantidade), custo_unitario||null, req.user.id_usuario||null]
    );
    await notificarEstoqueCritico(conn, {
      produto: prodRows[0].produto, saldo_atual: novoSaldo, estoque_minimo: prodRows[0].estoque_minimo,
    });
    await conn.commit();
    res.json({ mensagem: 'Ajuste realizado', saldo_apos: novoSaldo });
  } catch (err) {
    await conn.rollback(); throw err;
  } finally {
    conn.release();
  }
}));

module.exports = router;
