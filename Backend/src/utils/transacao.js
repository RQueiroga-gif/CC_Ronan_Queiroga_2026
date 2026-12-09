'use strict';

const db = require('../config/db');

// Executa `fn(conn)` numa transação: commit se terminar, rollback se lançar erro.
async function emTransacao(fn) {
  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const resultado = await fn(conn);
    await conn.commit();
    return resultado;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { emTransacao };
