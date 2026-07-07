'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const env = require('../config/env');
const { requirePerfil, MODULOS_EXTRA_VALIDOS, validarPermissoesExtra, requireSenhaConfirmacao } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { validarPoliticaSenha } = require('../validations/senha');
const { asyncHandler, buildUpdate } = require('../utils/http');
const { registrarAuditoria, registrarExclusao } = require('../services/auditoria');

const router = express.Router();

router.get('/api/usuarios', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`
    SELECT u.id_usuario, u.login, u.email_login, u.status, u.ultimo_acesso,
           u.perfil, u.permissoes_extra, u.two_factor_enabled,
           f.funcionario AS nome_funcionario, f.id_cargo
    FROM usuarios u
    LEFT JOIN funcionarios f ON f.id_funcionario = u.id_funcionario
    ORDER BY u.id_usuario DESC
  `);
  res.json(rows);
}));

router.post('/api/usuarios', requirePerfil(['ADMIN']), validate(schemas.usuario), asyncHandler(async (req, res) => {
  const { login, senha, perfil, email_login, id_funcionario, status } = req.body;
  let permissoesExtra;
  try { permissoesExtra = validarPermissoesExtra(req.body.permissoes_extra); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  const hash = await bcrypt.hash(senha, env.BCRYPT_ROUNDS);
  const [r] = await db.pool.query(
    'INSERT INTO usuarios (login,senha_hash,perfil,email_login,id_funcionario,status,permissoes_extra) VALUES (?,?,?,?,?,?,?)',
    [login, hash, perfil, email_login||null, id_funcionario||null, status||'ATIVO', JSON.stringify(permissoesExtra)]
  );
  res.status(201).json({ id_usuario: r.insertId, mensagem: 'Usuário criado' });
}));

router.put('/api/usuarios/:id', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  const { login, senha, perfil, email_login, id_funcionario, status } = req.body;
  if (perfil !== undefined) {
    const PERFIS_VALIDOS = ['ADMIN','SUPERVISOR','FINANCEIRO','ESTOQUE','COMPRAS','VENDAS','ATENDENTE'];
    if (!PERFIS_VALIDOS.includes(perfil)) return res.status(400).json({ error: 'Perfil inválido' });
  }
  const updates = {};
  if (login)          updates.login           = login;
  if (perfil)         updates.perfil          = perfil;
  if (email_login !== undefined) updates.email_login = email_login || null;
  if (id_funcionario !== undefined) updates.id_funcionario = id_funcionario || null;
  if (status)         updates.status          = status;
  if (senha) {
    const erroSenha = validarPoliticaSenha(senha);
    if (erroSenha) return res.status(400).json({ error: erroSenha });
    updates.senha_hash = await bcrypt.hash(senha, env.BCRYPT_ROUNDS);
  }
  const upd = buildUpdate(updates, [...FIELDS.usuario, 'senha_hash']);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  // Perfil, status ou senha mudaram — invalida qualquer token já emitido para esse usuário
  // (sem isso, um usuário rebaixado ou desativado continuava com acesso até o token expirar).
  const revoga = perfil !== undefined || status !== undefined || senha;
  const setFinal = revoga ? `${set}, token_version = token_version + 1` : set;
  const [[antes]] = await db.pool.query('SELECT perfil, status FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  await db.pool.query(`UPDATE usuarios SET ${setFinal} WHERE id_usuario = ?`, [...upd.values, req.params.id]);
  registrarAuditoria('usuarios', req.params.id, antes, { perfil, status }, req.user.id_usuario);
  res.json({ mensagem: 'Usuário atualizado' });
}));

router.delete('/api/usuarios/:id', strictLimiter, requirePerfil(['ADMIN']), requireSenhaConfirmacao, asyncHandler(async (req, res) => {
  const [[antes]] = await db.pool.query(
    'SELECT id_usuario, login, email_login, perfil, status FROM usuarios WHERE id_usuario = ?', [req.params.id]
  );
  if (!antes) return res.status(404).json({ error: 'Usuário não encontrado' });
  await db.pool.query('DELETE FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  registrarExclusao('usuarios', req.params.id, antes, req.user.id_usuario);
  res.json({ mensagem: 'Usuário removido' });
}));

// Concede/revoga módulos extras a um usuário específico, além do que o perfil dele já libera.
router.get('/api/usuarios/:id/permissoes', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query('SELECT permissoes_extra FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Usuário não encontrado' });
  res.json({ permissoes_extra: rows[0].permissoes_extra || [], modulos_disponiveis: MODULOS_EXTRA_VALIDOS });
}));
router.put('/api/usuarios/:id/permissoes', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  let permissoesExtra;
  try { permissoesExtra = validarPermissoesExtra(req.body.permissoes_extra); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  const [[antes]] = await db.pool.query('SELECT permissoes_extra FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  await db.pool.query(
    'UPDATE usuarios SET permissoes_extra = ?, token_version = token_version + 1 WHERE id_usuario = ?',
    [JSON.stringify(permissoesExtra), req.params.id]
  );
  registrarAuditoria(
    'usuarios', req.params.id,
    { permissoes_extra: JSON.stringify(antes?.permissoes_extra || []) },
    { permissoes_extra: JSON.stringify(permissoesExtra) },
    req.user.id_usuario
  );
  res.json({ mensagem: 'Permissões atualizadas', permissoes_extra: permissoesExtra });
}));

// Caso de recuperação: usuário perdeu o dispositivo do autenticador e não consegue mais
// logar — um supervisor desliga o 2FA dele (o próprio usuário reativa depois, se quiser).
router.post('/api/usuarios/:id/2fa/desativar', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  const [[antes]] = await db.pool.query('SELECT two_factor_enabled FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  if (!antes) return res.status(404).json({ error: 'Usuário não encontrado' });
  await db.pool.query(
    'UPDATE usuarios SET two_factor_enabled = FALSE, two_factor_secret = NULL, token_version = token_version + 1 WHERE id_usuario = ?',
    [req.params.id]
  );
  registrarAuditoria(
    'usuarios', req.params.id,
    { two_factor_enabled: String(antes.two_factor_enabled) },
    { two_factor_enabled: 'false' },
    req.user.id_usuario
  );
  res.json({ mensagem: '2FA desativado para este usuário' });
}));

module.exports = router;
