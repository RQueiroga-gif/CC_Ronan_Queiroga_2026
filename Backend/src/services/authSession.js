'use strict';

const jwt = require('jsonwebtoken');
const env = require('../config/env');

// Monta o payload/token/resposta finais de uma sessão autenticada — usado tanto pelo login
// direto (sem 2FA) quanto por /auth/login/2fa (depois do código confirmado), pra não duplicar
// o formato da resposta em dois lugares.
function montarRespostaLogin(u) {
  const permissoesExtra = u.permissoes_extra || [];
  // sessIat = instante do login original (em segundos). /auth/refresh o propaga sem alterar,
  // impondo um teto absoluto de vida da sessão (env.JWT_MAX_SESSION_HOURS) mesmo com renovações.
  const payload = {
    id_usuario: u.id_usuario, login: u.login, perfil: u.perfil, permissoesExtra,
    tv: u.token_version, sessIat: Math.floor(Date.now() / 1000),
  };
  const token = jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN, algorithm: env.JWT_ALGORITHM,
  });
  return { token, user: { id_usuario: u.id_usuario, login: u.login, perfil: u.perfil, permissoesExtra, nome: u.nome } };
}

module.exports = { montarRespostaLogin };
