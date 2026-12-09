// Roda UMA VEZ antes de toda a suíte (processo principal do Jest, não os workers).
// Cria um banco de teste isolado (bd_kaneko_teste) a partir do schema oficial,
// para os testes nunca tocarem no banco de desenvolvimento/produção.
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');

require('dotenv').config({ path: path.resolve(__dirname, '../.env.test'), override: true });

module.exports = async function globalSetup() {
  const { DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, DB_PORT } = process.env;
  if (!DB_NAME || DB_NAME === 'bd_kaneko_completo') {
    throw new Error('DB_NAME em .env.test precisa apontar para um banco de TESTE separado (ex.: bd_kaneko_teste).');
  }

  const schemaPath = path.resolve(__dirname, '../BD_completo_Kaneko.sql');
  // O .sql não apaga nada (é seguro rodar por engano contra um banco real) — então quem
  // recria o banco de TESTE do zero é o próprio setup, e só ele (DB_NAME já validado acima).
  const sql = `DROP DATABASE IF EXISTS \`${DB_NAME}\`;\n` +
    fs.readFileSync(schemaPath, 'utf8').replace(/bd_kaneko_completo/g, DB_NAME);

  const args = ['-h', DB_HOST || '127.0.0.1', '-P', String(DB_PORT || 3306), '-u', DB_USER || 'root'];
  if (DB_PASSWORD) args.push(`-p${DB_PASSWORD}`);

  execSync(`mysql ${args.join(' ')}`, { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
  console.log(`\n[globalSetup] Banco de teste "${DB_NAME}" criado a partir de BD_completo_Kaneko.sql`);
};
