'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas } = require('../validations/schemas');
const { asyncHandler } = require('../utils/http');
const { SQL_VENDA_VALIDA } = require('../config/governanca');

const router = express.Router();

async function _calcularProgresso(tipo, inicio, fim) {
  try {
    if (tipo === 'FATURAMENTO') {
      const [[r]] = await db.pool.query(
        `SELECT COALESCE(SUM(valor_total),0) AS valor FROM vendas
         WHERE ${SQL_VENDA_VALIDA()} AND DATE(data_venda) BETWEEN ? AND ?`,
        [inicio, fim]
      );
      return parseFloat(r.valor);
    }
    if (tipo === 'VENDAS') {
      const [[r]] = await db.pool.query(
        `SELECT COUNT(*) AS valor FROM vendas
         WHERE ${SQL_VENDA_VALIDA()} AND DATE(data_venda) BETWEEN ? AND ?`,
        [inicio, fim]
      );
      return parseFloat(r.valor);
    }
    if (tipo === 'CLIENTES_NOVOS') {
      const [[r]] = await db.pool.query(
        `SELECT COUNT(*) AS valor FROM clientes
         WHERE DATE(data_inclusao) BETWEEN ? AND ?`,
        [inicio, fim]
      );
      return parseFloat(r.valor);
    }
    if (tipo === 'ESTOQUE') {
      const [[r]] = await db.pool.query(
        `SELECT COUNT(*) AS valor FROM vw_produtos
         WHERE saldo_atual >= estoque_minimo AND status = 'ATIVO'`
      );
      return parseFloat(r.valor);
    }
  } catch { /* silencioso */ }
  return 0;
}

router.get('/api/metas', asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query('SELECT * FROM metas ORDER BY criado_em DESC');
  const result = await Promise.all(rows.map(async (m) => {
    const valor_atual = await _calcularProgresso(m.tipo, m.periodo_inicio, m.periodo_fim);
    const pct = m.valor_meta > 0 ? Math.min(100, Math.round((valor_atual / m.valor_meta) * 100)) : 0;
    return { ...m, valor_atual, percentual: pct };
  }));
  res.json(result);
}));

router.post('/api/metas', requirePerfil(['ADMIN','SUPERVISOR']), validate(schemas.meta), asyncHandler(async (req, res) => {
  const { titulo, tipo, valor_meta, periodo_inicio, periodo_fim } = req.body;
  if (!titulo || !valor_meta || !periodo_inicio || !periodo_fim)
    return res.status(400).json({ error: 'Título, valor, início e fim são obrigatórios' });
  const [r] = await db.pool.query(
    'INSERT INTO metas (titulo,tipo,valor_meta,periodo_inicio,periodo_fim) VALUES (?,?,?,?,?)',
    [titulo, tipo || 'FATURAMENTO', valor_meta, periodo_inicio, periodo_fim]
  );
  res.status(201).json({ id_meta: r.insertId, mensagem: 'Meta criada' });
}));

router.put('/api/metas/:id', requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  const { titulo, tipo, valor_meta, periodo_inicio, periodo_fim, ativo } = req.body;
  await db.pool.query(
    'UPDATE metas SET titulo=?,tipo=?,valor_meta=?,periodo_inicio=?,periodo_fim=?,ativo=? WHERE id_meta=?',
    [titulo, tipo || 'FATURAMENTO', valor_meta, periodo_inicio, periodo_fim, ativo !== false ? 1 : 0, req.params.id]
  );
  res.json({ mensagem: 'Meta atualizada' });
}));

router.delete('/api/metas/:id', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM metas WHERE id_meta=?', [req.params.id]);
  res.json({ mensagem: 'Meta removida' });
}));

module.exports = router;
