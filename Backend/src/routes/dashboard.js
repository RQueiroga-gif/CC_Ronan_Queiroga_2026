'use strict';

const express = require('express');
const db = require('../config/db');
const { asyncHandler } = require('../utils/http');
const { SQL_VENDA_VALIDA } = require('../config/governanca');

const router = express.Router();

router.get('/api/dashboard/resumo', asyncHandler(async (req, res) => {
  const [[totais]] = await db.pool.query(`
    SELECT
      (SELECT COUNT(*) FROM vw_produtos WHERE status = 'ATIVO')           AS total_produtos,
      (SELECT COUNT(*) FROM clientes WHERE status = 'ATIVO')           AS total_clientes,
      (SELECT COUNT(*) FROM fornecedores WHERE status = 'ATIVO')       AS total_fornecedores,
      (SELECT COUNT(*) FROM funcionarios WHERE status = 'ATIVO')       AS total_funcionarios,
      (SELECT COUNT(*) FROM vendas WHERE ${SQL_VENDA_VALIDA()})           AS total_vendas,
      (SELECT COALESCE(SUM(valor_total),0) FROM vendas WHERE ${SQL_VENDA_VALIDA()}) AS faturamento_bruto,
      (SELECT COALESCE(SUM(i.valor),0)
         FROM itens_devolucao_venda i
         JOIN devolucoes_venda d ON d.id_devolucao = i.id_devolucao
         JOIN vendas v ON v.id_venda = d.id_venda
        WHERE ${SQL_VENDA_VALIDA('v')})                                    AS devolucoes_total,
      (SELECT COALESCE(SUM(saldo_atual),0) FROM vw_produtos WHERE status = 'ATIVO')  AS total_estoque,
      (SELECT COUNT(*) FROM vw_produtos WHERE saldo_atual <= estoque_minimo AND status = 'ATIVO') AS produtos_criticos
  `);

  const [ultimasVendas] = await db.pool.query(`
    SELECT v.id_venda, v.data_venda, v.valor_total, v.status, c.cliente
    FROM vendas v JOIN clientes c ON c.id_cliente = v.id_cliente
    ORDER BY v.id_venda DESC LIMIT 5
  `);

  const [produtosCriticos] = await db.pool.query(`
    SELECT id_produto, produto, saldo_atual, estoque_minimo
    FROM vw_produtos WHERE saldo_atual <= estoque_minimo AND status = 'ATIVO'
    ORDER BY saldo_atual ASC LIMIT 10
  `);

  const [contasPendentes] = await db.pool.query(`
    SELECT COUNT(*) AS qtd, COALESCE(SUM(valor - valor_baixado),0) AS total
    FROM contas_pagar WHERE status = 'ABERTA'
  `);

  const [contasReceber] = await db.pool.query(`
    SELECT COUNT(*) AS qtd, COALESCE(SUM(valor - valor_baixado),0) AS total
    FROM contas_receber WHERE status = 'ABERTA'
  `);

  const [vendasPorGrupo] = await db.pool.query(`
    SELECT COALESCE(g.grupo, 'Sem categoria') AS grupo, COALESCE(SUM(iv.valor_total),0) AS total
    FROM itens_venda iv
    JOIN vendas v ON v.id_venda = iv.id_venda
    JOIN vw_produtos p ON p.id_produto = iv.id_produto
    LEFT JOIN grupos g ON g.id_grupo = p.id_grupo
    WHERE ${SQL_VENDA_VALIDA('v')}
    GROUP BY g.grupo
    ORDER BY total DESC
    LIMIT 6
  `);

  // Faturamento exibido nos painéis é o LÍQUIDO de devoluções — mesmo critério da receita
  // líquida do DRE (que soma os itens devolvidos). O bruto segue disponível à parte.
  const faturamentoBruto = parseFloat(totais.faturamento_bruto);
  const devolucoesTotal  = parseFloat(totais.devolucoes_total);

  res.json({
    ...totais,
    faturamento_bruto: faturamentoBruto,
    devolucoes_total: devolucoesTotal,
    faturamento_total: Math.round((faturamentoBruto - devolucoesTotal) * 100) / 100,
    ultimas_vendas: ultimasVendas,
    lista_produtos_criticos: produtosCriticos,
    contas_pagar_pendentes: contasPendentes[0],
    contas_receber_pendentes: contasReceber[0],
    vendas_por_grupo: vendasPorGrupo,
  });
}));

module.exports = router;
