'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');
const { getCaixaAberto, registrarMovimento } = require('../services/caixa');

const router = express.Router();

const PERFIS_CAIXA = ['ADMIN', 'SUPERVISOR', 'FINANCEIRO', 'VENDAS', 'ATENDENTE'];

// Junta o nome da forma de pagamento e o número da venda de origem (quando houver) —
// sem isso, os movimentos só mostravam o id_forma_pagamento/id_venda crus.
const SELECT_MOVIMENTOS = `
  SELECT cm.*, fp.forma_pagamento
  FROM caixa_movimentos cm
  LEFT JOIN formas_pagamento fp ON fp.id_forma_pagamento = cm.id_forma_pagamento
  WHERE cm.id_caixa = ?
  ORDER BY cm.id_movimento DESC
`;

router.get('/api/caixa/aberto', requirePerfil(PERFIS_CAIXA, 'operacoes:caixa'), asyncHandler(async (req, res) => {
  const [[caixa]] = await db.pool.query(
    'SELECT * FROM caixas WHERE status = ? ORDER BY id_caixa DESC LIMIT 1',
    ['ABERTO']
  );
  const [movimentos] = await db.pool.query(SELECT_MOVIMENTOS, [caixa?.id_caixa]);
  res.json({ caixa_aberta: Boolean(caixa), caixa, movimentos });
}));

router.post('/api/caixa/abrir', requirePerfil(PERFIS_CAIXA, 'operacoes:caixa'), asyncHandler(async (req, res) => {
  const valorInicial = Number(req.body.valor_inicial || 0);
  const observacoes = req.body.observacoes || null;

  const [[caixaAberto]] = await db.pool.query(
    'SELECT id_caixa FROM caixas WHERE status = ? LIMIT 1',
    ['ABERTO']
  );
  if (caixaAberto) {
    return res.status(409).json({ error: 'Já existe um caixa aberto. Feche o atual antes de abrir outro.' });
  }

  const [result] = await db.pool.query(
    `INSERT INTO caixas (id_usuario_abertura, valor_inicial, valor_atual, status, observacoes)
     VALUES (?, ?, ?, 'ABERTO', ?)`,
    [req.user.id_usuario, valorInicial, valorInicial, observacoes]
  );

  const [[caixa]] = await db.pool.query('SELECT * FROM caixas WHERE id_caixa = ?', [result.insertId]);
  res.status(201).json({ mensagem: 'Caixa aberto com sucesso', caixa });
}));

router.post('/api/caixa/movimentos', requirePerfil(PERFIS_CAIXA, 'operacoes:caixa'), asyncHandler(async (req, res) => {
  const tipo = String(req.body.tipo || '').toUpperCase();
  const valor = Number(req.body.valor || 0);
  const descricao = req.body.descricao || null;
  const id_forma_pagamento = req.body.id_forma_pagamento || null;

  if (!['ENTRADA', 'SAIDA'].includes(tipo) || !Number.isFinite(valor) || valor <= 0) {
    return res.status(400).json({ error: 'Informe um tipo e um valor válidos para o movimento.' });
  }

  // registrarMovimento() trava a linha do caixa com FOR UPDATE — só tem efeito de
  // verdade dentro de uma transação explícita (autocommit soltaria o lock na hora).
  const conn = await db.pool.getConnection();
  let id_movimento, caixaId;
  try {
    await conn.beginTransaction();
    const caixa = await getCaixaAberto(conn);
    if (!caixa) {
      await conn.rollback();
      return res.status(404).json({ error: 'Nenhum caixa aberto. Abra um caixa antes de registrar movimentos.' });
    }
    caixaId = caixa.id_caixa;
    ({ id_movimento } = await registrarMovimento(conn, {
      id_caixa: caixaId, tipo, valor, descricao, id_forma_pagamento,
      id_usuario: req.user.id_usuario,
    }));
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const [[caixaAtual]] = await db.pool.query('SELECT * FROM caixas WHERE id_caixa = ?', [caixaId]);
  const [movimentos] = await db.pool.query(SELECT_MOVIMENTOS, [caixaId]);

  res.status(201).json({ mensagem: 'Movimento registrado', caixa: caixaAtual, movimento: { id_movimento }, movimentos });
}));

router.post('/api/caixa/fechar', requirePerfil(PERFIS_CAIXA, 'operacoes:caixa'), asyncHandler(async (req, res) => {
  const observacoes = req.body.observacoes || null;
  const valorContado = Number(req.body.valor_contado);
  if (!Number.isFinite(valorContado) || valorContado < 0) {
    return res.status(400).json({ error: 'Informe o valor contado em caixa para fechar.' });
  }

  // Trava a linha do caixa para calcular a diferença contra o valor_atual "de verdade" no
  // instante do fechamento — sem isso, um movimento registrado bem na hora do fechamento
  // poderia ficar de fora da conferência.
  const conn = await db.pool.getConnection();
  let caixaId;
  try {
    await conn.beginTransaction();
    const [[caixa]] = await conn.query(
      "SELECT * FROM caixas WHERE status = 'ABERTO' ORDER BY id_caixa DESC LIMIT 1 FOR UPDATE"
    );
    if (!caixa) {
      await conn.rollback();
      return res.status(404).json({ error: 'Nenhum caixa aberto para fechar.' });
    }
    caixaId = caixa.id_caixa;
    const diferenca = (valorContado - Number(caixa.valor_atual)).toFixed(2);
    await conn.query(
      `UPDATE caixas
       SET status = 'FECHADO', data_fechamento = NOW(), id_usuario_fechamento = ?,
           valor_contado = ?, diferenca = ?, observacoes = COALESCE(?, observacoes)
       WHERE id_caixa = ?`,
      [req.user.id_usuario, valorContado, diferenca, observacoes, caixaId]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  const [[caixaAtual]] = await db.pool.query('SELECT * FROM caixas WHERE id_caixa = ?', [caixaId]);
  res.json({ mensagem: 'Caixa fechado com sucesso', caixa: caixaAtual });
}));

router.get('/api/caixa/resumo', requirePerfil(PERFIS_CAIXA, 'operacoes:caixa'), asyncHandler(async (req, res) => {
  const [[caixa]] = await db.pool.query(
    'SELECT * FROM caixas WHERE status = ? ORDER BY id_caixa DESC LIMIT 1',
    ['ABERTO']
  );
  const [movimentos] = caixa
    ? await db.pool.query(`${SELECT_MOVIMENTOS} LIMIT 50`, [caixa.id_caixa])
    : [ [] ];
  const [[{ totalMovimentos }]] = caixa
    ? await db.pool.query('SELECT COUNT(*) AS totalMovimentos FROM caixa_movimentos WHERE id_caixa = ?', [caixa.id_caixa])
    : [[{ totalMovimentos: 0 }]];
  const [[ultimoFechado]] = await db.pool.query(
    'SELECT * FROM caixas WHERE status = ? ORDER BY id_caixa DESC LIMIT 1',
    ['FECHADO']
  );

  res.json({
    caixa_aberta: Boolean(caixa),
    caixa,
    ultimo_caixa_fechado: ultimoFechado,
    movimentos,
    valor_atual: Number(caixa?.valor_atual || 0),
    qtd_movimentos: totalMovimentos,
  });
}));

module.exports = router;
