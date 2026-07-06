'use strict';

const db = require('../config/db');

function logEvent(tipo, nivel, { metodo, rota, status_code, duracao_ms, usuario, ip, mensagem } = {}) {
  if (!db.pool) return;
  db.pool.query(
    'INSERT INTO logs (tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem) VALUES (?,?,?,?,?,?,?,?,?)',
    [tipo, nivel, metodo ?? null, rota ?? null, status_code ?? null, duracao_ms ?? null, usuario ?? null, ip ?? null, mensagem ?? null]
  ).catch(() => {});
}

module.exports = { logEvent };
