'use strict';

const rateLimit = require('express-rate-limit');
const env = require('../config/env');

// Nos testes automatizados (Jest), cada arquivo faz várias chamadas de login/API em
// segundos — sem isso, os próprios rate limiters bloqueariam a suíte de testes. Mas o skip
// lê a env a cada request, então um teste pode reativar o limitador pontualmente com
// process.env.RATE_LIMIT_DISABLED = '0' para verificar que ele realmente responde 429.
const skipEmTeste = () => env.NODE_ENV === 'test' && process.env.RATE_LIMIT_DISABLED !== '0';

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 5,
  message: { error: 'Muitas tentativas de login. Tente novamente mais tarde.' },
  standardHeaders: true, legacyHeaders: false,
  skip: skipEmTeste,
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000, max: 200,
  message: { error: 'Muitas requisições. Aguarde um momento.' },
  standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user?.id_usuario ?? 'anon'}`,
  skip: skipEmTeste,
});
const strictLimiter = rateLimit({
  windowMs: 60 * 1000, max: 20,
  message: { error: 'Limite de operações destrutivas atingido. Aguarde.' },
  standardHeaders: true, legacyHeaders: false,
  skip: skipEmTeste,
});
// Protege /auth/senha (tentativas de adivinhar a senha atual) e /auth/refresh contra abuso,
// já que ambas ficam fora do apiLimiter (que só cobre /api/*).
const authActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10,
  message: { error: 'Muitas tentativas. Aguarde alguns minutos.' },
  standardHeaders: true, legacyHeaders: false,
  skip: skipEmTeste,
  keyGenerator: (req) => `user:${req.user?.id_usuario ?? 'anon'}`,
});

module.exports = { loginLimiter, apiLimiter, strictLimiter, authActionLimiter };
