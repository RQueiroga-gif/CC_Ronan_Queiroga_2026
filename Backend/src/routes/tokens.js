'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../config/db');
const { requirePerfil, hashApiToken } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas } = require('../validations/schemas');
const { asyncHandler } = require('../utils/http');

const router = express.Router();

router.get('/api/tokens', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`
    SELECT t.id, t.nome, t.escopo, t.id_usuario, t.ativo, t.ultimo_uso, t.expira_em, t.criado_em,
           u.login AS usuario_login
    FROM api_tokens t
    LEFT JOIN usuarios u ON u.id_usuario = t.id_usuario
    ORDER BY t.criado_em DESC
  `);
  // O valor do token nunca é retornado depois da criação — só o hash fica salvo, e não é reversível.
  res.json(rows);
}));

router.post('/api/tokens', requirePerfil(['ADMIN']), validate(schemas.api_token), asyncHandler(async (req, res) => {
  const { nome, escopo, expira_em } = req.body;
  if (!nome) return res.status(400).json({ error: 'Nome do token é obrigatório' });
  const token = crypto.randomBytes(32).toString('hex');
  // Só o hash SHA-256 é persistido — se o banco vazar, os tokens não são reutilizáveis
  // (o token em si já tem 256 bits de entropia, então SHA-256 simples é adequado aqui,
  // diferente de senha de usuário, que precisa de bcrypt por causa da baixa entropia humana).
  const tokenHash = hashApiToken(token);
  const [r] = await db.pool.query(
    'INSERT INTO api_tokens (nome,token,escopo,id_usuario,expira_em) VALUES (?,?,?,?,?)',
    [nome, tokenHash, escopo || 'LEITURA', req.user.id_usuario || null, expira_em || null]
  );
  // Retorna o token completo UMA VEZ — depois disso só o hash existe, e não é reversível.
  res.status(201).json({ id: r.insertId, token, mensagem: 'Token gerado. Guarde-o agora — não será exibido novamente.' });
}));

router.delete('/api/tokens/:id', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM api_tokens WHERE id=?', [req.params.id]);
  res.json({ mensagem: 'Token revogado' });
}));

module.exports = router;
