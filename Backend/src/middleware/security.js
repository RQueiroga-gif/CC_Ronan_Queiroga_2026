'use strict';

const cors = require('cors');
const env = require('../config/env');
const db  = require('../config/db');

function corsMiddleware() {
  return cors({
    origin(origin, cb) {
      if (!origin || env.CORS_ORIGINS.has(origin)) return cb(null, true);
      return cb(new Error('Origem não permitida pelo CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  // Só tem efeito quando servido por HTTPS (navegador ignora em HTTP puro) — já deixa
  // pronto para quando o deploy estiver atrás de um proxy/TLS reverso.
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader(
    'Content-Security-Policy',
    // 'unsafe-inline' em script/style continua necessário: o frontend é HTML/JS puro,
    // sem bundler/nonce — removê-lo quebraria os handlers inline existentes.
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; connect-src 'self' https://viacep.com.br; " +
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  );
  next();
}

const SKIP_LOG = new Set(['/api/logs', '/api/logs/atividades', '/health']);

function requestLogger(req, res, next) {
  if (SKIP_LOG.has(req.path)) return next();
  const t0 = Date.now();
  res.on('finish', () => {
    if (!db.pool) return;
    const sc     = res.statusCode;
    const tipo   = sc >= 500 ? 'ERRO' : sc >= 400 ? 'AVISO' : 'ACESSO';
    const nivel  = sc >= 500 ? 'ERROR' : sc >= 400 ? 'WARN' : 'INFO';
    const usuario = req.user?.login ?? null;
    const ip      = req.headers['x-forwarded-for']?.split(',')[0].trim() ?? req.ip ?? null;
    db.pool.query(
      'INSERT INTO logs (tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip) VALUES (?,?,?,?,?,?,?,?)',
      [tipo, nivel, req.method, req.path, sc, Date.now() - t0, usuario, ip]
    ).catch(() => {});
    if (Math.random() < 0.005) {
      db.pool.query(
        'DELETE FROM logs WHERE id NOT IN (SELECT id FROM (SELECT id FROM logs ORDER BY id DESC LIMIT 2000) AS _t)'
      ).catch(() => {});
    }
  });
  next();
}

module.exports = { corsMiddleware, securityHeaders, requestLogger };
