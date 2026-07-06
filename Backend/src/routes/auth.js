'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { authenticator } = require('otplib');
const QRCode = require('qrcode');
const env = require('../config/env');
const db = require('../config/db');
const { enviarEmail } = require('../config/mailer');
const { loginLimiter, authActionLimiter } = require('../middleware/rateLimiters');
const { requireAuth, hashApiToken } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');
const { logEvent } = require('../utils/logs');
const { montarRespostaLogin } = require('../services/authSession');

const { ADMIN_LOGIN, JWT_SECRET, JWT_EXPIRES_IN, FRONTEND_URL } = env;

const router = express.Router();

// Lockout por conta: complementa o loginLimiter (que só limita por IP e não impede
// um atacante que rotaciona IPs contra a mesma conta).
const MAX_TENTATIVAS_LOGIN = 5;
const BLOQUEIO_MINUTOS = 15;

// ─── LOGIN ─────────────────────────────────────────────────────────────────────
router.post('/auth/login', loginLimiter, asyncHandler(async (req, res) => {
  const { login, senha } = req.body;
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() ?? req.ip ?? null;
  if (!login || !senha) return res.status(400).json({ error: 'Login e senha são obrigatórios' });

  // Super-admin (env)
  if (login === ADMIN_LOGIN) {
    const ok = await bcrypt.compare(senha, db.ADMIN_HASH);
    if (ok) {
      const token = jwt.sign({ login, perfil: 'ADMIN' }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
      logEvent('AUTH', 'INFO', { metodo: 'POST', rota: '/auth/login', status_code: 200, usuario: login, ip });
      return res.json({ token, user: { login, perfil: 'ADMIN' } });
    }
    logEvent('AUTH', 'WARN', { metodo: 'POST', rota: '/auth/login', status_code: 401, usuario: login, ip, mensagem: 'Senha incorreta (admin)' });
    return res.status(401).json({ error: 'Login ou senha inválidos' });
  }

  // Usuário normal — perfil é coluna direta na tabela usuarios
  const [rows] = await db.pool.query(`
    SELECT u.id_usuario, u.login, u.senha_hash, u.email_login, u.status,
           u.perfil, u.permissoes_extra, u.token_version, u.two_factor_enabled,
           u.tentativas_login, u.bloqueado_ate,
           f.funcionario AS nome
    FROM usuarios u
    LEFT JOIN funcionarios f ON f.id_funcionario = u.id_funcionario
    WHERE u.login = ? AND u.status = 'ATIVO'
  `, [login]);

  if (!rows.length) {
    logEvent('AUTH', 'WARN', { metodo: 'POST', rota: '/auth/login', status_code: 401, usuario: login, ip, mensagem: 'Usuário não encontrado' });
    return res.status(401).json({ error: 'Login ou senha inválidos' });
  }

  const u = rows[0];

  if (u.bloqueado_ate && new Date(u.bloqueado_ate) > new Date()) {
    logEvent('AUTH', 'WARN', { metodo: 'POST', rota: '/auth/login', status_code: 423, usuario: login, ip, mensagem: 'Conta bloqueada por excesso de tentativas' });
    return res.status(423).json({ error: `Conta bloqueada temporariamente por excesso de tentativas. Tente novamente após ${new Date(u.bloqueado_ate).toLocaleTimeString('pt-BR')}.` });
  }

  const ok = await bcrypt.compare(senha, u.senha_hash);
  if (!ok) {
    const tentativas = u.tentativas_login + 1;
    const bloquear = tentativas >= MAX_TENTATIVAS_LOGIN;
    await db.pool.query(
      `UPDATE usuarios SET tentativas_login = ?, bloqueado_ate = ? WHERE id_usuario = ?`,
      [bloquear ? 0 : tentativas, bloquear ? new Date(Date.now() + BLOQUEIO_MINUTOS * 60 * 1000) : null, u.id_usuario]
    );
    logEvent('AUTH', 'WARN', { metodo: 'POST', rota: '/auth/login', status_code: 401, usuario: login, ip, mensagem: bloquear ? 'Senha incorreta — conta bloqueada' : 'Senha incorreta' });
    if (bloquear) {
      return res.status(423).json({ error: `Muitas tentativas incorretas. Conta bloqueada por ${BLOQUEIO_MINUTOS} minutos.` });
    }
    return res.status(401).json({ error: 'Login ou senha inválidos' });
  }

  await db.pool.query('UPDATE usuarios SET ultimo_acesso = NOW(), tentativas_login = 0, bloqueado_ate = NULL WHERE id_usuario = ?', [u.id_usuario]);

  // Senha confirmada, mas se o usuário tem 2FA ativo ainda falta o código do app autenticador —
  // não emite o token de sessão real ainda, só um token efêmero (5min) que só serve pra trocar
  // pelo token de verdade em /auth/login/2fa depois do código confirmado.
  if (u.two_factor_enabled) {
    const tempToken = jwt.sign({ id_usuario: u.id_usuario, pending2FA: true }, JWT_SECRET, { expiresIn: '5m' });
    logEvent('AUTH', 'INFO', { metodo: 'POST', rota: '/auth/login', status_code: 200, usuario: login, ip, mensagem: 'Aguardando código 2FA' });
    return res.json({ requiresTwoFactor: true, tempToken });
  }

  logEvent('AUTH', 'INFO', { metodo: 'POST', rota: '/auth/login', status_code: 200, usuario: login, ip });
  res.json(montarRespostaLogin(u));
}));

router.post('/auth/login/2fa', loginLimiter, asyncHandler(async (req, res) => {
  const { tempToken, code } = req.body;
  if (!tempToken || !code) return res.status(400).json({ error: 'tempToken e code são obrigatórios' });

  let payload;
  try {
    payload = jwt.verify(tempToken, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Sessão de login expirada — faça login novamente' });
  }
  if (!payload.pending2FA) return res.status(400).json({ error: 'Token inválido para esta operação' });

  const [rows] = await db.pool.query(`
    SELECT u.id_usuario, u.login, u.status, u.perfil, u.permissoes_extra, u.token_version,
           u.two_factor_enabled, u.two_factor_secret, f.funcionario AS nome
    FROM usuarios u
    LEFT JOIN funcionarios f ON f.id_funcionario = u.id_funcionario
    WHERE u.id_usuario = ?
  `, [payload.id_usuario]);
  const u = rows[0];
  if (!u || u.status !== 'ATIVO' || !u.two_factor_enabled) {
    return res.status(401).json({ error: 'Sessão de login expirada — faça login novamente' });
  }
  if (!authenticator.check(String(code), u.two_factor_secret)) {
    logEvent('AUTH', 'WARN', { metodo: 'POST', rota: '/auth/login/2fa', status_code: 401, usuario: u.login, mensagem: 'Código 2FA incorreto' });
    return res.status(401).json({ error: 'Código incorreto' });
  }

  await db.pool.query('UPDATE usuarios SET ultimo_acesso = NOW() WHERE id_usuario = ?', [u.id_usuario]);
  logEvent('AUTH', 'INFO', { metodo: 'POST', rota: '/auth/login/2fa', status_code: 200, usuario: u.login });
  res.json(montarRespostaLogin(u));
}));

router.get('/auth/profile', requireAuth, (req, res) => res.json({ user: req.user }));

router.put('/auth/senha', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  const { senha_atual, nova_senha } = req.body;
  if (!senha_atual || !nova_senha)
    return res.status(400).json({ error: 'Informe a senha atual e a nova senha' });
  if (nova_senha.length < 8)
    return res.status(400).json({ error: 'Nova senha deve ter ao menos 8 caracteres' });
  if (!/[A-Za-z]/.test(nova_senha) || !/[0-9]/.test(nova_senha))
    return res.status(400).json({ error: 'Nova senha deve conter letras e números' });
  if (req.user.login === ADMIN_LOGIN)
    return res.status(400).json({ error: 'Senha do admin deve ser alterada no arquivo .env' });
  const [rows] = await db.pool.query('SELECT senha_hash FROM usuarios WHERE id_usuario = ?', [req.user.id_usuario]);
  if (!rows.length) return res.status(404).json({ error: 'Usuário não encontrado' });
  const ok = await bcrypt.compare(senha_atual, rows[0].senha_hash);
  if (!ok) return res.status(401).json({ error: 'Senha atual incorreta' });
  const hash = await bcrypt.hash(nova_senha, 10);
  // Bump no token_version invalida o token atual — o cliente precisa logar de novo com a nova senha.
  await db.pool.query(
    'UPDATE usuarios SET senha_hash = ?, token_version = token_version + 1 WHERE id_usuario = ?',
    [hash, req.user.id_usuario]
  );
  res.json({ mensagem: 'Senha alterada com sucesso', reautenticar: true });
}));

router.post('/auth/esqueci-senha', loginLimiter, asyncHandler(async (req, res) => {
  const { login } = req.body;
  const respostaGenerica = { mensagem: 'Se o login existir, enviamos um e-mail com instruções para redefinir a senha.' };
  if (!login) return res.status(400).json({ error: 'Informe o login' });

  const [[u]] = await db.pool.query(
    "SELECT id_usuario, email_login FROM usuarios WHERE login = ? AND status = 'ATIVO'", [login]
  );
  // Não revela se o login existe ou não (evita enumeração de contas) — sempre responde igual.
  if (!u || !u.email_login) return res.json(respostaGenerica);

  const tokenBruto = crypto.randomBytes(32).toString('hex');
  const expira = new Date(Date.now() + 60 * 60 * 1000); // 1 hora
  await db.pool.query(
    'UPDATE usuarios SET reset_token = ?, reset_token_expira = ? WHERE id_usuario = ?',
    [hashApiToken(tokenBruto), expira, u.id_usuario]
  );
  const link = `${FRONTEND_URL}/Sistema_RQShop.html?resetToken=${tokenBruto}`;
  await enviarEmail({
    to: u.email_login,
    subject: 'RQShop — Redefinição de senha',
    html: `<p>Clique no link abaixo para definir uma nova senha (válido por 1 hora):</p><p><a href="${link}">${link}</a></p><p>Se você não pediu isso, ignore este e-mail.</p>`,
  });
  res.json(respostaGenerica);
}));

router.post('/auth/resetar-senha', loginLimiter, asyncHandler(async (req, res) => {
  const { token, nova_senha } = req.body;
  if (!token || !nova_senha) return res.status(400).json({ error: 'Token e nova senha são obrigatórios' });
  if (nova_senha.length < 8) return res.status(400).json({ error: 'Nova senha deve ter ao menos 8 caracteres' });
  if (!/[A-Za-z]/.test(nova_senha) || !/[0-9]/.test(nova_senha))
    return res.status(400).json({ error: 'Nova senha deve conter letras e números' });

  const [[u]] = await db.pool.query(
    'SELECT id_usuario FROM usuarios WHERE reset_token = ? AND reset_token_expira >= NOW()',
    [hashApiToken(token)]
  );
  if (!u) return res.status(400).json({ error: 'Link inválido ou expirado — solicite a redefinição novamente' });

  const hash = await bcrypt.hash(nova_senha, 10);
  await db.pool.query(
    `UPDATE usuarios SET senha_hash = ?, token_version = token_version + 1,
       reset_token = NULL, reset_token_expira = NULL WHERE id_usuario = ?`,
    [hash, u.id_usuario]
  );
  res.json({ mensagem: 'Senha redefinida com sucesso. Faça login com a nova senha.' });
}));

router.post('/auth/refresh', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  const { id_usuario, login, perfil, permissoesExtra, tv } = req.user;
  const token = jwt.sign({ id_usuario, login, perfil, permissoesExtra, tv }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
  res.json({ token });
}));

// ─── 2FA (TOTP) — opt-in por usuário, não se aplica ao super-admin do .env ────
// Fluxo: setup gera o secret (ainda desativado) + QR code; confirmar valida o primeiro
// código digitado e só então liga two_factor_enabled; a partir daí o login passa a exigir
// o código a cada vez (ver /auth/login e /auth/login/2fa acima).
router.post('/auth/2fa/setup', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  if (!req.user.id_usuario) return res.status(400).json({ error: '2FA não se aplica ao usuário administrador do .env' });
  const secret = authenticator.generateSecret();
  await db.pool.query('UPDATE usuarios SET two_factor_secret = ? WHERE id_usuario = ?', [secret, req.user.id_usuario]);
  const otpauth = authenticator.keyuri(req.user.login, 'RQShop', secret);
  const qrCodeDataUrl = await QRCode.toDataURL(otpauth);
  res.json({ secret, qrCodeDataUrl });
}));

router.post('/auth/2fa/confirmar', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  if (!req.user.id_usuario) return res.status(400).json({ error: '2FA não se aplica ao usuário administrador do .env' });
  const { code } = req.body;
  const [[u]] = await db.pool.query('SELECT two_factor_secret FROM usuarios WHERE id_usuario = ?', [req.user.id_usuario]);
  if (!u?.two_factor_secret) return res.status(400).json({ error: 'Inicie a ativação em /auth/2fa/setup antes de confirmar' });
  if (!code || !authenticator.check(String(code), u.two_factor_secret)) {
    return res.status(400).json({ error: 'Código incorreto' });
  }
  await db.pool.query(
    'UPDATE usuarios SET two_factor_enabled = TRUE, token_version = token_version + 1 WHERE id_usuario = ?',
    [req.user.id_usuario]
  );
  res.json({ mensagem: '2FA ativado com sucesso — você vai precisar do código a partir do próximo login' });
}));

router.post('/auth/2fa/desativar', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  if (!req.user.id_usuario) return res.status(400).json({ error: '2FA não se aplica ao usuário administrador do .env' });
  await db.pool.query(
    'UPDATE usuarios SET two_factor_enabled = FALSE, two_factor_secret = NULL, token_version = token_version + 1 WHERE id_usuario = ?',
    [req.user.id_usuario]
  );
  res.json({ mensagem: '2FA desativado' });
}));

module.exports = router;
