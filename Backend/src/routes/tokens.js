'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../config/db');
const { requirePerfil, hashApiToken } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas } = require('../validations/schemas');
const { asyncHandler } = require('../utils/http');
const { auditar } = require('../services/auditoria');

const router = express.Router();

router.get('/api/tokens', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`
    SELECT t.id, t.nome, t.escopo, t.id_usuario, t.ativo, t.ultimo_uso,
           DATE_FORMAT(t.expira_em, '%Y-%m-%d') AS expira_em, t.criado_em,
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
  // O token herda o perfil do usuário dono. Para uma integração, crie um usuário de serviço
  // com o perfil mínimo necessário e gere o token para ele (id_usuario).
  const idDono = req.body.id_usuario || req.user.id_usuario || null;
  if (req.body.id_usuario) {
    const [[u]] = await db.pool.query('SELECT status FROM usuarios WHERE id_usuario = ?', [req.body.id_usuario]);
    if (!u || u.status !== 'ATIVO') return res.status(400).json({ error: 'Usuário dono do token inexistente ou inativo' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  // Só o hash SHA-256 é persistido — se o banco vazar, os tokens não são reutilizáveis
  // (o token em si já tem 256 bits de entropia, então SHA-256 simples é adequado aqui,
  // diferente de senha de usuário, que precisa de bcrypt por causa da baixa entropia humana).
  const tokenHash = hashApiToken(token);
  const [r] = await db.pool.query(
    'INSERT INTO api_tokens (nome,token,escopo,id_usuario,expira_em) VALUES (?,?,?,?,?)',
    [nome, tokenHash, escopo || 'LEITURA', idDono, expira_em || null]
  );
  await auditar(null, { entidade: 'api_tokens', id_registro: r.insertId, campo: 'criacao', depois: `${nome} [${escopo || 'LEITURA'}] usuário ${idDono ?? 'admin .env'}`, req });
  // Retorna o token completo UMA VEZ — depois disso só o hash existe, e não é reversível.
  res.status(201).json({ id: r.insertId, token, mensagem: 'Token gerado. Guarde-o agora — não será exibido novamente.' });
}));

router.delete('/api/tokens/:id', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  const [[tok]] = await db.pool.query('SELECT nome, escopo, id_usuario FROM api_tokens WHERE id=?', [req.params.id]);
  if (!tok) return res.status(404).json({ error: 'Token não encontrado' });
  await db.pool.query('DELETE FROM api_tokens WHERE id=?', [req.params.id]);
  await auditar(null, { entidade: 'api_tokens', id_registro: req.params.id, campo: 'revogacao', antes: `${tok.nome} [${tok.escopo}]`, req });
  res.json({ mensagem: 'Token revogado' });
}));

module.exports = router;
