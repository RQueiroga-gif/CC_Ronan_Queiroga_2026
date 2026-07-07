'use strict';

const db = require('../config/db');
const { HttpError } = require('../utils/http');
const { gerarParcelas, proximoNumero } = require('./parcelas');
const { getCaixaAberto, registrarMovimento } = require('./caixa');
const { notificarEstoqueCritico } = require('./notificacoes');

// Arredonda para 2 casas evitando o "float creep" (ex.: 0.1+0.2). Usado só nos totais
// que já são somas de poucos itens — a fonte de verdade dos preços é o banco (ver abaixo).
function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// Cria uma venda inteira dentro de uma transação: valida e trava o estoque, RECALCULA todos
// os valores a partir do preco_venda do banco (nunca confia nos valores enviados pelo cliente),
// grava a venda + itens + movimentação de estoque, emite a NF-e de saída, gera as parcelas de
// contas_receber e, se for venda à vista, lança a entrada no caixa aberto.
//
// SEGURANÇA (OWASP API6 - Business Logic): antes, valor_bruto/valor_total/preço unitário vinham
// do corpo da requisição e eram gravados como recebidos — um vendedor podia registrar uma venda
// de milhares de reais com valor_total: 0.01, e a NF-e, as parcelas e o caixa herdavam esse valor
// forjado. Agora o preço é sempre o preco_venda do produto no banco; o cliente só decide QUANTO
// (quantidade) e, no máximo, um desconto limitado ao valor do próprio item/venda.
async function criarVenda({ vendaData, itens, usuarioId }) {
  if (!vendaData || !Array.isArray(itens) || !itens.length)
    throw new HttpError(400, 'Informe os dados da venda e ao menos um item');
  if (!vendaData.id_cliente || !vendaData.id_funcionario)
    throw new HttpError(400, 'id_cliente e id_funcionario são obrigatórios');

  const [[cliRow]] = await db.pool.query('SELECT id_cliente FROM clientes WHERE id_cliente = ?', [vendaData.id_cliente]);
  if (!cliRow) throw new HttpError(400, 'Cliente não encontrado');

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();

    // Soma a quantidade por produto antes de checar o estoque — senão o mesmo produto repetido
    // em duas linhas do carrinho passaria duas vezes contra o mesmo saldo ainda não decrementado.
    const qtdPorProduto = new Map();
    for (const it of itens) {
      qtdPorProduto.set(it.id_produto, (qtdPorProduto.get(it.id_produto) || 0) + parseFloat(it.quantidade));
    }

    // Trava cada produto (FOR UPDATE), valida estoque e captura o preço OFICIAL do banco.
    const precoDoBanco = new Map();
    for (const [id_produto, qtdTotal] of qtdPorProduto) {
      const [prodRows] = await conn.query(
        'SELECT saldo_atual, produto, estoque_minimo, preco_venda FROM produtos WHERE id_produto = ? FOR UPDATE',
        [id_produto]
      );
      if (!prodRows.length) throw new HttpError(404, `Produto ${id_produto} não encontrado`);
      if (parseFloat(prodRows[0].saldo_atual) < qtdTotal)
        throw new HttpError(400, `Estoque insuficiente para "${prodRows[0].produto}". Disponível: ${prodRows[0].saldo_atual}`);
      precoDoBanco.set(id_produto, parseFloat(prodRows[0].preco_venda) || 0);
      await notificarEstoqueCritico(conn, {
        produto: prodRows[0].produto,
        saldo_atual: parseFloat(prodRows[0].saldo_atual) - qtdTotal,
        estoque_minimo: prodRows[0].estoque_minimo,
      });
    }

    // Recalcula todos os totais a partir do preço do banco. O desconto por item é aceito, mas
    // nunca negativo e nunca maior que o valor do próprio item.
    let valorBruto = 0, descontoItens = 0;
    const itensCalculados = itens.map((it) => {
      const preco = precoDoBanco.get(it.id_produto);
      const subtotal = preco * parseFloat(it.quantidade);
      const desc = Math.min(Math.max(0, parseFloat(it.valor_desconto || 0)), subtotal);
      valorBruto += subtotal;
      descontoItens += desc;
      return { ...it, preco_unitario_aplicado: preco, valor_desconto: desc };
    });
    const descontoGeral = Math.min(Math.max(0, parseFloat(vendaData.valor_desconto || 0)), valorBruto - descontoItens);
    const frete = Math.max(0, parseFloat(vendaData.valor_frete || 0));
    const valorBrutoR = round2(valorBruto);
    const descontoTotalR = round2(descontoItens + descontoGeral);
    const freteR = round2(frete);
    const valorTotalR = round2(valorBrutoR - descontoTotalR + freteR);

    const { id_cliente, id_funcionario, id_condicao_pagamento, id_forma_pagamento, status, observacoes } = vendaData;
    const statusFinal = status || 'CONFIRMADA';

    const [rv] = await conn.query(
      `INSERT INTO vendas
         (id_cliente,id_funcionario,id_condicao_pagamento,id_forma_pagamento,id_usuario,status,
          valor_bruto,valor_desconto,valor_frete,valor_total,observacoes)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [id_cliente, id_funcionario, id_condicao_pagamento || null, id_forma_pagamento || null, usuarioId,
       statusFinal, valorBrutoR, descontoTotalR, freteR, valorTotalR, observacoes || null]
    );
    const id_venda = rv.insertId;

    for (let idx = 0; idx < itensCalculados.length; idx++) {
      const it = itensCalculados[idx];
      await conn.query(
        'INSERT INTO itens_venda (id_venda,num_item,id_produto,quantidade,preco_unitario_aplicado,valor_desconto) VALUES (?,?,?,?,?,?)',
        [id_venda, idx + 1, it.id_produto, it.quantidade, it.preco_unitario_aplicado, it.valor_desconto]
      );
      // O trigger trg_mov_estoque_ai atualiza saldo_atual automaticamente.
      await conn.query(
        `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_venda,id_usuario)
         VALUES (?,?,?,?,?,?)`,
        [it.id_produto, 'SAIDA', 'VENDA', it.quantidade, id_venda, usuarioId || null]
      );
    }

    // NF-e de saída automática — mesmos valores recalculados.
    let id_nfe = null, numero_nfe = null;
    if (statusFinal !== 'ORCAMENTO') {
      numero_nfe = await proximoNumero(conn, 'nfe_saida');
      const [rNfe] = await conn.query(
        `INSERT INTO nfe (tipo_operacao,numero,serie,modelo,id_cliente,id_venda,natureza_operacao,
           data_emissao,valor_produtos,valor_desconto,valor_frete,valor_total,status,info_complementar,id_usuario)
         VALUES ('SAIDA',?,1,55,?,?,?,CURDATE(),?,?,?,?,?,?,?)`,
        [numero_nfe, id_cliente, id_venda, 'VENDA', valorBrutoR, descontoTotalR,
         freteR, valorTotalR, 'AUTORIZADA', `Gerada automaticamente pela Venda #${id_venda}`, usuarioId || null]
      );
      id_nfe = rNfe.insertId;
      for (let idx = 0; idx < itensCalculados.length; idx++) {
        const it = itensCalculados[idx];
        await conn.query(
          'INSERT INTO itens_nfe (id_nfe,num_item,id_produto,quantidade,valor_unitario) VALUES (?,?,?,?,?)',
          [id_nfe, idx + 1, it.id_produto, it.quantidade, it.preco_unitario_aplicado]
        );
      }
    }

    if (id_condicao_pagamento) {
      await gerarParcelas(conn, {
        tabela: 'contas_receber', colunaRef: 'id_venda', idRef: id_venda,
        id_condicao_pagamento, valor_total: valorTotalR,
      });
    }

    // Venda à vista (sem parcelamento) com forma de pagamento lança entrada no caixa aberto.
    let avisoCaixa = null;
    if (!id_condicao_pagamento && id_forma_pagamento) {
      const caixaAberto = await getCaixaAberto(conn);
      if (caixaAberto) {
        await registrarMovimento(conn, {
          id_caixa: caixaAberto.id_caixa, tipo: 'ENTRADA', valor: valorTotalR,
          descricao: `Venda #${id_venda}`, id_forma_pagamento, id_venda, id_usuario: usuarioId,
        });
      } else {
        avisoCaixa = 'Venda registrada, mas não há caixa aberto — o valor não entrou em nenhuma sessão de caixa.';
      }
    }

    await conn.commit();
    return { id_venda, id_nfe, numero_nfe, valor_total: valorTotalR, aviso_caixa: avisoCaixa };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Cancela uma venda: estorna o estoque (ENTRADA compensatória), cancela as parcelas em aberto,
// cancela a NF-e e, se a venda tinha gerado entrada de caixa, lança a saída compensatória no
// caixa ATUALMENTE aberto (nunca no original, que pode já estar fechado/conferido).
async function cancelarVenda({ idVenda, usuarioId }) {
  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[venda]] = await conn.query('SELECT * FROM vendas WHERE id_venda = ? FOR UPDATE', [idVenda]);
    if (!venda) throw new HttpError(404, 'Venda não encontrada');
    if (venda.status === 'CANCELADA') throw new HttpError(400, 'Venda já está cancelada');

    const [itens] = await conn.query('SELECT * FROM itens_venda WHERE id_venda = ?', [idVenda]);
    for (const it of itens) {
      await conn.query(
        'INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_venda,id_usuario) VALUES (?,?,?,?,?,?)',
        [it.id_produto, 'ENTRADA', 'DEVOLUCAO', it.quantidade, idVenda, usuarioId || null]
      );
    }
    await conn.query("UPDATE contas_receber SET status='CANCELADA' WHERE id_venda=? AND status='ABERTA'", [idVenda]);
    await conn.query("UPDATE nfe SET status='CANCELADA' WHERE id_venda=? AND status != 'CANCELADA'", [idVenda]);

    let avisoCaixa = null;
    const [[movimentoOriginal]] = await conn.query(
      "SELECT * FROM caixa_movimentos WHERE id_venda = ? AND tipo = 'ENTRADA' LIMIT 1", [idVenda]
    );
    if (movimentoOriginal) {
      const caixaAberto = await getCaixaAberto(conn);
      if (caixaAberto) {
        await registrarMovimento(conn, {
          id_caixa: caixaAberto.id_caixa, tipo: 'SAIDA', valor: movimentoOriginal.valor,
          descricao: `Estorno da venda #${idVenda}`, id_forma_pagamento: movimentoOriginal.id_forma_pagamento,
          id_venda: idVenda, id_usuario: usuarioId,
        });
      } else {
        avisoCaixa = 'Venda cancelada, mas não há caixa aberto para lançar a saída do estorno — registre manualmente quando abrir o caixa.';
      }
    }

    await conn.query("UPDATE vendas SET status='CANCELADA' WHERE id_venda=?", [idVenda]);
    await conn.commit();
    return { aviso_caixa: avisoCaixa };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { criarVenda, cancelarVenda };
