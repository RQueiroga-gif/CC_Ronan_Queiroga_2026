'use strict';

const express = require('express');
const db = require('../config/db');
const bcrypt = require('bcryptjs');
const { asyncHandler } = require('../utils/http');
const { registrarAuditoria } = require('../services/auditoria');

const router = express.Router();

router.get('/api/me', asyncHandler(async (req, res) => {
  if (!req.user.id_usuario) {
    return res.json({
      login: req.user.login, perfil: req.user.perfil,
      nome: req.user.login, email: null, ultimo_acesso: null,
    });
  }
  const [rows] = await db.pool.query(
    `SELECT u.id_usuario, u.login, u.email_login AS email, u.perfil, u.ultimo_acesso,
            u.two_factor_enabled, COALESCE(f.funcionario, u.login) AS nome
     FROM usuarios u
     LEFT JOIN funcionarios f ON f.id_funcionario = u.id_funcionario
     WHERE u.id_usuario = ?`,
    [req.user.id_usuario]
  );
  if (!rows.length) return res.status(404).json({ error: 'Usuário não encontrado' });
  res.json(rows[0]);
}));

router.put('/api/me', asyncHandler(async (req, res) => {
  const { nome, email, senha_atual } = req.body;
  if (!req.user.id_usuario) return res.status(400).json({ error: 'Usuário sem registro no banco' });
  if (email !== undefined) {
    const [[u]] = await db.pool.query('SELECT email_login, senha_hash FROM usuarios WHERE id_usuario = ?', [req.user.id_usuario]);
    const novo = (email || '').trim() || null;
    if (u && novo !== (u.email_login || null)) {
      // O e-mail é para onde vai o link de redefinição de senha: trocá-lo só com a sessão
      // permitia a quem roubasse um token tomar a conta de vez. Exige a senha atual.
      if (novo && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(novo)) return res.status(400).json({ error: 'E-mail inválido' });
      if (!senha_atual || !(await bcrypt.compare(senha_atual, u.senha_hash)))
        return res.status(401).json({ error: 'Confirme sua senha atual para alterar o e-mail de recuperação' });
      await db.pool.query('UPDATE usuarios SET email_login = ? WHERE id_usuario = ?', [novo, req.user.id_usuario]);
      registrarAuditoria('usuarios', req.user.id_usuario, { email_login: u.email_login }, { email_login: novo },
        req.user.id_usuario, { ip: req.ip, motivo: 'Alteração do próprio e-mail' });
    }
  }
  if (nome) {
    const [u] = await db.pool.query(
      'SELECT id_funcionario FROM usuarios WHERE id_usuario = ?', [req.user.id_usuario]);
    if (u.length && u[0].id_funcionario) {
      await db.pool.query('UPDATE funcionarios SET funcionario = ? WHERE id_funcionario = ?',
        [nome, u[0].id_funcionario]);
    }
  }
  res.json({ mensagem: 'Dados atualizados com sucesso' });
}));

module.exports = router;
