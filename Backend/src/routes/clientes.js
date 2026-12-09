'use strict';

const express = require('express');
const multer = require('multer');
const { parse: parseCsv } = require('csv-parse/sync');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate, validatePartial } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { validarCPF, validarCNPJ, validarCpfCnpjMiddleware } = require('../validations/cpfCnpj');
const { asyncHandler, buildUpdate, paginatedQuery, csvLinha } = require('../utils/http');
const { enviarExcel } = require('../utils/excel');
const { registrarAuditoria, registrarExclusao } = require('../services/auditoria');
const { ehGestor } = require('../config/governanca');

// Limite de crédito é decisão financeira: quem vende não pode aumentar o crédito do próprio cliente.
const podeDefinirCredito = (user) => ehGestor(user) || user?.perfil === 'FINANCEIRO';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

const router = express.Router();

// Leitura restrita a quem trabalha com o módulo (antes qualquer usuário logado lia tudo:
// custos, dados pessoais de clientes, financeiro). Permissões extras também liberam.
const LER_CLIENTES = requirePerfil(['ATENDENTE','SUPERVISOR','FINANCEIRO','VENDAS'], ['cadastros:clientes','operacoes:vendas','operacoes:orcamentos']);

router.get('/api/clientes/export.csv', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query('SELECT * FROM clientes ORDER BY id_cliente');
  const header = Object.keys(rows[0] || {}).join(',') + '\n';
  const csv = rows.map(csvLinha).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="clientes.csv"');
  res.send(header + csv);
}));

router.get('/api/clientes/export.xlsx', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT c.id_cliente, c.cliente, c.nome_fantasia, c.cpf_cnpj, c.tipo, c.email, c.telefone, c.celular,
            ci.cidade, es.uf, c.limite_credito, c.status
     FROM clientes c
     LEFT JOIN cidades ci ON ci.id_cidade = c.id_cidade
     LEFT JOIN estados es ON es.id_estado = ci.id_estado
     ORDER BY c.id_cliente`
  );
  await enviarExcel(res, 'clientes.xlsx', [
    { header: 'ID', key: 'id_cliente' },
    { header: 'Cliente', key: 'cliente' },
    { header: 'Nome Fantasia', key: 'nome_fantasia' },
    { header: 'CPF/CNPJ', key: 'cpf_cnpj' },
    { header: 'Tipo', key: 'tipo' },
    { header: 'E-mail', key: 'email' },
    { header: 'Telefone', key: 'telefone' },
    { header: 'Celular', key: 'celular' },
    { header: 'Cidade', key: 'cidade' },
    { header: 'UF', key: 'uf' },
    { header: 'Limite de Crédito', key: 'limite_credito' },
    { header: 'Status', key: 'status' },
  ], rows);
}));

router.get('/api/clientes', LER_CLIENTES, asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    'clientes c LEFT JOIN cidades ci ON ci.id_cidade = c.id_cidade LEFT JOIN estados e ON e.id_estado = ci.id_estado',
    'c.*, ci.cidade, e.uf',
    ['c.cliente', 'c.cpf_cnpj'],
    search, 'c.id_cliente DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/clientes/:id', LER_CLIENTES, asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query('SELECT * FROM clientes WHERE id_cliente = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Cliente não encontrado' });
  res.json(rows[0]);
}));

router.post('/api/clientes', requirePerfil(['ATENDENTE','SUPERVISOR','FINANCEIRO','VENDAS'], 'cadastros:clientes'), validate(schemas.cliente), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const { cliente, nome_fantasia, cpf_cnpj, tipo, rg_ins_est, data_nascimento, email, telefone,
    celular, site, logradouro, numero, complemento, bairro, cep, id_cidade,
    limite_credito, id_condicao_pagamento, status, observacoes } = req.body;
  if (!telefone && !celular) return res.status(400).json({ error: 'Informe telefone ou celular' });
  const [r] = await db.pool.query(
    `INSERT INTO clientes
       (cliente,nome_fantasia,cpf_cnpj,tipo,rg_ins_est,data_nascimento,email,telefone,
        celular,site,logradouro,numero,complemento,bairro,cep,id_cidade,
        limite_credito,id_condicao_pagamento,status,observacoes)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [cliente, nome_fantasia||null, cpf_cnpj, tipo||'FISICA', rg_ins_est||null, data_nascimento||null,
     email||null, telefone||null, celular||null, site||null, logradouro||null, numero||null, complemento||null,
     bairro||null, cep||null, id_cidade||null, limite_credito||0,
     id_condicao_pagamento||null, status||'ATIVO', observacoes||null]
  );
  res.status(201).json({ id_cliente: r.insertId, mensagem: 'Cliente cadastrado' });
}));

// Importação em massa via CSV. Colunas esperadas (cabeçalho na 1ª linha):
// cliente,tipo,cpf_cnpj,email,telefone,cep,logradouro,numero,bairro
// Linhas inválidas são reportadas individualmente — as válidas são importadas mesmo assim.
router.post('/api/clientes/importar-csv', requirePerfil(['ATENDENTE','SUPERVISOR','FINANCEIRO','VENDAS'], 'cadastros:clientes'), upload.single('arquivo'), asyncHandler(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Envie um arquivo CSV no campo "arquivo"' });
  let linhas;
  try {
    linhas = parseCsv(req.file.buffer, { columns: true, skip_empty_lines: true, trim: true, bom: true });
  } catch (e) {
    return res.status(400).json({ error: `CSV inválido: ${e.message}` });
  }
  if (!linhas.length) return res.status(400).json({ error: 'CSV vazio ou sem cabeçalho reconhecido' });

  const resultado = { importados: 0, erros: [] };
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    const numLinha = i + 2;
    const cliente = (linha.cliente || '').trim();
    const docDigitos = (linha.cpf_cnpj || '').replace(/\D/g, '');
    if (!cliente) { resultado.erros.push({ linha: numLinha, erro: 'Campo "cliente" é obrigatório' }); continue; }
    const docValido = docDigitos.length === 11 ? validarCPF(docDigitos) : docDigitos.length === 14 ? validarCNPJ(docDigitos) : false;
    if (!docValido) { resultado.erros.push({ linha: numLinha, erro: 'CPF/CNPJ ausente ou inválido' }); continue; }
    try {
      await db.pool.query(
        `INSERT INTO clientes (cliente,tipo,cpf_cnpj,email,telefone,cep,logradouro,numero,bairro,status)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [cliente, docDigitos.length === 14 ? 'JURIDICA' : 'FISICA', docDigitos,
         linha.email || null, (linha.telefone || '').replace(/\D/g, '') || null, (linha.cep || '').replace(/\D/g, '') || null,
         linha.logradouro || null, linha.numero || null, linha.bairro || null, 'ATIVO']
      );
      resultado.importados++;
    } catch (err) {
      resultado.erros.push({ linha: numLinha, erro: err.sqlMessage || err.message });
    }
  }
  res.json(resultado);
}));

router.put('/api/clientes/:id', requirePerfil(['ATENDENTE','SUPERVISOR','FINANCEIRO','VENDAS'], 'cadastros:clientes'), validatePartial(schemas.cliente), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.cliente);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const [[antes]] = await db.pool.query('SELECT * FROM clientes WHERE id_cliente = ?', [req.params.id]);
  if (!antes) return res.status(404).json({ error: 'Cliente não encontrado' });
  if (req.body.limite_credito !== undefined && Number(req.body.limite_credito) !== Number(antes.limite_credito) && !podeDefinirCredito(req.user))
    return res.status(403).json({ error: 'Somente o financeiro ou um supervisor pode alterar o limite de crédito' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE clientes SET ${set} WHERE id_cliente = ?`, [...upd.values, req.params.id]);
  registrarAuditoria('clientes', req.params.id, antes, Object.fromEntries(upd.fields.map((f, i) => [f, upd.values[i]])),
    req.user.id_usuario, { ip: req.ip });
  res.json({ mensagem: 'Cliente atualizado' });
}));

// Excluir cliente deixou de ser permitido ao atendente; fica um retrato do registro na auditoria.
router.delete('/api/clientes/:id', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [[antes]] = await db.pool.query('SELECT * FROM clientes WHERE id_cliente = ?', [req.params.id]);
  if (!antes) return res.status(404).json({ error: 'Cliente não encontrado' });
  await db.pool.query('DELETE FROM clientes WHERE id_cliente = ?', [req.params.id]);
  registrarExclusao('clientes', req.params.id, antes, req.user.id_usuario, { ip: req.ip });
  res.json({ mensagem: 'Cliente removido' });
}));

module.exports = router;
