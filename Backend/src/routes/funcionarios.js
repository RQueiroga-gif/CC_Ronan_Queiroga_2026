'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate, validatePartial } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { validarCpfCnpjMiddleware } = require('../validations/cpfCnpj');
const { asyncHandler, buildUpdate, paginatedQuery } = require('../utils/http');
const { cargoExigeCnh } = require('../services/cargos');

const router = express.Router();

router.get('/api/funcionarios', requirePerfil(['SUPERVISOR'], 'sistema:colaboradores'), asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    'funcionarios f LEFT JOIN cargos c ON c.id_cargo = f.id_cargo',
    'f.*, c.cargo AS nome_cargo',
    ['f.funcionario', 'f.cpf_cnpj', 'c.cargo'],
    search, 'f.id_funcionario DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/funcionarios/:id', requirePerfil(['SUPERVISOR'], 'sistema:colaboradores'), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    'SELECT f.*, c.cargo AS nome_cargo FROM funcionarios f LEFT JOIN cargos c ON c.id_cargo = f.id_cargo WHERE f.id_funcionario = ?',
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Funcionário não encontrado' });
  res.json(rows[0]);
}));

router.post('/api/funcionarios', requirePerfil(['SUPERVISOR'], 'sistema:colaboradores'), validate(schemas.funcionario), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const { funcionario, apelido, cpf_cnpj, registro_geral, cnh, data_nascimento, sexo,
    email, telefone, id_cargo, salario, logradouro, numero, complemento, bairro, cep,
    id_cidade, data_contratado, data_demitido, status } = req.body;
  if (!cnh && await cargoExigeCnh(id_cargo)) {
    return res.status(400).json({ error: 'CNH é obrigatória para o cargo de Motorista' });
  }
  const [r] = await db.pool.query(
    `INSERT INTO funcionarios
       (funcionario,apelido,cpf_cnpj,registro_geral,cnh,data_nascimento,sexo,email,telefone,
        id_cargo,salario,logradouro,numero,complemento,bairro,cep,id_cidade,data_contratado,data_demitido,status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [funcionario, apelido||null, cpf_cnpj, registro_geral||null, cnh||null, data_nascimento||null,
     sexo||null, email||null, telefone||null, id_cargo, salario||null,
     logradouro||null, numero||null, complemento||null, bairro||null, cep||null, id_cidade||null,
     data_contratado||null, data_demitido||null, status||'ATIVO']
  );
  res.status(201).json({ id_funcionario: r.insertId, mensagem: 'Funcionário cadastrado' });
}));

router.put('/api/funcionarios/:id', requirePerfil(['SUPERVISOR'], 'sistema:colaboradores'), validatePartial(schemas.funcionario), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.funcionario);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const [[atual]] = await db.pool.query('SELECT id_cargo, cnh FROM funcionarios WHERE id_funcionario = ?', [req.params.id]);
  if (!atual) return res.status(404).json({ error: 'Funcionário não encontrado' });
  const id_cargo_final = req.body.id_cargo !== undefined ? req.body.id_cargo : atual.id_cargo;
  const cnh_final      = req.body.cnh      !== undefined ? req.body.cnh      : atual.cnh;
  if (!cnh_final && await cargoExigeCnh(id_cargo_final)) {
    return res.status(400).json({ error: 'CNH é obrigatória para o cargo de Motorista' });
  }
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE funcionarios SET ${set} WHERE id_funcionario = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Funcionário atualizado' });
}));

router.delete('/api/funcionarios/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM funcionarios WHERE id_funcionario = ?', [req.params.id]);
  res.json({ mensagem: 'Funcionário removido' });
}));

module.exports = router;
