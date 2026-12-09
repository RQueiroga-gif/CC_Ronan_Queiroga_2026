'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { asyncHandler, dataLocalISO } = require('../utils/http');
const { SQL_VENDA_VALIDA } = require('../config/governanca');

const router = express.Router();

router.get('/api/fluxo-caixa', requirePerfil(['ADMIN','SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const meses = Math.min(6, Math.max(1, parseInt(req.query.meses || '3', 10)));

  // Realizado = dinheiro das BAIXAS (baixas_titulo, já com juros/multa/desconto), no mês da
  // data da baixa; pendente = saldo ainda em aberto, no mês do vencimento. Antes tudo era
  // agrupado por vencimento e o realizado não batia com o extrato bancário.
  const fluxo = (tabela, tipo) => db.pool.query(`
    SELECT mes,
           SUM(realizado) + SUM(pendente) AS total,
           SUM(realizado) AS realizado,
           SUM(pendente)  AS pendente
    FROM (
      SELECT DATE_FORMAT(data_baixa,'%Y-%m') AS mes, valor_pago AS realizado, 0 AS pendente
      FROM baixas_titulo
      WHERE tipo = '${tipo}' AND estornada = FALSE
        AND data_baixa >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
        AND data_baixa <  DATE_ADD(CURDATE(), INTERVAL ? MONTH)
      UNION ALL
      SELECT DATE_FORMAT(vencimento,'%Y-%m'), 0, valor - valor_baixado
      FROM ${tabela}
      WHERE status = 'ABERTA'
        AND vencimento >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
        AND vencimento <  DATE_ADD(CURDATE(), INTERVAL ? MONTH)
    ) t
    GROUP BY mes ORDER BY mes`, [meses, meses, meses, meses]);

  const [saidasRaw] = await fluxo('contas_pagar', 'PAGAR');
  const [entradasRaw] = await fluxo('contas_receber', 'RECEBER');
  // Mantém os nomes antigos (pago / recebido) para quem já consome a API.
  const saidas = saidasRaw.map((r) => ({ mes: r.mes, total: r.total, pago: r.realizado, pendente: r.pendente }));
  const entradas = entradasRaw.map((r) => ({ mes: r.mes, total: r.total, recebido: r.realizado, pendente: r.pendente }));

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
    WHERE ${SQL_VENDA_VALIDA()} AND DATE(data_venda) BETWEEN ? AND ?`, [inicio, fim]);

  const [[cmv]] = await db.pool.query(`
    -- Custo gravado no momento da venda (itens_venda.custo_unitario); o custo médio atual só
    -- para vendas antigas, anteriores a essa coluna. Antes usava sempre o custo ATUAL: o lucro
    -- de um mês já fechado mudava sozinho a cada compra nova.
    SELECT COALESCE(SUM(iv.quantidade * COALESCE(iv.custo_unitario, p.custo_medio)),0) AS cmv
    FROM itens_venda iv
    JOIN vendas v ON v.id_venda = iv.id_venda
    JOIN vw_produtos p ON p.id_produto = iv.id_produto
    WHERE ${SQL_VENDA_VALIDA('v')} AND DATE(v.data_venda) BETWEEN ? AND ?`, [inicio, fim]);

  // Devoluções de venda do período: reduzem a receita e o CMV (a mercadoria voltou ao estoque
  // pelo custo da venda original).
  const [[devol]] = await db.pool.query(`
    SELECT COALESCE(SUM(i.valor),0) AS valor,
           COALESCE(SUM(i.quantidade * COALESCE(i.custo_unitario, 0)),0) AS custo
    FROM itens_devolucao_venda i
    JOIN devolucoes_venda d ON d.id_devolucao = i.id_devolucao
    JOIN vendas v ON v.id_venda = d.id_venda
    WHERE ${SQL_VENDA_VALIDA('v')} AND DATE(d.data_devolucao) BETWEEN ? AND ?`, [inicio, fim]);

  // Contas a pagar do sistema nascem TODAS de compras de mercadoria para estoque. Esse valor
  // vira ativo (estoque) e só entra no resultado como CMV quando a mercadoria é vendida —
  // antes o DRE o subtraía de novo como "despesa operacional" (dupla contagem: o resultado
  // saía subestimado pelo valor das compras), incluindo até títulos cancelados. Agora as
  // compras do período aparecem só como informação; despesas operacionais (aluguel,
  // salários...) dependem de um módulo de despesas, que o sistema ainda não tem.
  const [[compras]] = await db.pool.query(`
    SELECT COALESCE(SUM(valor),0) AS total
    FROM contas_pagar
    WHERE status <> 'CANCELADA' AND vencimento BETWEEN ? AND ?`, [inicio, fim]);
  const despesas = { total: 0 };

  const receita_bruta  = parseFloat(vendas.receita_bruta);
  const descontos      = parseFloat(vendas.descontos);
  const devolucoes     = parseFloat(devol.valor);
  const receita_liq    = parseFloat(vendas.receita_liquida) - devolucoes;
  const custo_mercad   = parseFloat(cmv.cmv) - parseFloat(devol.custo);
  const margem_bruta   = receita_liq - custo_mercad;
  const desp_total     = parseFloat(despesas.total);
  const resultado_op   = margem_bruta - desp_total;

  res.json({
    periodo: { mes, ano, inicio, fim },
    receita_bruta,
    descontos,
    devolucoes,
    receita_liquida: receita_liq,
    cmv: custo_mercad,
    margem_bruta,
    margem_bruta_pct: receita_liq > 0 ? ((margem_bruta / receita_liq) * 100).toFixed(1) : '0.0',
    despesas_operacionais: desp_total,
    resultado_operacional: resultado_op,
    compras_mercadoria_periodo: parseFloat(compras.total), // informativo: não entra no resultado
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
    FROM vendas WHERE ${SQL_VENDA_VALIDA()} AND DATE(data_venda) BETWEEN ? AND ?`, [inicio, fim]);

  const [topProdutos] = await db.pool.query(`
    SELECT p.id_produto, p.produto, SUM(iv.quantidade) AS quantidade_total, SUM(iv.valor_total) AS valor_total
    FROM itens_venda iv
    JOIN vendas v ON v.id_venda = iv.id_venda
    JOIN vw_produtos p ON p.id_produto = iv.id_produto
    WHERE ${SQL_VENDA_VALIDA('v')} AND DATE(v.data_venda) BETWEEN ? AND ?
    GROUP BY p.id_produto, p.produto
    ORDER BY valor_total DESC LIMIT 10`, [inicio, fim]);

  const [topClientes] = await db.pool.query(`
    SELECT c.id_cliente, c.cliente, COUNT(*) AS qtd_vendas, SUM(v.valor_total) AS valor_total
    FROM vendas v JOIN clientes c ON c.id_cliente = v.id_cliente
    WHERE ${SQL_VENDA_VALIDA('v')} AND DATE(v.data_venda) BETWEEN ? AND ?
    GROUP BY c.id_cliente, c.cliente
    ORDER BY valor_total DESC LIMIT 10`, [inicio, fim]);

  const [vendasPorVendedor] = await db.pool.query(`
    SELECT f.id_funcionario, f.funcionario, COUNT(*) AS qtd_vendas, SUM(v.valor_total) AS valor_total
    FROM vendas v JOIN funcionarios f ON f.id_funcionario = v.id_funcionario
    WHERE ${SQL_VENDA_VALIDA('v')} AND DATE(v.data_venda) BETWEEN ? AND ?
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
