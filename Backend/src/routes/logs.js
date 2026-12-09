'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { asyncHandler, csvLinha } = require('../utils/http');
const { enviarExcel } = require('../utils/excel');

const router = express.Router();

router.get('/api/logs', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const limit  = Math.min(500, Math.max(1, parseInt(req.query.limit  || '100', 10)));
  const offset = Math.max(0,              parseInt(req.query.offset  || '0',   10));
  const { tipo, nivel, search } = req.query;

  const conds = []; const params = [];
  if (tipo  && tipo  !== 'TODOS') { conds.push('tipo = ?');  params.push(tipo);  }
  if (nivel && nivel !== 'TODOS') { conds.push('nivel = ?'); params.push(nivel); }
  if (search) {
    conds.push('(rota LIKE ? OR usuario LIKE ? OR mensagem LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const [[{ total }]] = await db.pool.query(`SELECT COUNT(*) AS total FROM logs ${where}`, params);
  const [rows] = await db.pool.query(
    `SELECT id,tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem,data_inclusao
     FROM logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json({ data: rows, total, limit, offset });
}));

router.get('/api/logs/atividades', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const limit  = Math.min(200, Math.max(1, parseInt(req.query.limit  || '30', 10)));
  const offset = Math.max(0,              parseInt(req.query.offset  || '0',  10));
  const where  = `WHERE (tipo='AUTH' OR tipo='ERRO' OR (tipo='ACESSO' AND metodo IN ('POST','PUT','DELETE')))`;
  const [[{ total }]] = await db.pool.query(`SELECT COUNT(*) AS total FROM logs ${where}`);
  const [rows] = await db.pool.query(
    `SELECT id,tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem,data_inclusao
     FROM logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  res.json({ data: rows, total, limit, offset });
}));

router.get('/api/auditoria', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const limit  = Math.min(200, Math.max(1, parseInt(req.query.limit  || '50', 10)));
  const offset = Math.max(0,              parseInt(req.query.offset || '0', 10));
  const [[{ total }]] = await db.pool.query('SELECT COUNT(*) AS total FROM auditoria');
  const [rows] = await db.pool.query(
    `SELECT a.*, u.login AS usuario_login
     FROM auditoria a
     LEFT JOIN usuarios u ON u.id_usuario = a.id_usuario
     ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  res.json({ data: rows, total, limit, offset });
}));

// Logs não são apagados manualmente: "limpar os logs" é exatamente o que alguém faria para
// esconder uma fraude. A retenção é automática, por tempo (LOG_RETENCAO_DIAS), e a trilha de
// auditoria nunca é podada (o banco bloqueia UPDATE/DELETE nela).
router.delete('/api/logs', (req, res) => res.status(405).json({
  error: 'Logs não podem ser apagados manualmente — a retenção é automática',
}));

router.get('/api/logs/export.csv', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    'SELECT id,tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem,data_inclusao FROM logs ORDER BY id DESC LIMIT 10000'
  );
  const header = 'id,tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem,data_inclusao\n';
  const csv = rows.map(csvLinha).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="logs.csv"');
  res.send(header + csv);
}));

router.get('/api/logs/export.xlsx', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    'SELECT id,tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem,data_inclusao FROM logs ORDER BY id DESC LIMIT 10000'
  );
  await enviarExcel(res, 'logs.xlsx', [
    { header: 'ID', key: 'id' },
    { header: 'Tipo', key: 'tipo' },
    { header: 'Nível', key: 'nivel' },
    { header: 'Método', key: 'metodo' },
    { header: 'Rota', key: 'rota' },
    { header: 'Status', key: 'status_code' },
    { header: 'Duração (ms)', key: 'duracao_ms' },
    { header: 'Usuário', key: 'usuario' },
    { header: 'IP', key: 'ip' },
    { header: 'Mensagem', key: 'mensagem' },
    { header: 'Data', key: 'data_inclusao' },
  ], rows);
}));

module.exports = router;
