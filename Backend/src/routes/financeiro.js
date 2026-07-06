'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { asyncHandler, dataLocalISO } = require('../utils/http');

const router = express.Router();

router.get('/api/fluxo-caixa', requirePerfil(['ADMIN','SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const meses = Math.min(6, Math.max(1, parseInt(req.query.meses || '3', 10)));

  const [saidas] = await db.pool.query(`
    SELECT DATE_FORMAT(vencimento,'%Y-%m') AS mes,
           COALESCE(SUM(valor),0) AS total,
           SUM(CASE WHEN status='PAGA' THEN valor ELSE 0 END) AS pago,
           SUM(CASE WHEN status='ABERTA' THEN valor ELSE 0 END) AS pendente
    FROM contas_pagar
    WHERE vencimento >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
      AND vencimento <  DATE_ADD(CURDATE(), INTERVAL ? MONTH)
    GROUP BY mes ORDER BY mes`, [meses, meses]);

  const [entradas] = await db.pool.query(`
    SELECT DATE_FORMAT(vencimento,'%Y-%m') AS mes,
           COALESCE(SUM(valor),0) AS total,
           SUM(CASE WHEN status='RECEBIDA' THEN valor ELSE 0 END) AS recebido,
           SUM(CASE WHEN status='ABERTA' THEN valor ELSE 0 END) AS pendente
    FROM contas_receber
    WHERE vencimento >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
      AND vencimento <  DATE_ADD(CURDATE(), INTERVAL ? MONTH)
    GROUP BY mes ORDER BY mes`, [meses, meses]);

  res.json({ entradas, saidas });
}));

router.get('/api/dre', requirePerfil(['ADMIN','SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const mes = req.query.mes ? parseInt(req.query.mes, 10) : new Date().getMonth() + 1;
  const ano = req.query.ano ? parseInt(req.query.ano, 10) : new Date().getFullYear();
  const inicio = `${ano}-${String(mes).padStart(2,'0')}-01`;
  const fim    = dataLocalISO(new Date(ano, mes, 0));

  const [[vendas]] = await db.pool.query(`
    SELECT COALESCE(SUM(valor_bruto),0)    AS receita_bruta,
           COALESCE(SUM(valor_desconto),0) AS descontos,
           COALESCE(SUM(valor_total),0)    AS receita_liquida,
           COUNT(*)                        AS qtd_vendas
    FROM vendas
    WHERE status IN ('CONFIRMADA','FATURADA') AND DATE(data_venda) BETWEEN ? AND ?`, [inicio, fim]);

  const [[cmv]] = await db.pool.query(`
    SELECT COALESCE(SUM(iv.quantidade * p.custo_medio),0) AS cmv
    FROM itens_venda iv
    JOIN vendas v ON v.id_venda = iv.id_venda
    JOIN produtos p ON p.id_produto = iv.id_produto
    WHERE v.status IN ('CONFIRMADA','FATURADA') AND DATE(v.data_venda) BETWEEN ? AND ?`, [inicio, fim]);

  const [[despesas]] = await db.pool.query(`
    SELECT COALESCE(SUM(valor),0) AS total
    FROM contas_pagar
    WHERE DATE(vencimento) BETWEEN ? AND ?`, [inicio, fim]);

  const receita_bruta  = parseFloat(vendas.receita_bruta);
  const descontos      = parseFloat(vendas.descontos);
  const receita_liq    = parseFloat(vendas.receita_liquida);
  const custo_mercad   = parseFloat(cmv.cmv);
  const margem_bruta   = receita_liq - custo_mercad;
  const desp_total     = parseFloat(despesas.total);
  const resultado_op   = margem_bruta - desp_total;

  res.json({
    periodo: { mes, ano, inicio, fim },
    receita_bruta,
    descontos,
    receita_liquida: receita_liq,
    cmv: custo_mercad,
    margem_bruta,
    margem_bruta_pct: receita_liq > 0 ? ((margem_bruta / receita_liq) * 100).toFixed(1) : '0.0',
    despesas_operacionais: desp_total,
    resultado_operacional: resultado_op,
    qtd_vendas: parseInt(vendas.qtd_vendas),
  });
}));

router.get('/api/relatorios/vendas', requirePerfil(['ADMIN','SUPERVISOR','VENDAS','FINANCEIRO']), asyncHandler(async (req, res) => {
  const hoje = dataLocalISO();
  const trintaDiasAtras = dataLocalISO(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000));
  const inicio = /^\d{4}-\d{2}-\d{2}$/.test(req.query.inicio || '') ? req.query.inicio : trintaDiasAtras;
  const fim    = /^\d{4}-\d{2}-\d{2}$/.test(req.query.fim || '')    ? req.query.fim    : hoje;

  const [[resumo]] = await db.pool.query(`
    SELECT COUNT(*) AS total_vendas, COALESCE(SUM(valor_total),0) AS faturamento_total
    FROM vendas WHERE status != 'CANCELADA' AND DATE(data_venda) BETWEEN ? AND ?`, [inicio, fim]);

  const [topProdutos] = await db.pool.query(`
    SELECT p.id_produto, p.produto, SUM(iv.quantidade) AS quantidade_total, SUM(iv.valor_total) AS valor_total
    FROM itens_venda iv
    JOIN vendas v ON v.id_venda = iv.id_venda
    JOIN produtos p ON p.id_produto = iv.id_produto
    WHERE v.status != 'CANCELADA' AND DATE(v.data_venda) BETWEEN ? AND ?
    GROUP BY p.id_produto, p.produto
    ORDER BY valor_total DESC LIMIT 10`, [inicio, fim]);

  const [topClientes] = await db.pool.query(`
    SELECT c.id_cliente, c.cliente, COUNT(*) AS qtd_vendas, SUM(v.valor_total) AS valor_total
    FROM vendas v JOIN clientes c ON c.id_cliente = v.id_cliente
    WHERE v.status != 'CANCELADA' AND DATE(v.data_venda) BETWEEN ? AND ?
    GROUP BY c.id_cliente, c.cliente
    ORDER BY valor_total DESC LIMIT 10`, [inicio, fim]);

  const [vendasPorVendedor] = await db.pool.query(`
    SELECT f.id_funcionario, f.funcionario, COUNT(*) AS qtd_vendas, SUM(v.valor_total) AS valor_total
    FROM vendas v JOIN funcionarios f ON f.id_funcionario = v.id_funcionario
    WHERE v.status != 'CANCELADA' AND DATE(v.data_venda) BETWEEN ? AND ?
    GROUP BY f.id_funcionario, f.funcionario
    ORDER BY valor_total DESC LIMIT 10`, [inicio, fim]);

  const totalVendas      = parseInt(resumo.total_vendas);
  const faturamentoTotal = parseFloat(resumo.faturamento_total);

  res.json({
    periodo: { inicio, fim },
    total_vendas: totalVendas,
    faturamento_total: faturamentoTotal,
    ticket_medio: totalVendas > 0 ? faturamentoTotal / totalVendas : 0,
    top_produtos: topProdutos,
    top_clientes: topClientes,
    vendas_por_vendedor: vendasPorVendedor,
  });
}));

module.exports = router;
