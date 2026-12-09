'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate, validatePartial } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { validarCpfCnpjMiddleware } = require('../validations/cpfCnpj');
const { asyncHandler, buildUpdate, paginatedQuery } = require('../utils/http');
const { registrarAuditoria, registrarExclusao } = require('../services/auditoria');

const router = express.Router();

// Leitura restrita a quem trabalha com o módulo (antes qualquer usuário logado lia tudo:
// custos, dados pessoais de clientes, financeiro). Permissões extras também liberam.
const LER_FORNECEDORES = requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS','ESTOQUE'], ['cadastros:fornecedores','operacoes:compras','operacoes:pedidosCompra']);

// Listagem/detalhe já com os nomes de cidade/UF e da condição de pagamento, para a tela
// exibir os campos de popup (Cidade e Condição de pagamento) sem outra consulta.
const FROM_COMPLETO = `fornecedores f
  LEFT JOIN cidades ci ON ci.id_cidade = f.id_cidade
  LEFT JOIN estados es ON es.id_estado = ci.id_estado
  LEFT JOIN condicoes_pagamento cp ON cp.id_condicao_pagamento = f.id_condicao_pagamento`;
const COLUNAS_COMPLETAS = 'f.*, ci.cidade, es.uf, cp.condicao_pagamento';

// Física ↔ CPF (11 dígitos), Jurídica ↔ CNPJ (14). Sem tipo informado, ele é deduzido do
// documento (antes a API gravava JURIDICA por padrão mesmo com CPF, e o banco usa FISICA).
const tipoDoDocumento = (doc) => (String(doc || '').length === 11 ? 'FISICA' : 'JURIDICA');
function conferirTipoDocumento(tipo, doc) {
  if (!tipo || !doc) return null;
  if (tipo === 'FISICA' && doc.length !== 11) return 'Fornecedor pessoa física deve ter CPF (11 dígitos)';
  if (tipo === 'JURIDICA' && doc.length !== 14) return 'Fornecedor pessoa jurídica deve ter CNPJ (14 dígitos)';
  return null;
}

router.get('/api/fornecedores', LER_FORNECEDORES, asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    FROM_COMPLETO, COLUNAS_COMPLETAS,
    ['f.fornecedor', 'f.cpf_cnpj', 'f.nome_fantasia'],
    search, 'f.id_fornecedor DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/fornecedores/:id', LER_FORNECEDORES, asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`SELECT ${COLUNAS_COMPLETAS} FROM ${FROM_COMPLETO} WHERE f.id_fornecedor = ?`, [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Fornecedor não encontrado' });
  res.json(rows[0]);
}));

router.post('/api/fornecedores', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS'], 'cadastros:fornecedores'), validate(schemas.fornecedor), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const { fornecedor, tipo, nome_fantasia, cpf_cnpj, registro_geral, email, telefone,
    site, contato_responsavel, logradouro, numero, complemento, bairro, cep, id_cidade,
    id_condicao_pagamento, status, observacoes } = req.body;
  const tipoFinal = tipo || tipoDoDocumento(cpf_cnpj);
  const erroTipo = conferirTipoDocumento(tipoFinal, cpf_cnpj);
  if (erroTipo) return res.status(400).json({ error: erroTipo });
  const [r] = await db.pool.query(
    `INSERT INTO fornecedores
       (fornecedor,tipo,nome_fantasia,cpf_cnpj,registro_geral,email,telefone,site,
        contato_responsavel,logradouro,numero,complemento,bairro,cep,id_cidade,
        id_condicao_pagamento,status,observacoes)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [fornecedor, tipoFinal, nome_fantasia||null, cpf_cnpj, registro_geral||null,
     email||null, telefone||null, site||null, contato_responsavel||null,
     logradouro||null, numero||null, complemento||null, bairro||null, cep||null,
     id_cidade||null, id_condicao_pagamento||null, status||'ATIVO', observacoes||null]
  );
  res.status(201).json({ id_fornecedor: r.insertId, mensagem: 'Fornecedor cadastrado' });
}));

router.put('/api/fornecedores/:id', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS'], 'cadastros:fornecedores'), validatePartial(schemas.fornecedor), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.fornecedor);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const [[atual]] = await db.pool.query('SELECT * FROM fornecedores WHERE id_fornecedor = ?', [req.params.id]);
  if (!atual) return res.status(404).json({ error: 'Fornecedor não encontrado' });
  if (req.body.tipo !== undefined || req.body.cpf_cnpj !== undefined) {
    const erroTipo = conferirTipoDocumento(req.body.tipo || atual.tipo, req.body.cpf_cnpj || atual.cpf_cnpj);
    if (erroTipo) return res.status(400).json({ error: erroTipo });
  }
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE fornecedores SET ${set} WHERE id_fornecedor = ?`, [...upd.values, req.params.id]);
  // Alteração de dados de fornecedor (documento, contato, condição) é ponto clássico de fraude.
  registrarAuditoria('fornecedores', req.params.id, atual, Object.fromEntries(upd.fields.map((f, i) => [f, upd.values[i]])),
    req.user.id_usuario, { ip: req.ip });
  res.json({ mensagem: 'Fornecedor atualizado' });
}));

router.delete('/api/fornecedores/:id', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [[antes]] = await db.pool.query('SELECT * FROM fornecedores WHERE id_fornecedor = ?', [req.params.id]);
  if (!antes) return res.status(404).json({ error: 'Fornecedor não encontrado' });
  await db.pool.query('DELETE FROM fornecedores WHERE id_fornecedor = ?', [req.params.id]);
  registrarExclusao('fornecedores', req.params.id, antes, req.user.id_usuario, { ip: req.ip });
  res.json({ mensagem: 'Fornecedor removido' });
}));

module.exports = router;
