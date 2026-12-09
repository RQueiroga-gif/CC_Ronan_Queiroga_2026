'use strict';

const { HttpError } = require('../utils/http');
const { gerarParcelas } = require('./parcelas');
const { exigirGestor, exigirMotivo } = require('../config/governanca');
const { auditar } = require('./auditoria');
const { NotaFiscalEletronica, Compra, ItemCompra } = require('../models');

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;

// Custo de entrada de cada item no estoque = preço líquido de desconto + IPI do item + rateio
// dos custos acessórios da nota (frete, seguro, outras despesas), proporcional ao valor líquido.
// Antes o custo médio só via o preço líquido, mas o contas a pagar cobrava o total da nota: o
// CMV e a margem saíam otimistas pelo valor do frete/IPI. A soma dos custos dá o total da nota.
function custosDeEntrada(itens, nota) {
  const acessorios = round2(parseFloat(nota?.vlrFreteNfe || 0) + parseFloat(nota?.vlrSeguroNfe || 0)
    + parseFloat(nota?.vlrOutrasDespNfe || 0));
  const base = itens.map((it) => ItemCompra.custoUnitario(it) * parseFloat(it.quantidadeComprada));
  const somaBase = base.reduce((a, b) => a + b, 0);
  let distribuido = 0;
  return itens.map((it, i) => {
    let parte = 0;
    if (acessorios > 0) {
      parte = i === itens.length - 1
        ? round2(acessorios - distribuido)
        : round2(somaBase > 0 ? (acessorios * base[i]) / somaBase : acessorios / itens.length);
      distribuido = round2(distribuido + parte);
    }
    const total = base[i] + parseFloat(it.vlrIpiProdNfe || 0) + parte;
    return round4(total / parseFloat(it.quantidadeComprada));
  });
}

// Registra uma compra em RASCUNHO, dentro da transação do chamador: grava a nota fiscal do
// fornecedor (cabeçalho com os totais somados dos itens), a compra vinculada a ela e os
// itens. Nada entra no estoque nem no financeiro até confirmarCompra().
// Nota já cadastrada (mesmo número/série/modelo/fornecedor) → ER_DUP_ENTRY (409).
async function registrarCompra(conn, { nota, itens, idCondPagto, idPedido, idUsuario, observacoes }) {
  const chave = await NotaFiscalEletronica.inserir(conn, { ...nota, ...ItemCompra.totalizar(itens) });
  const { vlrTotalNfe } = await NotaFiscalEletronica.buscar(conn, chave); // calculado pelo banco

  const idCompra = await Compra.inserir(conn, {
    ...chave, valorTotal: vlrTotalNfe, statusCompra: Compra.STATUS.RASCUNHO,
    idPedido, idCondPagto, idUsuario, observacoes,
  });
  await ItemCompra.inserirVarios(conn, idCompra, itens);
  return { idCompra, nota: chave, valorTotal: parseFloat(vlrTotalNfe) };
}

// Confirma a compra: os ITENS DA COMPRA dão entrada no estoque.
//   1. cada item de ItensCompra vira um movimento de ENTRADA no kardex (movimentacao_estoque),
//      e as triggers atualizam saldo e custo médio em ProdutosEstoque;
//   2. produto_fornecedor guarda o último custo pago a esse fornecedor;
//   3. as parcelas de contas_pagar são geradas pelo valor total da nota.
// O custo que entra no custo médio é o valor unitário menos o desconto por unidade.
async function confirmarCompra(conn, { idCompra, idUsuario, user = null }) {
  const compra = await Compra.travar(conn, idCompra);
  if (!compra) throw new HttpError(404, 'Compra não encontrada');
  if (compra.statusCompra !== Compra.STATUS.RASCUNHO)
    throw new HttpError(400, 'Somente compras em rascunho podem ser confirmadas');
  // Sem condição de pagamento a mercadoria entrava no estoque e NENHUMA conta a pagar era
  // criada — a dívida com o fornecedor sumia (mesma regra que a venda já tinha).
  if (!compra.idCondPagto)
    throw new HttpError(400, 'Informe a condição de pagamento da compra antes de confirmar — sem ela nenhuma conta a pagar seria gerada');
  // Segregação de funções: o pedido de compra só é recebido depois de aprovado por um gestor;
  // a compra DIRETA (sem pedido) não passava por aprovação nenhuma — quem lançava a nota
  // confirmava, dava entrada no estoque e criava a dívida sozinho. Agora ela exige gestor.
  // (user = null: chamada interna do recebimento de pedido, já aprovado.)
  if (user && !compra.idPedido) exigirGestor(user, 'confirmar uma compra sem pedido de compra aprovado');

  const itens = await ItemCompra.listarPorCompra(conn, idCompra);
  const nota = await NotaFiscalEletronica.buscar(conn, NotaFiscalEletronica.chaveDe(compra));
  const custos = custosDeEntrada(itens, nota);
  for (const [i, it] of itens.entries()) {
    // produto_fornecedor guarda o PREÇO do fornecedor (líquido de desconto), para comparar
    // cotações; o estoque recebe o custo completo, com frete/IPI.
    const custoUnitario = ItemCompra.custoUnitario(it);
    await conn.query(
      `INSERT INTO movimentacao_estoque (id_produto, tipo_movimento, origem, quantidade, custo_unitario, id_compra, id_usuario)
       VALUES (?, 'ENTRADA', 'COMPRA', ?, ?, ?, ?)`,
      [it.codProd, it.quantidadeComprada, custos[i], idCompra, idUsuario || null]
    );
    await conn.query(
      `INSERT INTO produto_fornecedor (id_produto, id_fornecedor, ultimo_custo, ultima_compra) VALUES (?, ?, ?, CURDATE())
       ON DUPLICATE KEY UPDATE ultimo_custo = ?, ultima_compra = CURDATE()`,
      [it.codProd, compra.codForn, custoUnitario, custoUnitario]
    );
  }

  if (compra.idCondPagto) {
    await gerarParcelas(conn, {
      dataBase: nota?.dataEmissaoNfe,
      tabela: 'contas_pagar', colunaRef: 'id_compra', idRef: idCompra,
      id_condicao_pagamento: compra.idCondPagto, valor_total: compra.valorTotal,
    });
  }
  await Compra.atualizarStatus(conn, idCompra, Compra.STATUS.CONFIRMADA);
}

// Estorno (devolução ao fornecedor) de uma compra CONFIRMADA — antes não existia: nota lançada
// errada ou mercadoria devolvida deixava estoque e dívida inflados para sempre.
//   - só gestor, com motivo; nenhuma parcela pode ter pagamento (estorne as baixas antes);
//   - cada item sai do estoque (SAIDA/DEVOLUCAO) pelo custo com que entrou, e o custo médio
//     é recalculado sem essa entrada; se parte já foi vendida, o estorno é recusado;
//   - parcelas em aberto são canceladas; se veio de pedido, o pedido volta a ter o saldo.
async function estornarCompra(conn, { idCompra, motivo, req }) {
  exigirGestor(req.user, 'estornar uma compra confirmada');
  const motivoFinal = exigirMotivo(motivo, 'estornar a compra');
  const compra = await Compra.travar(conn, idCompra);
  if (!compra) throw new HttpError(404, 'Compra não encontrada');
  if (compra.statusCompra !== Compra.STATUS.CONFIRMADA)
    throw new HttpError(400, 'Só compras confirmadas são estornadas — rascunho é cancelado ou excluído');

  const [[{ pagas }]] = await conn.query(
    "SELECT COUNT(*) AS pagas FROM contas_pagar WHERE id_compra = ? AND status <> 'CANCELADA' AND valor_baixado > 0", [idCompra]);
  if (pagas > 0)
    throw new HttpError(409, `A compra tem ${pagas} parcela(s) com pagamento — estorne as baixas em Contas a Pagar (ou registre o crédito com o fornecedor) antes`);

  const [entradas] = await conn.query(
    `SELECT id_produto, quantidade, custo_unitario FROM movimentacao_estoque
     WHERE id_compra = ? AND origem = 'COMPRA' AND tipo_movimento = 'ENTRADA'`, [idCompra]);
  for (const e of entradas) {
    const [[p]] = await conn.query(
      `SELECT e.saldo_atual, e.custo_medio, p.descProd FROM ProdutosEstoque e JOIN Produtos p ON p.codProd = e.codProd
       WHERE e.codProd = ? FOR UPDATE`, [e.id_produto]);
    const saldo = parseFloat(p.saldo_atual), qtd = parseFloat(e.quantidade);
    if (saldo < qtd - 1e-9)
      throw new HttpError(409, `"${p.descProd}": saldo ${saldo} é menor que os ${qtd} da compra (parte já saiu) — estorno recusado; faça um ajuste/devolução parcial`);
    await conn.query(
      `INSERT INTO movimentacao_estoque (id_produto, tipo_movimento, origem, quantidade, custo_unitario, id_compra, id_usuario, observacao)
       VALUES (?, 'SAIDA', 'DEVOLUCAO', ?, ?, ?, ?, ?)`,
      [e.id_produto, qtd, e.custo_unitario, idCompra, req.user?.id_usuario ?? null, `Estorno da compra #${idCompra}`]);
    // A trigger de SAIDA não mexe no custo médio; aqui a saída desfaz uma entrada específica.
    const restante = saldo - qtd;
    if (restante > 1e-9) {
      const novoCusto = Math.max(0, (saldo * parseFloat(p.custo_medio) - qtd * parseFloat(e.custo_unitario || p.custo_medio)) / restante);
      await conn.query('UPDATE ProdutosEstoque SET custo_medio = ? WHERE codProd = ?', [round4(novoCusto), e.id_produto]);
    }
  }

  await conn.query("UPDATE contas_pagar SET status = 'CANCELADA' WHERE id_compra = ? AND status = 'ABERTA'", [idCompra]);

  if (compra.idPedido) {
    // Devolve ao pedido o saldo a receber (da última linha do produto para a primeira).
    for (const e of entradas) {
      let falta = parseFloat(e.quantidade);
      const [linhas] = await conn.query(
        'SELECT id, qtd_recebida FROM itens_pedido_compra WHERE id_pedido = ? AND id_produto = ? AND qtd_recebida > 0 ORDER BY num_item DESC FOR UPDATE',
        [compra.idPedido, e.id_produto]);
      for (const l of linhas) {
        if (falta <= 0) break;
        const tira = Math.min(falta, parseFloat(l.qtd_recebida));
        await conn.query('UPDATE itens_pedido_compra SET qtd_recebida = qtd_recebida - ? WHERE id = ?', [tira, l.id]);
        falta -= tira;
      }
    }
    const [[pc]] = await conn.query('SELECT status FROM pedidos_compra WHERE id_pedido = ? FOR UPDATE', [compra.idPedido]);
    if (pc && pc.status !== 'CANCELADO') {
      const [[{ rec }]] = await conn.query('SELECT COUNT(*) AS rec FROM itens_pedido_compra WHERE id_pedido = ? AND qtd_recebida > 0', [compra.idPedido]);
      await conn.query('UPDATE pedidos_compra SET status = ? WHERE id_pedido = ?', [rec > 0 ? 'PARCIAL' : 'ENVIADO', compra.idPedido]);
    }
  }

  await Compra.atualizarStatus(conn, idCompra, Compra.STATUS.CANCELADA);
  await auditar(conn, {
    entidade: 'compras', id_registro: idCompra, campo: 'status', antes: 'CONFIRMADA', depois: 'CANCELADA (estorno)', motivo: motivoFinal, req,
  });
  return { idCompra: Number(idCompra), itens: entradas.length };
}

// Junta linhas do mesmo produto (ex.: duas linhas de um pedido de compra com o mesmo item),
// já que um produto aparece uma única vez por compra. O valor unitário vira a média ponderada.
function agruparPorProduto(itens) {
  const porProduto = new Map();
  for (const it of itens) {
    const atual = porProduto.get(it.codProd) || { codProd: it.codProd, quantidadeComprada: 0, total: 0 };
    atual.quantidadeComprada += parseFloat(it.quantidadeComprada);
    atual.total += parseFloat(it.quantidadeComprada) * parseFloat(it.valorUnitario);
    porProduto.set(it.codProd, atual);
  }
  return [...porProduto.values()].map(({ total, ...it }) => ({
    ...it, valorUnitario: Math.round((total / it.quantidadeComprada) * 10000) / 10000,
  }));
}

module.exports = { registrarCompra, confirmarCompra, estornarCompra, custosDeEntrada, agruparPorProduto, round2 };
