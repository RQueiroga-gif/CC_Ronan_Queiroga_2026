'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate, validatePartial } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { validarCpfCnpjMiddleware } = require('../validations/cpfCnpj');
const { asyncHandler, buildUpdate, paginatedQuery } = require('../utils/http');

const router = express.Router();

router.get('/api/fornecedores', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    'fornecedores f LEFT JOIN cidades ci ON ci.id_cidade = f.id_cidade',
    'f.*, ci.cidade',
    ['f.fornecedor', 'f.cpf_cnpj', 'f.nome_fantasia'],
    search, 'f.id_fornecedor DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/fornecedores/:id', asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query('SELECT * FROM fornecedores WHERE id_fornecedor = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Fornecedor não encontrado' });
  res.json(rows[0]);
}));

router.post('/api/fornecedores', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS'], 'cadastros:fornecedores'), validate(schemas.fornecedor), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const { fornecedor, tipo, nome_fantasia, cpf_cnpj, registro_geral, email, telefone,
    site, contato_responsavel, logradouro, numero, complemento, bairro, cep, id_cidade,
    id_condicao_pagamento, status, observacoes } = req.body;
  const [r] = await db.pool.query(
    `INSERT INTO fornecedores
       (fornecedor,tipo,nome_fantasia,cpf_cnpj,registro_geral,email,telefone,site,
        contato_responsavel,logradouro,numero,complemento,bairro,cep,id_cidade,
        id_condicao_pagamento,status,observacoes)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [fornecedor, tipo||'JURIDICA', nome_fantasia||null, cpf_cnpj, registro_geral||null,
     email||null, telefone||null, site||null, contato_responsavel||null,
     logradouro||null, numero||null, complemento||null, bairro||null, cep||null,
     id_cidade||null, id_condicao_pagamento||null, status||'ATIVO', observacoes||null]
  );
  res.status(201).json({ id_fornecedor: r.insertId, mensagem: 'Fornecedor cadastrado' });
}));

router.put('/api/fornecedores/:id', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS'], 'cadastros:fornecedores'), validatePartial(schemas.fornecedor), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.fornecedor);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE fornecedores SET ${set} WHERE id_fornecedor = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Fornecedor atualizado' });
}));

router.delete('/api/fornecedores/:id', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM fornecedores WHERE id_fornecedor = ?', [req.params.id]);
  res.json({ mensagem: 'Fornecedor removido' });
}));

module.exports = router;
