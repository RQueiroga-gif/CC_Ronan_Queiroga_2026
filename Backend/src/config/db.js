'use strict';

const mysql  = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const env    = require('./env');
const { aplicarMigracoes } = require('./migracoes');

// Objeto mutável: `pool` só recebe valor dentro de initDatabase(), bem depois deste
// módulo terminar de carregar. Quem consumir precisa acessar `db.pool` como propriedade
// (nunca desestruturar `const { pool } = require(...)`), senão congela o `undefined` inicial.
const db = {
  pool: undefined,
  ADMIN_HASH: undefined,
  // Hash fixo comparado quando o login não existe, para o tempo de resposta ser igual ao
  // de um login existente (senão o timing denuncia quais logins são reais — enumeração).
  DUMMY_HASH: undefined,
  // { acoes, pendencias } da última execução de aplicarMigracoes() — ver migracoes.js.
  migracoes: undefined,
};

async function initDatabase() {
  db.ADMIN_HASH = await bcrypt.hash(env.ADMIN_PASSWORD, env.BCRYPT_ROUNDS);
  db.DUMMY_HASH = await bcrypt.hash('senha-fantasma-para-equalizar-timing', env.BCRYPT_ROUNDS);

  const tmp = await mysql.createConnection({
    host: env.DB_HOST, user: env.DB_USER, password: env.DB_PASSWORD, port: env.DB_PORT,
  });
  await tmp.query(`CREATE DATABASE IF NOT EXISTS \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await tmp.end();

  db.pool = mysql.createPool({
    host: env.DB_HOST, user: env.DB_USER, password: env.DB_PASSWORD,
    database: env.DB_NAME, port: env.DB_PORT,
    waitForConnections: true, connectionLimit: 10, queueLimit: 0,
    // Colunas DATE (vencimento, emissão, nascimento, validade...) saem como texto "AAAA-MM-DD".
    // Sem isto o mysql2 cria um Date à meia-noite do fuso do SERVIDOR e o JSON o converte para
    // UTC: num servidor em UTC (Docker) o navegador no Brasil via o dia anterior. DATETIME
    // (instantes, ex.: data_venda) continua como Date — esse é convertido corretamente.
    dateStrings: ['DATE'],
  });

  await db.pool.query('SELECT 1');

  // Cria o que falta / evolui bancos antigos até o schema de BD_completo_Kaneko.sql.
  db.migracoes = await aplicarMigracoes(db.pool, env.DB_NAME);

  console.log(`Banco conectado: ${env.DB_NAME}`);
}

db.initDatabase = initDatabase;

module.exports = db;
