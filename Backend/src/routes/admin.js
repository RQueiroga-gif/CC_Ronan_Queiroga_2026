'use strict';

const express = require('express');
const { spawn } = require('child_process');
const env = require('../config/env');
const { requirePerfil } = require('../middleware/auth');
const { strictLimiter } = require('../middleware/rateLimiters');

const { auditar } = require('../services/auditoria');

const router = express.Router();

// Backup sob demanda: baixa um dump .sql completo do banco atual. Não existe rota de
// restore — restaurar um banco é uma operação destrutiva demais para expor via HTTP;
// o procedimento manual e seguro é: `mysql -u USER -p NOME_DO_BANCO < backup.sql`
// (rodado por quem tem acesso direto ao servidor, nunca por uma chamada de API).
router.get('/api/admin/backup', requirePerfil(['ADMIN']), strictLimiter, (req, res) => {
  const dataHora = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `backup-${env.DB_NAME}-${dataHora}.sql`;

  const args = [
    '-h', env.DB_HOST, '-P', String(env.DB_PORT), '-u', env.DB_USER,
    '--routines', '--triggers', '--single-transaction', env.DB_NAME,
  ];
  // O dump contém dados pessoais e hashes de senha: quem baixou fica na auditoria.
  auditar(null, { entidade: 'sistema', id_registro: 0, campo: 'backup', depois: filename, req })
    .catch((err) => console.error('[auditoria] backup:', err.message));
  const child = spawn('mysqldump', args, {
    env: { ...process.env, MYSQL_PWD: env.DB_PASSWORD },
  });

  res.setHeader('Content-Type', 'application/sql');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('error', (err) => {
    if (!res.headersSent) res.status(500).json({ error: `Falha ao iniciar backup: ${err.message}` });
  });
  child.on('close', (code) => {
    if (code !== 0 && !res.writableEnded) {
      console.error('mysqldump falhou:', stderr);
    }
  });
  child.stdout.pipe(res);
});

module.exports = router;
