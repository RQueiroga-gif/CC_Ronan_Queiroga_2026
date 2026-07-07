'use strict';

const path = require('path');

// Em teste, o Jest (tests/loadTestEnv.js) já carregou o .env.test antes de este arquivo
// ser importado — não sobrescrever com o .env real aqui, senão os testes acabam usando
// o banco de desenvolvimento em vez do banco de teste isolado.
if (process.env.NODE_ENV !== 'test') {
  require('dotenv').config({ override: true, path: path.resolve(__dirname, '../../.env') });
}

const PORT        = process.env.PORT       || 3000;
const NODE_ENV    = process.env.NODE_ENV   || 'development';
const FRONTEND_DIR = path.resolve(__dirname, '../../../Frontend');

const CORS_ORIGINS = new Set(
  (process.env.CORS_ORIGINS ||
    'http://localhost:3000,http://localhost:5500,http://127.0.0.1:3000,http://127.0.0.1:5500')
    .split(',').map((s) => s.trim()).filter(Boolean)
);

const DB_HOST        = process.env.DB_HOST        || 'localhost';
const DB_USER        = process.env.DB_USER        || 'root';
const DB_PASSWORD    = process.env.DB_PASSWORD    || '';
const DB_NAME        = process.env.DB_NAME        || 'bd_kaneko_completo';
const DB_PORT        = process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306;

const JWT_SECRET_FALLBACK = 'kaneko-default-secret';
const JWT_SECRET     = process.env.JWT_SECRET     || JWT_SECRET_FALLBACK;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';
// Algoritmo fixo (segredo simétrico) — impede que um token forjado peça outro algoritmo.
const JWT_ALGORITHM  = 'HS256';
// Teto absoluto da sessão: /auth/refresh renova o token deslizante, mas nunca além disto
// a partir do login original — um token roubado deixa de ser renovável para sempre.
const JWT_MAX_SESSION_HOURS = Number(process.env.JWT_MAX_SESSION_HOURS || 24);

// Custo do bcrypt centralizado (antes estava "10" espalhado por 5 arquivos). 12 é o
// padrão recomendado atual; ajustável por ambiente conforme a CPU do servidor.
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12);

// Nº de proxies confiáveis à frente do app (nginx/traefik/etc). Sem isto, req.ip é o IP
// do proxy e o rate limit/lockout por IP passa a ser compartilhado por todos os usuários.
// Vazio = acesso direto (não confia em X-Forwarded-For).
const TRUST_PROXY = process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) : 0;

// Em teste, o rate limiting fica desligado por padrão (senão a própria suíte se auto-bloqueia),
// mas um teste pontual pode reativá-lo com process.env.RATE_LIMIT_DISABLED = '0'.
const RATE_LIMIT_DISABLED = NODE_ENV === 'test';

const ADMIN_LOGIN    = process.env.ADMIN_LOGIN    || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const FRONTEND_URL   = process.env.FRONTEND_URL   || `http://localhost:${process.env.PORT || 3000}/app`;

// Sem SMTP configurado no .env, o "envio" só registra o link no console/log —
// suficiente para testar o fluxo em dev sem depender de um provedor real.
const SMTP_CONFIGURADO = !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

// ─── VALIDAÇÃO DE SEGREDOS ─────────────────────────────────────────────────────
// Em produção, nunca deixa o servidor subir com o segredo/senha padrão do repositório
// (qualquer um que leia o código-fonte poderia forjar tokens ou logar como admin).
if (NODE_ENV === 'production') {
  const problemas = [];
  if (JWT_SECRET === JWT_SECRET_FALLBACK) problemas.push('JWT_SECRET não definido (usando o valor padrão do código)');
  if (ADMIN_PASSWORD === 'admin123')      problemas.push('ADMIN_PASSWORD não definida (usando o valor padrão "admin123")');
  if (problemas.length) {
    console.error('❌ Configuração insegura para produção:\n - ' + problemas.join('\n - '));
    console.error('   Defina JWT_SECRET e ADMIN_PASSWORD no .env antes de subir em produção.');
    process.exit(1);
  }
} else if (JWT_SECRET === JWT_SECRET_FALLBACK) {
  console.warn('⚠ JWT_SECRET não definido no .env — usando um valor padrão inseguro (ok em dev, NUNCA em produção).');
}

module.exports = {
  PORT, NODE_ENV, FRONTEND_DIR, CORS_ORIGINS,
  DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, DB_PORT,
  JWT_SECRET_FALLBACK, JWT_SECRET, JWT_EXPIRES_IN,
  JWT_ALGORITHM, JWT_MAX_SESSION_HOURS, BCRYPT_ROUNDS,
  TRUST_PROXY, RATE_LIMIT_DISABLED,
  ADMIN_LOGIN, ADMIN_PASSWORD, FRONTEND_URL,
  SMTP_CONFIGURADO,
};
