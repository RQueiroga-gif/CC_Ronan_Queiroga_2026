'use strict';

const express = require('express');
const multer = require('multer');
const { parse: parseCsv } = require('csv-parse/sync');
const db = require('../config/db');
const { requirePerfil, requireSenhaConfirmacao } = require('../middleware/auth');
const { validate, validatePartial } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { asyncHandler, buildUpdate, paginatedQuery } = require('../utils/http');
const { registrarAuditoria, registrarExclusao } = require('../services/auditoria');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

const router = express.Router();

router.get('/api/produtos', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    'produtos p LEFT JOIN marcas m ON m.id_marca = p.id_marca LEFT JOIN grupos g ON g.id_grupo = p.id_grupo',
    'p.*, m.marca, g.grupo',
    ['p.produto', 'p.codigo_barras', 'p.ncm'],
    search, 'p.id_produto DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/produtos/:id', asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query('SELECT * FROM produtos WHERE id_produto = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Produto não encontrado' });
  res.json(rows[0]);
}));

// Produto sempre nasce com saldo_atual=0 (mesmo se o cliente enviar esse campo, é
// ignorado) — estoque só entra pelo módulo de Estoque (Ajuste de Estoque, venda,
// recebimento de pedido), que registra o movimento no Kardex; um saldo definido direto
// aqui não deixaria nenhum rastro em movimentacao_estoque.
router.post('/api/produtos', requirePerfil(['ESTOQUE','SUPERVISOR','COMPRAS'], 'cadastros:produtos'), validate(schemas.produto), asyncHandler(async (req, res) => {
  const { produto, codigo_barras, id_marca, id_grupo, ncm, unidade,
    peso_bruto, peso_liquido, preco_venda, custo_medio, estoque_minimo, status } = req.body;
  const [r] = await db.pool.query(
    `INSERT INTO produtos
       (produto,codigo_barras,id_marca,id_grupo,ncm,unidade,peso_bruto,peso_liquido,
        preco_venda,custo_medio,saldo_atual,estoque_minimo,status)
     VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?)`,
    [produto, codigo_barras||null, id_marca||null, id_grupo||null, ncm||null,
     unidade||null, peso_bruto||null, peso_liquido||null, preco_venda||0,
     custo_medio||0, estoque_minimo||0, status||'ATIVO']
  );
  res.status(201).json({ id_produto: r.insertId, mensagem: 'Produto cadastrado' });
}));

// Importação em massa via CSV. Colunas esperadas (cabeçalho na 1ª linha):
// produto,codigo_barras,unidade,preco_venda,custo_medio,saldo_atual,estoque_minimo
// Linhas inválidas são reportadas individualmente — as válidas são importadas mesmo assim.
router.post('/api/produtos/importar-csv', requirePerfil(['ESTOQUE','SUPERVISOR','COMPRAS'], 'cadastros:produtos'), upload.single('arquivo'), asyncHandler(async (req, res) => {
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
    const produto = (linha.produto || '').trim();
    if (!produto) { resultado.erros.push({ linha: numLinha, erro: 'Campo "produto" é obrigatório' }); continue; }
    try {
      await db.pool.query(
        `INSERT INTO produtos (produto,codigo_barras,unidade,preco_venda,custo_medio,saldo_atual,estoque_minimo,status)
         VALUES (?,?,?,?,?,?,?,?)`,
        [produto, linha.codigo_barras || null, linha.unidade || null,
         parseFloat(linha.preco_venda) || 0, parseFloat(linha.custo_medio) || 0,
         parseFloat(linha.saldo_atual) || 0, parseFloat(linha.estoque_minimo) || 0, 'ATIVO']
      );
      resultado.importados++;
    } catch (err) {
      resultado.erros.push({ linha: numLinha, erro: err.sqlMessage || err.message });
    }
  }
  res.json(resultado);
}));

router.put('/api/produtos/:id', requirePerfil(['ESTOQUE','SUPERVISOR','COMPRAS'], 'cadastros:produtos'), validatePartial(schemas.produto), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.produto);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  const [[antes]] = await db.pool.query('SELECT preco_venda, custo_medio FROM produtos WHERE id_produto = ?', [req.params.id]);
  await db.pool.query(`UPDATE produtos SET ${set} WHERE id_produto = ?`, [...upd.values, req.params.id]);
  registrarAuditoria('produtos', req.params.id, antes,
    { preco_venda: req.body.preco_venda, custo_medio: req.body.custo_medio }, req.user.id_usuario);
  res.json({ mensagem: 'Produto atualizado' });
}));

router.delete('/api/produtos/:id', strictLimiter, requirePerfil(['ESTOQUE','SUPERVISOR']), requireSenhaConfirmacao, asyncHandler(async (req, res) => {
  const [[antes]] = await db.pool.query('SELECT * FROM produtos WHERE id_produto = ?', [req.params.id]);
  if (!antes) return res.status(404).json({ error: 'Produto não encontrado' });
  await db.pool.query('DELETE FROM produtos WHERE id_produto = ?', [req.params.id]);
  registrarExclusao('produtos', req.params.id, antes, req.user.id_usuario);
  res.json({ mensagem: 'Produto removido' });
}));

// "Dar baixa": alternativa à exclusão para produto com histórico (venda, estoque,
// pedido de compra) que por isso não pode ser removido de verdade (FK) — inativa o
// produto (some das telas de venda/orçamento/estoque) preservando todo o histórico.
// Mesma confirmação de senha da exclusão, por ser uma ação sensível equivalente.
router.post('/api/produtos/:id/baixa', strictLimiter, requirePerfil(['ESTOQUE','SUPERVISOR']), requireSenhaConfirmacao, asyncHandler(async (req, res) => {
  const [[antes]] = await db.pool.query('SELECT status FROM produtos WHERE id_produto = ?', [req.params.id]);
  if (!antes) return res.status(404).json({ error: 'Produto não encontrado' });
  if (antes.status === 'INATIVO') return res.status(400).json({ error: 'Produto já está com baixa dada (inativo)' });
  await db.pool.query("UPDATE produtos SET status = 'INATIVO' WHERE id_produto = ?", [req.params.id]);
  registrarAuditoria('produtos', req.params.id, antes, { status: 'INATIVO' }, req.user.id_usuario);
  res.json({ mensagem: 'Baixa realizada — produto inativado' });
}));

// Reverte a baixa — não precisa de senha, pois reativar não é uma ação destrutiva.
router.post('/api/produtos/:id/reativar', requirePerfil(['ESTOQUE','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [[antes]] = await db.pool.query('SELECT status FROM produtos WHERE id_produto = ?', [req.params.id]);
  if (!antes) return res.status(404).json({ error: 'Produto não encontrado' });
  if (antes.status === 'ATIVO') return res.status(400).json({ error: 'Produto já está ativo' });
  await db.pool.query("UPDATE produtos SET status = 'ATIVO' WHERE id_produto = ?", [req.params.id]);
  registrarAuditoria('produtos', req.params.id, antes, { status: 'ATIVO' }, req.user.id_usuario);
  res.json({ mensagem: 'Produto reativado' });
}));

module.exports = router;
