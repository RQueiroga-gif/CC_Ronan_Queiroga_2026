'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas } = require('../validations/schemas');
const { asyncHandler } = require('../utils/http');

const router = express.Router();

router.get('/api/notificacoes', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  const [rows] = await db.pool.query(
    `SELECT * FROM notificacoes
     WHERE (id_usuario_destino IS NULL OR id_usuario_destino = ?)
     ORDER BY criado_em DESC LIMIT 50`,
    [uid]
  );
  res.json(rows);
}));

router.get('/api/notificacoes/nao-lidas', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  const [[{ total }]] = await db.pool.query(
    `SELECT COUNT(*) AS total FROM notificacoes
     WHERE lida = 0 AND (id_usuario_destino IS NULL OR id_usuario_destino = ?)`,
    [uid]
  );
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
  const [r] = await db.pool.query(
    'UPDATE notificacoes SET lida = 1 WHERE id = ? AND (id_usuario_destino IS NULL OR id_usuario_destino = ?)',
    [req.params.id, uid]
  );
  if (!r.affectedRows) return res.status(404).json({ error: 'Notificação não encontrada' });
  res.json({ mensagem: 'Marcada como lida' });
}));

router.put('/api/notificacoes/lidas-todas', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  await db.pool.query(
    'UPDATE notificacoes SET lida = 1 WHERE id_usuario_destino IS NULL OR id_usuario_destino = ?',
    [uid]
  );
  res.json({ mensagem: 'Todas marcadas como lidas' });
}));

router.delete('/api/notificacoes/:id', requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM notificacoes WHERE id = ?', [req.params.id]);
  res.json({ mensagem: 'Notificação removida' });
}));

module.exports = router;
