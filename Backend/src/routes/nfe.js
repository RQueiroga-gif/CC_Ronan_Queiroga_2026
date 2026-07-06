'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate, validatePartial } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { asyncHandler, buildUpdate, paginatedQuery } = require('../utils/http');
const { gerarParcelas } = require('../services/parcelas');

const router = express.Router();

router.get('/api/nfe', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    `nfe n
     LEFT JOIN fornecedores f ON f.id_fornecedor = n.id_fornecedor
     LEFT JOIN clientes c ON c.id_cliente = n.id_cliente`,
    'n.*, f.fornecedor, c.cliente',
    ['f.fornecedor', 'c.cliente', 'n.chave_acesso'],
    search, 'n.id_nfe DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/nfe/:id', asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query('SELECT * FROM nfe WHERE id_nfe = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'NF-e não encontrada' });
  res.json(rows[0]);
}));

router.post('/api/nfe', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS','VENDAS'], 'operacoes:vendas'), validate(schemas.nfe), asyncHandler(async (req, res) => {
  const { tipo_operacao, numero, serie, modelo, id_fornecedor, id_cliente,
    id_venda, natureza_operacao, chave_acesso, protocolo,
    data_emissao, data_entrada_saida, base_calc_icms, valor_icms, base_calc_icms_st,
    valor_icms_st, valor_ipi, valor_frete, valor_seguro, valor_desconto, outras_despesas,
    valor_produtos, valor_total, id_transportador, id_veiculo, modalidade_frete,
    status, info_complementar, id_condicao_pagamento } = req.body;

  if (!tipo_operacao || !numero || !serie || !modelo)
    return res.status(400).json({ error: 'Campos obrigatórios: tipo_operacao, numero, serie, modelo' });
  if (tipo_operacao === 'ENTRADA' && !id_fornecedor)
    return res.status(400).json({ error: 'NF-e de entrada exige id_fornecedor' });
  if (tipo_operacao === 'SAIDA' && !id_cliente)
    return res.status(400).json({ error: 'NF-e de saída exige id_cliente' });

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(
      `INSERT INTO nfe
         (tipo_operacao,numero,serie,modelo,id_fornecedor,id_cliente,id_venda,
          natureza_operacao,chave_acesso,protocolo,data_emissao,data_entrada_saida,
          base_calc_icms,valor_icms,base_calc_icms_st,valor_icms_st,valor_ipi,valor_frete,
          valor_seguro,valor_desconto,outras_despesas,valor_produtos,valor_total,
          id_transportador,id_veiculo,modalidade_frete,status,info_complementar,id_usuario)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [tipo_operacao, numero, serie, modelo, id_fornecedor||null, id_cliente||null,
       id_venda||null, natureza_operacao||'VENDA',
       chave_acesso||null, protocolo||null, data_emissao||null, data_entrada_saida||null,
       base_calc_icms||0, valor_icms||0, base_calc_icms_st||0, valor_icms_st||0,
       valor_ipi||0, valor_frete||0, valor_seguro||0, valor_desconto||0, outras_despesas||0,
       valor_produtos||0, valor_total||0, id_transportador||null, id_veiculo||null,
       modalidade_frete ?? 9, status||'DIGITACAO', info_complementar||null, req.user.id_usuario||null]
    );
    const id_nfe = r.insertId;

    // Gera parcelas em contas_pagar para NF-e de ENTRADA com condição de pagamento
    if (tipo_operacao === 'ENTRADA' && id_condicao_pagamento) {
      await gerarParcelas(conn, {
        tabela: 'contas_pagar', colunaRef: 'id_nfe', idRef: id_nfe,
        id_condicao_pagamento, valor_total: valor_total || 0,
      });
    }
    await conn.commit();
    res.status(201).json({ id_nfe, mensagem: 'NF-e cadastrada' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

router.put('/api/nfe/:id', requirePerfil(['SUPERVISOR','FINANCEIRO']), validatePartial(schemas.nfe), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.nfe);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE nfe SET ${set} WHERE id_nfe = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'NF-e atualizada' });
}));

router.delete('/api/nfe/:id', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [[{ qtd }]] = await db.pool.query('SELECT COUNT(*) AS qtd FROM contas_pagar WHERE id_nfe = ?', [req.params.id]);
  if (qtd > 0) {
    // contas_pagar.id_nfe é ON DELETE CASCADE: sem essa checagem, excluir a NF-e apagaria
    // silenciosamente as parcelas financeiras já geradas a partir dela.
    return res.status(409).json({ error: 'Existem contas a pagar geradas a partir desta NF-e — não é possível excluir' });
  }
  await db.pool.query('DELETE FROM nfe WHERE id_nfe = ?', [req.params.id]);
  res.json({ mensagem: 'NF-e removida' });
}));

// ─── ITENS DA NF-e ─────────────────────────────────────────────────────────────
router.get('/api/nfe/:id/itens', asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT i.*, p.produto, p.unidade FROM itens_nfe i
     JOIN produtos p ON p.id_produto = i.id_produto
     WHERE i.id_nfe = ? ORDER BY i.id_produto`,
    [req.params.id]
  );
  res.json(rows);
}));

router.post('/api/nfe/:id/itens', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS','VENDAS'], 'operacoes:vendas'), validate(schemas.nfe_item), asyncHandler(async (req, res) => {
  const { id_produto, cfop, csosn, quantidade, valor_unitario, valor_desconto,
    aliquota_icms, valor_icms, base_calc_icms, aliquota_ipi, valor_ipi } = req.body;
  if (!id_produto || !quantidade) return res.status(400).json({ error: 'id_produto e quantidade são obrigatórios' });
  const [[{ proximo_num }]] = await db.pool.query(
    'SELECT COALESCE(MAX(num_item), 0) + 1 AS proximo_num FROM itens_nfe WHERE id_nfe = ?', [req.params.id]
  );
  await db.pool.query(
    `INSERT INTO itens_nfe
       (id_nfe,num_item,id_produto,cfop,csosn,quantidade,valor_unitario,valor_desconto,
        aliquota_icms,valor_icms,base_calc_icms,aliquota_ipi,valor_ipi)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [req.params.id, proximo_num, id_produto, cfop||null, csosn||null, quantidade, valor_unitario||0,
     valor_desconto||0, aliquota_icms||0, valor_icms||0, base_calc_icms||0, aliquota_ipi||0, valor_ipi||0]
  );
  res.status(201).json({ mensagem: 'Item adicionado à NF-e' });
}));

router.delete('/api/nfe/:id/itens/:numItem', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM itens_nfe WHERE id_nfe = ? AND num_item = ?', [req.params.id, req.params.numItem]);
  res.json({ mensagem: 'Item removido' });
}));

module.exports = router;
