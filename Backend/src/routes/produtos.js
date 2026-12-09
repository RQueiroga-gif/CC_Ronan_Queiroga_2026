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
const { registrarAuditoria, registrarExclusao, auditar } = require('../services/auditoria');
const { ehGestor } = require('../config/governanca');
const { emTransacao } = require('../utils/transacao');
const { Produto } = require('../models');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

const router = express.Router();

// Custo médio é dado sensível (revela a margem): só quem trabalha com estoque, compras,
// financeiro ou gestão o vê. Vendedor/atendente recebem a lista sem ele.
const PERFIS_VEEM_CUSTO = ['ADMIN', 'SUPERVISOR', 'FINANCEIRO', 'ESTOQUE', 'COMPRAS'];
const MODULOS_VEEM_CUSTO = ['operacoes:estoque', 'operacoes:compras', 'cadastros:produtos'];
const podeVerCusto = (user) => PERFIS_VEEM_CUSTO.includes(user?.perfil)
  || (user?.permissoesExtra || []).some((m) => MODULOS_VEEM_CUSTO.includes(m));
const semCusto = (p) => { const { custo_medio, ...resto } = p; return resto; }; // eslint-disable-line no-unused-vars

router.get('/api/produtos', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    'vw_produtos p LEFT JOIN marcas m ON m.id_marca = p.id_marca LEFT JOIN grupos g ON g.id_grupo = p.id_grupo',
    'p.*, m.marca, g.grupo',
    ['p.produto', 'p.codigo_barras', 'p.ncm'],
    search, 'p.id_produto DESC', page, limit
  );
  res.json({ data: podeVerCusto(req.user) ? rows : rows.map(semCusto), total, page, limit });
}));

router.get('/api/produtos/:id', asyncHandler(async (req, res) => {
  const produto = await Produto.buscar(db.pool, req.params.id);
  if (!produto) return res.status(404).json({ error: 'Produto não encontrado' });
  res.json(podeVerCusto(req.user) ? produto : semCusto(produto));
}));

// Produto sempre nasce com saldo_atual=0 (mesmo se o cliente enviar esse campo, é
// ignorado) — estoque só entra pelo módulo de Estoque (Ajuste de Estoque, venda,
// recebimento de pedido), que registra o movimento no Kardex; um saldo definido direto
// aqui não deixaria nenhum rastro em movimentacao_estoque.
router.post('/api/produtos', requirePerfil(['ESTOQUE','SUPERVISOR','COMPRAS'], 'cadastros:produtos'), validate(schemas.produto), asyncHandler(async (req, res) => {
  const id_produto = await emTransacao((conn) => Produto.criar(conn, { ...req.body, saldo_atual: 0 }));
  res.status(201).json({ id_produto, mensagem: 'Produto cadastrado' });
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

  // Saldo da planilha: só gestor, e como INVENTARIO no kardex (com auditoria). Para os demais
  // perfis o produto é cadastrado com saldo 0 e o saldo informado é ignorado (com aviso).
  const gestor = ehGestor(req.user);
  const resultado = { importados: 0, erros: [], avisos: [] };
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    const numLinha = i + 2;
    const produto = (linha.produto || '').trim();
    if (!produto) { resultado.erros.push({ linha: numLinha, erro: 'Campo "produto" é obrigatório' }); continue; }
    const saldo = parseFloat(linha.saldo_atual) || 0;
    try {
      await emTransacao(async (conn) => {
        const codProd = await Produto.criar(conn, {
          produto, codigo_barras: linha.codigo_barras, unidade: linha.unidade,
          preco_venda: parseFloat(linha.preco_venda) || 0, custo_medio: parseFloat(linha.custo_medio) || 0,
          estoque_minimo: parseFloat(linha.estoque_minimo) || 0,
        });
        if (saldo > 0 && gestor) {
          // custo_unitario NULL: o trigger usa o custo médio informado no cadastro.
          const [m] = await conn.query(
            `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,custo_unitario,id_usuario,motivo,observacao)
             VALUES (?, 'ENTRADA', 'INVENTARIO', ?, NULL, ?, 'INVENTARIO', 'Saldo inicial — importação CSV')`,
            [codProd, saldo, req.user.id_usuario || null]
          );
          await auditar(conn, {
            entidade: 'estoque', id_registro: codProd, campo: `ajuste ENTRADA #${m.insertId}`,
            antes: 0, depois: saldo, motivo: 'INVENTARIO: saldo inicial — importação CSV', req,
          });
        }
      });
      resultado.importados++;
      if (saldo > 0 && !gestor)
        resultado.avisos.push({ linha: numLinha, aviso: `Saldo ${saldo} ignorado — a entrada vem pela compra ou por inventário de um supervisor` });
    } catch (err) {
      resultado.erros.push({ linha: numLinha, erro: err.sqlMessage || err.message });
    }
  }
  res.json(resultado);
}));

router.put('/api/produtos/:id', requirePerfil(['ESTOQUE','SUPERVISOR','COMPRAS'], 'cadastros:produtos'), validatePartial(schemas.produto), asyncHandler(async (req, res) => {
  const antes = await Produto.buscar(db.pool, req.params.id);
  if (!antes) return res.status(404).json({ error: 'Produto não encontrado' });
  // Custo médio é resultado do kardex (compras) — editá-lo à mão manipulava margem e DRE.
  // Ele só é informado no cadastro do produto novo (saldo zero); aqui, mudar é recusado.
  if (req.body.custo_medio !== undefined && Number(req.body.custo_medio) !== Number(antes.custo_medio))
    return res.status(400).json({ error: 'O custo médio é calculado pelo sistema a partir das compras e não pode ser editado' });
  const upd = buildUpdate(req.body, FIELDS.produto);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const dados = Object.fromEntries(upd.fields.map((f, i) => [f, upd.values[i]]));
  await emTransacao((conn) => Produto.atualizar(conn, req.params.id, dados));
  // Todo campo alterado vai para a auditoria (antes só preço/custo).
  registrarAuditoria('produtos', req.params.id, antes, dados, req.user.id_usuario, { ip: req.ip });
  res.json({ mensagem: 'Produto atualizado' });
}));

router.delete('/api/produtos/:id', strictLimiter, requirePerfil(['ESTOQUE','SUPERVISOR']), requireSenhaConfirmacao, asyncHandler(async (req, res) => {
  const antes = await Produto.buscar(db.pool, req.params.id);
  if (!antes) return res.status(404).json({ error: 'Produto não encontrado' });
  await Produto.excluir(db.pool, req.params.id);
  registrarExclusao('produtos', req.params.id, antes, req.user.id_usuario);
  res.json({ mensagem: 'Produto removido' });
}));

// "Dar baixa": alternativa à exclusão para produto com histórico (venda, estoque,
// pedido de compra) que por isso não pode ser removido de verdade (FK) — inativa o
// produto (some das telas de venda/orçamento/estoque) preservando todo o histórico.
// Mesma confirmação de senha da exclusão, por ser uma ação sensível equivalente.
router.post('/api/produtos/:id/baixa', strictLimiter, requirePerfil(['ESTOQUE','SUPERVISOR']), requireSenhaConfirmacao, asyncHandler(async (req, res) => {
  const antes = await Produto.buscar(db.pool, req.params.id);
  if (!antes) return res.status(404).json({ error: 'Produto não encontrado' });
  if (antes.status === 'INATIVO') return res.status(400).json({ error: 'Produto já está com baixa dada (inativo)' });
  await Produto.definirStatus(db.pool, req.params.id, 'INATIVO');
  registrarAuditoria('produtos', req.params.id, antes, { status: 'INATIVO' }, req.user.id_usuario);
  res.json({ mensagem: 'Baixa realizada — produto inativado' });
}));

// Reverte a baixa — não precisa de senha, pois reativar não é uma ação destrutiva.
router.post('/api/produtos/:id/reativar', requirePerfil(['ESTOQUE','SUPERVISOR']), asyncHandler(async (req, res) => {
  const antes = await Produto.buscar(db.pool, req.params.id);
  if (!antes) return res.status(404).json({ error: 'Produto não encontrado' });
  if (antes.status === 'ATIVO') return res.status(400).json({ error: 'Produto já está ativo' });
  await Produto.definirStatus(db.pool, req.params.id, 'ATIVO');
  registrarAuditoria('produtos', req.params.id, antes, { status: 'ATIVO' }, req.user.id_usuario);
  res.json({ mensagem: 'Produto reativado' });
}));

module.exports = router;
