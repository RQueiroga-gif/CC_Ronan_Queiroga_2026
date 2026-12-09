'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas } = require('../validations/schemas');
const { asyncHandler } = require('../utils/http');

const router = express.Router();

// "lida" de cada notificação para QUEM pergunta: direcionada → coluna lida; geral → existe
// registro em notificacoes_lidas para este usuário.
const SELECT_COM_LIDA = `
  SELECT n.id, n.tipo, n.titulo, n.mensagem, n.id_usuario_destino, n.criado_em,
         CASE WHEN n.id_usuario_destino IS NULL THEN (nl.id_usuario IS NOT NULL) ELSE n.lida END AS lida
  FROM notificacoes n
  LEFT JOIN notificacoes_lidas nl ON nl.id_notificacao = n.id AND nl.id_usuario = ?
  WHERE (n.id_usuario_destino IS NULL OR n.id_usuario_destino = ?)`;

router.get('/api/notificacoes', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  const [rows] = await db.pool.query(`${SELECT_COM_LIDA} ORDER BY n.criado_em DESC LIMIT 50`, [uid, uid]);
  res.json(rows.map((r) => ({ ...r, lida: Number(r.lida) ? 1 : 0 })));
}));

router.get('/api/notificacoes/nao-lidas', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  const [[{ total }]] = await db.pool.query(`SELECT COUNT(*) AS total FROM (${SELECT_COM_LIDA}) t WHERE t.lida = 0`, [uid, uid]);
  res.json({ total });
}));

router.post('/api/notificacoes', requirePerfil(['ADMIN','SUPERVISOR']), validate(schemas.notificacao), asyncHandler(async (req, res) => {
  const { tipo, titulo, mensagem, id_usuario_destino } = req.body;
  if (!titulo) return res.status(400).json({ error: 'Título é obrigatório' });
  const [r] = await db.pool.query(
    'INSERT INTO notificacoes (tipo,titulo,mensagem,id_usuario_destino) VALUES (?,?,?,?)',
    [tipo || 'SISTEMA', titulo, mensagem || null, id_usuario_destino || null]
  );
  res.status(201).json({ id: r.insertId, mensagem: 'Notificação criada' });
}));

router.put('/api/notificacoes/:id/lida', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  const [[n]] = await db.pool.query(
    'SELECT id, id_usuario_destino FROM notificacoes WHERE id = ? AND (id_usuario_destino IS NULL OR id_usuario_destino = ?)',
    [req.params.id, uid]
  );
  if (!n) return res.status(404).json({ error: 'Notificação não encontrada' });
  if (n.id_usuario_destino) await db.pool.query('UPDATE notificacoes SET lida = 1 WHERE id = ?', [n.id]);
  else if (uid) await db.pool.query('INSERT IGNORE INTO notificacoes_lidas (id_notificacao, id_usuario) VALUES (?, ?)', [n.id, uid]);
  res.json({ mensagem: 'Marcada como lida' });
}));

router.put('/api/notificacoes/lidas-todas', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  if (uid) {
    await db.pool.query('UPDATE notificacoes SET lida = 1 WHERE id_usuario_destino = ?', [uid]);
    await db.pool.query(
      `INSERT IGNORE INTO notificacoes_lidas (id_notificacao, id_usuario)
       SELECT id, ? FROM notificacoes WHERE id_usuario_destino IS NULL`, [uid]
    );
  }
  res.json({ mensagem: 'Todas marcadas como lidas' });
}));

router.delete('/api/notificacoes/:id', requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM notificacoes WHERE id = ?', [req.params.id]);
  res.json({ mensagem: 'Notificação removida' });
}));

module.exports = router;
