'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { asyncHandler, buildUpdate } = require('../utils/http');

const router = express.Router();

router.get('/api/paises',         asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM paises ORDER BY pais');            res.json(r); }));
router.post('/api/paises', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), validate(schemas.pais), asyncHandler(async (req, res) => {
  const { pais, sigla, ddi, moeda, nacionalidade, codigo_ibge } = req.body;
  const [r] = await db.pool.query(
    'INSERT INTO paises (pais,sigla,ddi,moeda,nacionalidade,codigo_ibge) VALUES (?,?,?,?,?,?)',
    [pais, sigla, ddi || null, moeda || null, nacionalidade || null, codigo_ibge || null]
  );
  res.status(201).json({ id_pais: r.insertId, mensagem: 'País cadastrado' });
}));
router.put('/api/paises/:id', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.pais);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE paises SET ${set} WHERE id_pais = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'País atualizado' });
}));
router.delete('/api/paises/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM paises WHERE id_pais=?', [req.params.id]);
  res.json({ mensagem: 'País removido' });
}));

router.get('/api/estados',        asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM estados ORDER BY estado');           res.json(r); }));
router.post('/api/estados', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), validate(schemas.estado), asyncHandler(async (req, res) => {
  const { estado, uf, codigo_ibge, id_pais } = req.body;
  const [r] = await db.pool.query(
    'INSERT INTO estados (estado,uf,codigo_ibge,id_pais) VALUES (?,?,?,?)',
    [estado, uf, codigo_ibge || null, id_pais]
  );
  res.status(201).json({ id_estado: r.insertId, mensagem: 'Estado cadastrado' });
}));
router.put('/api/estados/:id', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.estado);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE estados SET ${set} WHERE id_estado = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Estado atualizado' });
}));
router.delete('/api/estados/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM estados WHERE id_estado=?', [req.params.id]);
  res.json({ mensagem: 'Estado removido' });
}));

router.get('/api/cidades',        asyncHandler(async (req, res) => {
  const { id_estado } = req.query;
  if (id_estado) {
    const [r] = await db.pool.query('SELECT * FROM cidades WHERE id_estado = ? ORDER BY cidade', [id_estado]);
    return res.json(r);
  }
  const [r] = await db.pool.query('SELECT * FROM cidades ORDER BY cidade');
  res.json(r);
}));
router.post('/api/cidades', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), validate(schemas.cidade), asyncHandler(async (req, res) => {
  const { cidade, codigo_ibge, ddd, id_estado } = req.body;
  const [r] = await db.pool.query(
    'INSERT INTO cidades (cidade,codigo_ibge,ddd,id_estado) VALUES (?,?,?,?)',
    [cidade, codigo_ibge || null, ddd || null, id_estado]
  );
  res.status(201).json({ id_cidade: r.insertId, mensagem: 'Cidade cadastrada' });
}));
router.put('/api/cidades/:id', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.cidade);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE cidades SET ${set} WHERE id_cidade = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Cidade atualizada' });
}));
router.delete('/api/cidades/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM cidades WHERE id_cidade=?', [req.params.id]);
  res.json({ mensagem: 'Cidade removida' });
}));

module.exports = router;
