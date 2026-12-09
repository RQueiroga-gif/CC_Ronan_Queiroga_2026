'use strict';

const cors = require('cors');
const env = require('../config/env');
const db  = require('../config/db');
const { LOG_RETENCAO_DIAS } = require('../config/governanca');

function corsMiddleware() {
  return cors({
    origin(origin, cb) {
      // cb(null, false) — e não cb(new Error) — porque uma origem não permitida NÃO é um erro
      // de servidor: o navegador já bloqueia a resposta. Lançar Error faria cair no error
      // handler como 500 e poluiria os logs com falsos erros a cada request cross-origin.
      if (!origin || env.CORS_ORIGINS.has(origin)) return cb(null, true);
      return cb(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400, // cacheia o preflight (OPTIONS) por 24h — menos ida-e-volta em cada request
  });
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  // X-XSS-Protection foi removido: o auditor XSS legado do Chrome/Edge foi descontinuado
  // (chegou a introduzir vulnerabilidades próprias). A proteção real é a CSP abaixo.
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  // Só tem efeito quando servido por HTTPS (navegador ignora em HTTP puro) — já deixa
  // pronto para quando o deploy estiver atrás de um proxy/TLS reverso.
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader(
    'Content-Security-Policy',
    // 'unsafe-inline' em script/style continua necessário: o frontend é HTML/JS puro,
    // sem bundler/nonce — removê-lo quebraria os handlers inline existentes.
    // Google Fonts: o CSS vem de fonts.googleapis.com e os arquivos de fonte de fonts.gstatic.com.
    "default-src 'self'; script-src 'self' 'unsafe-inline'; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; " +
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
    // req.ip já resolve X-Forwarded-For corretamente QUANDO 'trust proxy' está configurado
    // (ver server.js). Nunca ler o header manualmente: sem trust proxy ele é forjável pelo cliente.
    const ip      = req.ip ?? null;
    db.pool.query(
      'INSERT INTO logs (tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip) VALUES (?,?,?,?,?,?,?,?)',
      [tipo, nivel, req.method, req.path, sc, Date.now() - t0, usuario, ip]
    ).catch(() => {});
  });
  next();
}

// Poda de logs técnicos (fora do caminho da request), a cada hora, por IDADE: remove o que
// passou de LOG_RETENCAO_DIAS (padrão 180). Antes mantinha só os 2.000 mais recentes — poucas
// horas de uso — e uma fraude ficava impossível de investigar dias depois. A tabela
// `auditoria` não é podada. unref() para não segurar o processo vivo.
function iniciarPodaDeLogs(intervaloMs = 60 * 60 * 1000) {
  const timer = setInterval(() => {
    if (!db.pool) return;
    db.pool.query('DELETE FROM logs WHERE data_inclusao < (NOW() - INTERVAL ? DAY)', [LOG_RETENCAO_DIAS])
      .catch((err) => console.error('[logs] falha na poda:', err.message));
  }, intervaloMs);
  timer.unref();
  return timer;
}

module.exports = { corsMiddleware, securityHeaders, requestLogger, iniciarPodaDeLogs };
