// Roda UMA VEZ depois de toda a suíte — apaga o banco de teste criado no globalSetup.
const path = require('path');
const mysql = require('mysql2/promise');

require('dotenv').config({ path: path.resolve(__dirname, '../.env.test'), override: true });

module.exports = async function globalTeardown() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    port: Number(process.env.DB_PORT || 3306),
  });
  await conn.query(`DROP DATABASE IF EXISTS \`${process.env.DB_NAME}\``);
  await conn.end();
  console.log(`[globalTeardown] Banco de teste "${process.env.DB_NAME}" removido`);
};
