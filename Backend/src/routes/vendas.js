'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas, FIELDS } = require('../validations/schemas');
const { asyncHandler, buildUpdate, paginatedQuery, csvLinha } = require('../utils/http');
const { gerarParcelas, proximoNumero } = require('../services/parcelas');
const { getCaixaAberto, registrarMovimento } = require('../services/caixa');
const { notificarEstoqueCritico } = require('../services/notificacoes');
const { enviarExcel } = require('../utils/excel');

const router = express.Router();

router.get('/api/vendas/export.csv', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT v.*, c.cliente FROM vendas v JOIN clientes c ON c.id_cliente = v.id_cliente ORDER BY v.id_venda`
  );
  const header = Object.keys(rows[0] || {}).join(',') + '\n';
  const csv = rows.map(csvLinha).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="vendas.csv"');
  res.send(header + csv);
}));

router.get('/api/vendas/export.xlsx', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT v.id_venda, v.data_venda, c.cliente, f.funcionario AS vendedor, v.status,
            v.valor_bruto, v.valor_desconto, v.valor_frete, v.valor_total
     FROM vendas v
     JOIN clientes c ON c.id_cliente = v.id_cliente
     LEFT JOIN funcionarios f ON f.id_funcionario = v.id_funcionario
     ORDER BY v.id_venda`
  );
  await enviarExcel(res, 'vendas.xlsx', [
    { header: 'ID', key: 'id_venda' },
    { header: 'Data', key: 'data_venda' },
    { header: 'Cliente', key: 'cliente' },
    { header: 'Vendedor', key: 'vendedor' },
    { header: 'Status', key: 'status' },
    { header: 'Valor Bruto', key: 'valor_bruto' },
    { header: 'Desconto', key: 'valor_desconto' },
    { header: 'Frete', key: 'valor_frete' },
    { header: 'Valor Total', key: 'valor_total' },
  ], rows);
}));

router.get('/api/vendas', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    `vendas v
     JOIN clientes c ON c.id_cliente = v.id_cliente
     LEFT JOIN funcionarios f ON f.id_funcionario = v.id_funcionario`,
    'v.*, c.cliente, f.funcionario',
    ['c.cliente'],
    search, 'v.id_venda DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/vendas/:id', asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT v.*, n.numero AS numero_nfe, n.status AS status_nfe
     FROM vendas v LEFT JOIN nfe n ON n.id_venda = v.id_venda
     WHERE v.id_venda = ?`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Venda não encontrada' });
  const [itens] = await db.pool.query(
    'SELECT i.*, p.produto FROM itens_venda i JOIN produtos p ON p.id_produto = i.id_produto WHERE i.id_venda = ?',
    [req.params.id]
  );
  res.json({ ...rows[0], itens });
}));

router.post('/api/vendas', requirePerfil(['ATENDENTE','SUPERVISOR','VENDAS','FINANCEIRO'], 'operacoes:vendas'), validate(schemas.venda), asyncHandler(async (req, res) => {
  const { venda: vendaData, itens } = req.body;
  if (!vendaData || !Array.isArray(itens) || !itens.length)
    return res.status(400).json({ error: 'Informe os dados da venda e ao menos um item' });
  if (!vendaData.id_cliente || !vendaData.id_funcionario)
    return res.status(400).json({ error: 'id_cliente e id_funcionario são obrigatórios' });

  const [[cliRow]] = await db.pool.query('SELECT id_cliente FROM clientes WHERE id_cliente = ?', [vendaData.id_cliente]);
  if (!cliRow) return res.status(400).json({ error: 'Cliente não encontrado' });

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();

    // Valida estoque e trava os produtos — soma a quantidade por produto antes de checar,
    // senão o mesmo produto repetido em duas linhas do carrinho passaria duas vezes contra
    // o mesmo saldo ainda não decrementado (a baixa real só acontece depois, via trigger).
    const qtdPorProduto = new Map();
    for (const it of itens) {
      qtdPorProduto.set(it.id_produto, (qtdPorProduto.get(it.id_produto) || 0) + parseFloat(it.quantidade));
    }
    for (const [id_produto, qtdTotal] of qtdPorProduto) {
      const [prodRows] = await conn.query(
        'SELECT saldo_atual, produto, estoque_minimo FROM produtos WHERE id_produto = ? FOR UPDATE', [id_produto]
      );
      if (!prodRows.length) { await conn.rollback(); return res.status(404).json({ error: `Produto ${id_produto} não encontrado` }); }
      if (parseFloat(prodRows[0].saldo_atual) < qtdTotal) {
        await conn.rollback();
        return res.status(400).json({ error: `Estoque insuficiente para "${prodRows[0].produto}". Disponível: ${prodRows[0].saldo_atual}` });
      }
      await notificarEstoqueCritico(conn, {
        produto: prodRows[0].produto,
        saldo_atual: parseFloat(prodRows[0].saldo_atual) - qtdTotal,
        estoque_minimo: prodRows[0].estoque_minimo,
      });
    }

    const { id_cliente, id_funcionario, id_condicao_pagamento, id_forma_pagamento, status,
      valor_bruto, valor_desconto, valor_frete, valor_total, observacoes } = vendaData;

    const [rv] = await conn.query(
      `INSERT INTO vendas
         (id_cliente,id_funcionario,id_condicao_pagamento,id_forma_pagamento,id_usuario,status,
          valor_bruto,valor_desconto,valor_frete,valor_total,observacoes)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [id_cliente, id_funcionario, id_condicao_pagamento||null, id_forma_pagamento||null, req.user.id_usuario,
       status||'CONFIRMADA', valor_bruto||0, valor_desconto||0, valor_frete||0,
       valor_total||0, observacoes||null]
    );
    const id_venda = rv.insertId;

    for (let idx = 0; idx < itens.length; idx++) {
      const it = itens[idx];
      const { id_produto, quantidade, preco_unitario_aplicado, valor_desconto: desc } = it;
      await conn.query(
        'INSERT INTO itens_venda (id_venda,num_item,id_produto,quantidade,preco_unitario_aplicado,valor_desconto) VALUES (?,?,?,?,?,?)',
        [id_venda, idx + 1, id_produto, quantidade, preco_unitario_aplicado||0, desc||0]
      );
      // O trigger trg_mov_estoque_ai atualiza saldo_atual automaticamente
      await conn.query(
        `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_venda,id_usuario)
         VALUES (?,?,?,?,?,?)`,
        [id_produto, 'SAIDA', 'VENDA', quantidade, id_venda, req.user.id_usuario||null]
      );
    }

    // Gera a NF-e de saída automaticamente para a venda, igual ao que já acontece para o
    // pedido de compra recebido (nfe de entrada) — sem isso, toda venda ficava sem nenhum
    // documento fiscal vinculado.
    let id_nfe = null, numero_nfe = null;
    if (status !== 'ORCAMENTO') {
      numero_nfe = await proximoNumero(conn, 'nfe_saida');
      const [rNfe] = await conn.query(
        `INSERT INTO nfe (tipo_operacao,numero,serie,modelo,id_cliente,id_venda,natureza_operacao,
           data_emissao,valor_produtos,valor_desconto,valor_frete,valor_total,status,info_complementar,id_usuario)
         VALUES ('SAIDA',?,1,55,?,?,?,CURDATE(),?,?,?,?,?,?,?)`,
        [numero_nfe, id_cliente, id_venda, 'VENDA', valor_bruto || 0, valor_desconto || 0,
         valor_frete || 0, valor_total || 0, 'AUTORIZADA',
         `Gerada automaticamente pela Venda #${id_venda}`, req.user.id_usuario || null]
      );
      id_nfe = rNfe.insertId;
      for (let idx = 0; idx < itens.length; idx++) {
        const it = itens[idx];
        await conn.query(
          'INSERT INTO itens_nfe (id_nfe,num_item,id_produto,quantidade,valor_unitario) VALUES (?,?,?,?,?)',
          [id_nfe, idx + 1, it.id_produto, it.quantidade, it.preco_unitario_aplicado || 0]
        );
      }
    }

    // Gera parcelas em contas_receber com base na condição de pagamento
    if (id_condicao_pagamento) {
      await gerarParcelas(conn, {
        tabela: 'contas_receber', colunaRef: 'id_venda', idRef: id_venda,
        id_condicao_pagamento, valor_total: valor_total || 0,
      });
    }

    // Venda à vista (sem condição de pagamento/parcelamento) com forma de pagamento
    // informada lança sozinha uma entrada no caixa aberto — sem isso, o caixa nunca
    // sabia que uma venda em dinheiro/cartão/pix tinha acontecido.
    let avisoCaixa = null;
    if (!id_condicao_pagamento && id_forma_pagamento) {
      const caixaAberto = await getCaixaAberto(conn);
      if (caixaAberto) {
        await registrarMovimento(conn, {
          id_caixa: caixaAberto.id_caixa, tipo: 'ENTRADA', valor: valor_total || 0,
          descricao: `Venda #${id_venda}`, id_forma_pagamento, id_venda,
          id_usuario: req.user.id_usuario,
        });
      } else {
        avisoCaixa = 'Venda registrada, mas não há caixa aberto — o valor não entrou em nenhuma sessão de caixa.';
      }
    }

    await conn.commit();
    res.status(201).json({ id_venda, id_nfe, numero_nfe, mensagem: 'Venda registrada com sucesso', aviso_caixa: avisoCaixa });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

router.put('/api/vendas/:id', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  if (req.body.status === 'CANCELADA') {
    return res.status(400).json({ error: 'Use POST /api/vendas/:id/cancelar para cancelar uma venda (estorna estoque e parcelas)' });
  }
  const upd = buildUpdate(req.body, FIELDS.venda);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE vendas SET ${set} WHERE id_venda = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Venda atualizada' });
}));

// Cancela uma venda: estorna o estoque de cada item (ENTRADA compensatória),
// cancela as parcelas de contas_receber ainda em aberto e, se a venda tinha gerado
// uma entrada de caixa (venda à vista), lança a saída compensatória no caixa
// ATUALMENTE aberto — nunca no caixa original, que pode já estar fechado/conferido.
router.post('/api/vendas/:id/cancelar', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[venda]] = await conn.query('SELECT * FROM vendas WHERE id_venda = ? FOR UPDATE', [req.params.id]);
    if (!venda) { await conn.rollback(); return res.status(404).json({ error: 'Venda não encontrada' }); }
    if (venda.status === 'CANCELADA') { await conn.rollback(); return res.status(400).json({ error: 'Venda já está cancelada' }); }

    const [itens] = await conn.query('SELECT * FROM itens_venda WHERE id_venda = ?', [req.params.id]);
    for (const it of itens) {
      await conn.query(
        'INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_venda,id_usuario) VALUES (?,?,?,?,?,?)',
        [it.id_produto, 'ENTRADA', 'DEVOLUCAO', it.quantidade, req.params.id, req.user.id_usuario || null]
      );
    }
    await conn.query(
      "UPDATE contas_receber SET status='CANCELADA' WHERE id_venda=? AND status='ABERTA'",
      [req.params.id]
    );
    await conn.query(
      "UPDATE nfe SET status='CANCELADA' WHERE id_venda=? AND status != 'CANCELADA'",
      [req.params.id]
    );

    let avisoCaixa = null;
    const [[movimentoOriginal]] = await conn.query(
      "SELECT * FROM caixa_movimentos WHERE id_venda = ? AND tipo = 'ENTRADA' LIMIT 1",
      [req.params.id]
    );
    if (movimentoOriginal) {
      const caixaAberto = await getCaixaAberto(conn);
      if (caixaAberto) {
        await registrarMovimento(conn, {
          id_caixa: caixaAberto.id_caixa, tipo: 'SAIDA', valor: movimentoOriginal.valor,
          descricao: `Estorno da venda #${req.params.id}`, id_forma_pagamento: movimentoOriginal.id_forma_pagamento,
          id_venda: req.params.id, id_usuario: req.user.id_usuario,
        });
      } else {
        avisoCaixa = 'Venda cancelada, mas não há caixa aberto para lançar a saída do estorno — registre manualmente quando abrir o caixa.';
      }
    }

    await conn.query("UPDATE vendas SET status='CANCELADA' WHERE id_venda=?", [req.params.id]);
    await conn.commit();
    res.json({ mensagem: 'Venda cancelada — estoque e parcelas estornados', aviso_caixa: avisoCaixa });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

module.exports = router;
