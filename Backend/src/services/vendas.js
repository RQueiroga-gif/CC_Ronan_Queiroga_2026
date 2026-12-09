'use strict';

const db = require('../config/db');
const { HttpError } = require('../utils/http');
const { gerarParcelas, proximoNumero } = require('./parcelas');
const { notificarEstoqueCritico } = require('./notificacoes');
const { Produto } = require('../models');
const { verificarAlcadaDesconto } = require('../config/governanca');
const { auditar } = require('./auditoria');
const { exigirMotivo } = require('../config/governanca');
const { CONTAS_RECEBER, estornarBaixasAtivas } = require('./titulos');

// Arredonda para 2 casas evitando o "float creep" (ex.: 0.1+0.2). Usado só nos totais
// que já são somas de poucos itens — a fonte de verdade dos preços é o banco (ver abaixo).
function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// Cria uma venda inteira: valida e trava o estoque, RECALCULA todos os valores a partir do
// preco_venda do banco (nunca confia nos valores enviados pelo cliente), grava a venda + itens +
// movimentação de estoque, emite a NF-e de saída, gera as parcelas de contas_receber e, se for
// venda à vista, registra a forma de pagamento.
//
// SEGURANÇA (OWASP API6 - Business Logic): o preço é sempre o do banco; o cliente só decide
// QUANTO (quantidade) e um desconto — que é limitado ao valor do item e à ALÇADA do usuário.
async function criarVenda({ vendaData, itens, user }) {
  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const r = await registrarVenda(conn, { vendaData, itens, user });
    await conn.commit();
    return r;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Mesma regra de negócio, dentro de uma transação já aberta pelo chamador — usada também pela
// conversão de orçamento, que antes tinha uma cópia própria (e incompleta) desta lógica: não
// gerava contas a receber e gravava o preço que viesse no orçamento.
//
// precosFixos (Map id_produto → preço): preço combinado no orçamento. Se for MENOR que o preço
// atual do produto, a diferença conta como desconto para a verificação de alçada — assim um
// orçamento com preço "camarada" não escapa do limite de desconto do operador.
async function registrarVenda(conn, { vendaData, itens, user, precosFixos = null }) {
  if (!vendaData || !Array.isArray(itens) || !itens.length)
    throw new HttpError(400, 'Informe os dados da venda e ao menos um item');
  if (!vendaData.id_cliente || !vendaData.id_funcionario)
    throw new HttpError(400, 'id_cliente e id_funcionario são obrigatórios');
  const { id_cliente, id_funcionario, id_condicao_pagamento, id_forma_pagamento, observacoes } = vendaData;
  // Sem condição (a prazo) nem forma (à vista) a venda não gerava cobrança NENHUMA: a mercadoria
  // saía do estoque sem nenhum registro de como seria paga.
  if (!id_condicao_pagamento && !id_forma_pagamento)
    throw new HttpError(400, 'Informe a condição de pagamento (a prazo) ou a forma de pagamento (à vista)');
  const usuarioId = user?.id_usuario ?? null;
  // Toda venda tem um dono identificável. O admin do .env (credencial compartilhada, sem
  // cadastro em usuarios) não lança operação comercial — antes isso estourava erro 500.
  if (!usuarioId)
    throw new HttpError(403, 'Operações comerciais exigem um usuário nominal — o administrador do sistema (.env) não registra vendas');

  // FOR UPDATE serializa as vendas do mesmo cliente: sem a trava, duas vendas a prazo
  // simultâneas liam o mesmo "em aberto" e ambas passavam pelo limite de crédito.
  const [[cliente]] = await conn.query('SELECT id_cliente, cliente, limite_credito, status FROM clientes WHERE id_cliente = ? FOR UPDATE', [id_cliente]);
  if (!cliente) throw new HttpError(400, 'Cliente não encontrado');
  if (cliente.status !== 'ATIVO') throw new HttpError(400, `Cliente "${cliente.cliente}" está inativo — reative o cadastro para vender`);

  // Soma a quantidade por produto antes de checar o estoque — senão o mesmo produto repetido
  // em duas linhas do carrinho passaria duas vezes contra o mesmo saldo ainda não decrementado.
  const qtdPorProduto = new Map();
  for (const it of itens) {
    qtdPorProduto.set(it.id_produto, (qtdPorProduto.get(it.id_produto) || 0) + parseFloat(it.quantidade));
  }

  // Trava cada produto (FOR UPDATE), valida estoque e captura preço e custo OFICIAIS do banco.
  const precoDoBanco = new Map(), precoAplicado = new Map(), custoDoBanco = new Map();
  for (const [id_produto, qtdTotal] of qtdPorProduto) {
    const prod = await Produto.travarEstoque(conn, id_produto);
    if (!prod) throw new HttpError(404, `Produto ${id_produto} não encontrado`);
    // Produto com baixa dada (INATIVO) não é vendido — antes a API aceitava.
    if (prod.status !== 'ATIVO') throw new HttpError(400, `"${prod.produto}" está inativo e não pode ser vendido`);
    if (parseFloat(prod.saldo_atual) < qtdTotal)
      throw new HttpError(400, `Estoque insuficiente para "${prod.produto}". Disponível: ${Number(prod.saldo_atual).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}`);
    // Preço de venda não é obrigatório no cadastro (o produto pode nascer pela compra), mas
    // nunca é vendido de graça por engano.
    const preco = parseFloat(prod.preco_venda) || 0;
    if (preco <= 0)
      throw new HttpError(400, `"${prod.produto}" está sem preço de venda — defina o preço no cadastro do produto antes de vender`);
    precoDoBanco.set(id_produto, preco);
    const fixo = precosFixos?.get(id_produto);
    precoAplicado.set(id_produto, fixo != null && fixo > 0 ? parseFloat(fixo) : preco);
    custoDoBanco.set(id_produto, parseFloat(prod.custo_medio) || 0);
    await notificarEstoqueCritico(conn, {
      produto: prod.produto,
      saldo_atual: parseFloat(prod.saldo_atual) - qtdTotal,
      estoque_minimo: prod.estoque_minimo,
    });
  }

  // Recalcula todos os totais. O desconto por item é aceito, mas nunca negativo e nunca maior
  // que o valor do próprio item.
  let valorBruto = 0, descontoItens = 0, valorReferencia = 0;
  const itensCalculados = itens.map((it) => {
    const preco = precoAplicado.get(it.id_produto);
    const qtd = parseFloat(it.quantidade);
    const subtotal = preco * qtd;
    const desc = Math.min(Math.max(0, parseFloat(it.valor_desconto || 0)), subtotal);
    valorBruto += subtotal;
    descontoItens += desc;
    valorReferencia += precoDoBanco.get(it.id_produto) * qtd;
    return { ...it, preco_unitario_aplicado: preco, valor_desconto: desc, custo_unitario: custoDoBanco.get(it.id_produto) };
  });
  const descontoGeral = Math.min(Math.max(0, parseFloat(vendaData.valor_desconto || 0)), valorBruto - descontoItens);
  // Rateio do desconto geral entre os itens, proporcional ao valor líquido de cada um (o último
  // absorve o arredondamento). Assim a soma de itens_venda.valor_total bate com o faturamento
  // (total - frete) e os relatórios por produto/grupo fecham com o DRE.
  const descGeralR = round2(descontoGeral);
  if (descGeralR > 0) {
    const liquido = (it) => it.preco_unitario_aplicado * parseFloat(it.quantidade) - it.valor_desconto;
    const base = itensCalculados.reduce((acc, it) => acc + liquido(it), 0);
    let distribuido = 0;
    itensCalculados.forEach((it, i) => {
      const parte = i === itensCalculados.length - 1
        ? round2(descGeralR - distribuido)
        : round2((descGeralR * liquido(it)) / base);
      distribuido = round2(distribuido + parte);
      it.valor_desconto = round2(it.valor_desconto + parte);
    });
  }
  const frete = Math.max(0, parseFloat(vendaData.valor_frete || 0));
  const valorBrutoR = round2(valorBruto);
  const descontoTotalR = round2(descontoItens + descontoGeral);
  const freteR = round2(frete);
  const valorTotalR = round2(valorBrutoR - descontoTotalR + freteR);

  // Alçada: desconto efetivo = quanto a venda ficou abaixo do preço de tabela (inclui preço
  // reduzido de orçamento). Operador tem limite; gestor (supervisor/admin) não.
  verificarAlcadaDesconto(user, valorReferencia, round2(valorReferencia - (valorBrutoR - descontoTotalR)));

  // Limite de crédito: só para venda a prazo e só se o cliente tiver limite definido (> 0).
  // Conta tudo o que ele ainda deve (parcelas em aberto) + esta venda.
  const limite = parseFloat(cliente.limite_credito) || 0;
  if (id_condicao_pagamento && limite > 0) {
    const [[{ emAberto }]] = await conn.query(
      `SELECT COALESCE(SUM(cr.valor - cr.valor_baixado), 0) AS emAberto
       FROM contas_receber cr JOIN vendas v ON v.id_venda = cr.id_venda
       WHERE v.id_cliente = ? AND cr.status = 'ABERTA'`, [id_cliente]
    );
    const total = parseFloat(emAberto) + valorTotalR;
    if (total > limite + 0.005)
      throw new HttpError(400, `Limite de crédito do cliente excedido: em aberto ${parseFloat(emAberto).toFixed(2)} + esta venda ${valorTotalR.toFixed(2)} > limite ${limite.toFixed(2)}`);
  }

  // Venda nasce sempre CONFIRMADA. O antigo status ORCAMENTO baixava estoque e gerava cobrança
  // sem NF-e e fora do faturamento; orçamento é o módulo /api/orcamentos (não mexe no estoque).
  const statusFinal = 'CONFIRMADA';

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
      `INSERT INTO itens_venda (id_venda,num_item,id_produto,quantidade,preco_unitario_aplicado,valor_desconto,custo_unitario)
       VALUES (?,?,?,?,?,?,?)`,
      [id_venda, idx + 1, it.id_produto, it.quantidade, it.preco_unitario_aplicado, it.valor_desconto, it.custo_unitario]
    );
    // O trigger trg_mov_estoque_ai atualiza saldo_atual automaticamente.
    await conn.query(
      `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_venda,id_usuario)
       VALUES (?,?,?,?,?,?)`,
      [it.id_produto, 'SAIDA', 'VENDA', it.quantidade, id_venda, usuarioId]
    );
  }

  // NF-e de saída automática — mesmos valores recalculados.
  const numero_nfe = await proximoNumero(conn, 'nfe_saida');
  const [rNfe] = await conn.query(
    `INSERT INTO nfe (tipo_operacao,numero,serie,modelo,id_cliente,id_venda,natureza_operacao,
       data_emissao,valor_produtos,valor_desconto,valor_frete,valor_total,status,info_complementar,id_usuario)
     VALUES ('SAIDA',?,1,55,?,?,?,CURDATE(),?,?,?,?,?,?,?)`,
    [numero_nfe, id_cliente, id_venda, 'VENDA', valorBrutoR, descontoTotalR,
     freteR, valorTotalR, 'AUTORIZADA', vendaData.info_nfe || `Gerada automaticamente pela Venda #${id_venda}`, usuarioId]
  );
  const id_nfe = rNfe.insertId;
  for (let idx = 0; idx < itensCalculados.length; idx++) {
    const it = itensCalculados[idx];
    await conn.query(
      'INSERT INTO itens_nfe (id_nfe,num_item,id_produto,quantidade,valor_unitario) VALUES (?,?,?,?,?)',
      [id_nfe, idx + 1, it.id_produto, it.quantidade, it.preco_unitario_aplicado]
    );
  }

  if (id_condicao_pagamento) {
    await gerarParcelas(conn, {
      tabela: 'contas_receber', colunaRef: 'id_venda', idRef: id_venda,
      id_condicao_pagamento, valor_total: valorTotalR,
    });
  } else if (valorTotalR > 0) {
    // Venda à vista: antes não gerava NENHUM registro financeiro — o dinheiro "existia" só
    // em vendas.valor_total e ficava fora do contas a receber, do fluxo de caixa e da
    // conciliação. Agora gera uma parcela única já RECEBIDA, com a baixa no ato.
    await conn.query(
      `INSERT INTO contas_receber (id_venda, numero_parcela, id_forma_pagamento, id_nfe, valor, vencimento, status, data_recebimento, valor_baixado)
       VALUES (?, 1, ?, ?, ?, CURDATE(), 'RECEBIDA', CURDATE(), ?)`,
      [id_venda, id_forma_pagamento, id_nfe, valorTotalR, valorTotalR]
    );
    await conn.query(
      `INSERT INTO baixas_titulo (tipo, id_ref, numero_parcela, data_baixa, valor_principal, id_forma_pagamento, id_usuario)
       VALUES ('RECEBER', ?, 1, CURDATE(), ?, ?, ?)`,
      [id_venda, valorTotalR, id_forma_pagamento, usuarioId]
    );
  }

  return { id_venda, id_nfe, numero_nfe, valor_total: valorTotalR };
}

// Quantidade já devolvida de cada item da venda (num_item → quantidade).
async function devolvidoPorItem(conn, idVenda) {
  const [rows] = await conn.query(
    `SELECT i.num_item, SUM(i.quantidade) AS qtd
     FROM itens_devolucao_venda i JOIN devolucoes_venda d ON d.id_devolucao = i.id_devolucao
     WHERE d.id_venda = ? GROUP BY i.num_item`, [idVenda]);
  return new Map(rows.map((r) => [r.num_item, parseFloat(r.qtd)]));
}

// Cancela uma venda (lançamento errado, desistência antes da entrega): estorna o estoque pelo
// custo da venda, cancela as parcelas e a NF-e e registra o motivo.
//   - mercadoria ENTREGUE ou com devolução registrada → use a devolução (não o cancelamento);
//   - a prazo com parcela paga (total ou parcial) → estorne as baixas antes;
//   - à vista → a baixa do ato é estornada aqui mesmo e o valor precisa ser devolvido.
async function cancelarVenda({ idVenda, motivo, req }) {
  const usuarioId = req?.user?.id_usuario ?? null;
  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[venda]] = await conn.query('SELECT * FROM vendas WHERE id_venda = ? FOR UPDATE', [idVenda]);
    if (!venda) throw new HttpError(404, 'Venda não encontrada');
    if (venda.status === 'CANCELADA') throw new HttpError(400, 'Venda já está cancelada');
    // Cancelar uma venda entregue devolvia TODO o estoque automaticamente, como se a
    // mercadoria tivesse voltado. Entregue = devolução, item a item, com o que voltou de fato.
    if (venda.status === 'ENTREGUE')
      throw new HttpError(409, 'Venda já entregue não é cancelada — registre a devolução dos itens que voltaram');
    if ((await devolvidoPorItem(conn, idVenda)).size)
      throw new HttpError(409, 'A venda já tem devolução registrada — use a devolução para o restante dos itens');

    const aVista = !venda.id_condicao_pagamento;
    if (!aVista) {
      // Parcela com pagamento (total ou parcial): o dinheiro entrou. O gestor estorna as
      // baixas (devolvendo o valor ao cliente) antes de cancelar.
      const [[{ pagas }]] = await conn.query(
        "SELECT COUNT(*) AS pagas FROM contas_receber WHERE id_venda = ? AND status <> 'CANCELADA' AND valor_baixado > 0", [idVenda]);
      if (pagas > 0)
        throw new HttpError(409, `A venda tem ${pagas} parcela(s) já recebida(s), total ou parcialmente — estorne as baixas em Contas a Receber (devolvendo o valor ao cliente) antes de cancelar`);
    } else {
      const [parcelas] = await conn.query(
        "SELECT numero_parcela FROM contas_receber WHERE id_venda = ? AND status <> 'CANCELADA'", [idVenda]);
      for (const p of parcelas) {
        await estornarBaixasAtivas(conn, CONTAS_RECEBER, {
          idRef: idVenda, numParcela: p.numero_parcela, motivo: `Cancelamento da venda: ${motivo}`, req, interna: true,
        });
      }
    }

    const [itens] = await conn.query('SELECT * FROM itens_venda WHERE id_venda = ?', [idVenda]);
    for (const it of itens) {
      // Volta pelo custo da venda (antes NULL = custo médio atual, distorcendo o custo médio).
      await conn.query(
        `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,custo_unitario,id_venda,id_usuario)
         VALUES (?,?,?,?,?,?,?)`,
        [it.id_produto, 'ENTRADA', 'DEVOLUCAO', it.quantidade, it.custo_unitario, idVenda, usuarioId || null]
      );
    }
    await conn.query("UPDATE contas_receber SET status='CANCELADA' WHERE id_venda=? AND status='ABERTA'", [idVenda]);
    await conn.query("UPDATE nfe SET status='CANCELADA' WHERE id_venda=? AND status != 'CANCELADA'", [idVenda]);

    await conn.query("UPDATE vendas SET status='CANCELADA' WHERE id_venda=?", [idVenda]);
    await auditar(conn, {
      entidade: 'vendas', id_registro: idVenda, campo: 'status', antes: venda.status, depois: 'CANCELADA',
      motivo: motivo || null, req,
    });
    await conn.commit();
    if (aVista && venda.id_forma_pagamento) {
      return { aviso: `Venda à vista: devolva ${Number(venda.valor_total).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} ao cliente` };
    }
    return {};
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Devolução (total ou parcial) de itens de uma venda — separada do cancelamento.
//   - o estoque volta pelo custo da venda original (o custo médio não é distorcido);
//   - o valor líquido dos itens devolvidos é abatido das parcelas em aberto, da última para a
//     primeira; o que o cliente já pagou além disso vira reembolso (valor_reembolso);
//   - frete não é devolvido; a NF-e original continua válida.
// itens: [{ num_item, quantidade }]
async function devolverVenda({ idVenda, itens, motivo, req }) {
  const motivoFinal = exigirMotivo(motivo, 'registrar a devolução');
  if (!Array.isArray(itens) || !itens.length) throw new HttpError(400, 'Informe os itens devolvidos');
  const usuarioId = req?.user?.id_usuario ?? null;
  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[venda]] = await conn.query('SELECT * FROM vendas WHERE id_venda = ? FOR UPDATE', [idVenda]);
    if (!venda) throw new HttpError(404, 'Venda não encontrada');
    if (venda.status === 'CANCELADA') throw new HttpError(400, 'Venda cancelada não tem devolução');

    const [itensVenda] = await conn.query('SELECT * FROM itens_venda WHERE id_venda = ?', [idVenda]);
    const porNum = new Map(itensVenda.map((it) => [Number(it.num_item), it]));
    const devolvido = await devolvidoPorItem(conn, idVenda);

    const linhas = [];
    const pedidoPorItem = new Map();
    for (const d of itens) {
      const num = Number(d.num_item);
      const qtd = parseFloat(d.quantidade);
      if (!(qtd > 0)) continue;
      pedidoPorItem.set(num, (pedidoPorItem.get(num) || 0) + qtd);
    }
    if (!pedidoPorItem.size) throw new HttpError(400, 'Informe ao menos um item com quantidade maior que zero');
    for (const [num, qtd] of pedidoPorItem) {
      const it = porNum.get(num);
      if (!it) throw new HttpError(400, `Item ${num} não pertence à venda #${idVenda}`);
      const disponivel = parseFloat(it.quantidade) - (devolvido.get(num) || 0);
      if (qtd > disponivel + 1e-9)
        throw new HttpError(400, `Item ${num}: devolvendo ${qtd}, mas só ${disponivel} pode(m) ser devolvido(s)`);
      const valor = round2((parseFloat(it.valor_total) * qtd) / parseFloat(it.quantidade));
      linhas.push({ num, it, qtd, valor });
    }
    const valorTotal = round2(linhas.reduce((acc, l) => acc + l.valor, 0));
    if (!(valorTotal > 0)) throw new HttpError(400, 'A devolução não tem valor');

    // Abate do saldo das parcelas em aberto, da última para a primeira.
    let restante = valorTotal;
    const [abertas] = await conn.query(
      "SELECT * FROM contas_receber WHERE id_venda = ? AND status = 'ABERTA' ORDER BY numero_parcela DESC FOR UPDATE", [idVenda]);
    for (const p of abertas) {
      if (restante <= 0) break;
      const saldo = round2(parseFloat(p.valor) - parseFloat(p.valor_baixado));
      const abate = Math.min(saldo, restante);
      if (abate <= 0) continue;
      restante = round2(restante - abate);
      const novoValor = round2(parseFloat(p.valor) - abate);
      if (novoValor - parseFloat(p.valor_baixado) > 0.005) {
        await conn.query('UPDATE contas_receber SET valor = ? WHERE id_venda = ? AND numero_parcela = ?', [novoValor, idVenda, p.numero_parcela]);
      } else if (parseFloat(p.valor_baixado) > 0) {
        // já parcialmente paga: o que foi pago passa a ser o valor da parcela, que fica quitada
        await conn.query(
          `UPDATE contas_receber SET valor = valor_baixado, status = 'RECEBIDA',
             data_recebimento = (SELECT MAX(data_baixa) FROM baixas_titulo
                                 WHERE tipo = 'RECEBER' AND id_ref = ? AND numero_parcela = ? AND estornada = FALSE)
           WHERE id_venda = ? AND numero_parcela = ?`, [idVenda, p.numero_parcela, idVenda, p.numero_parcela]);
      } else {
        await conn.query("UPDATE contas_receber SET status = 'CANCELADA' WHERE id_venda = ? AND numero_parcela = ?", [idVenda, p.numero_parcela]);
      }
      await auditar(conn, {
        entidade: 'contas_receber', id_registro: idVenda, campo: `parcela ${p.numero_parcela}: valor`,
        antes: String(p.valor), depois: `${novoValor.toFixed(2)} (devolução)`, motivo: motivoFinal, req,
      });
    }
    const valorAbatido = round2(valorTotal - restante);
    const valorReembolso = restante;

    const [rd] = await conn.query(
      `INSERT INTO devolucoes_venda (id_venda, valor_total, valor_abatido, valor_reembolso, motivo, id_usuario)
       VALUES (?,?,?,?,?,?)`, [idVenda, valorTotal, valorAbatido, valorReembolso, motivoFinal, usuarioId]);
    const idDevolucao = rd.insertId;
    for (const l of linhas) {
      await conn.query(
        `INSERT INTO itens_devolucao_venda (id_devolucao, num_item, id_produto, quantidade, valor, custo_unitario)
         VALUES (?,?,?,?,?,?)`, [idDevolucao, l.num, l.it.id_produto, l.qtd, l.valor, l.it.custo_unitario]);
      await conn.query(
        `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,custo_unitario,id_venda,id_usuario,observacao)
         VALUES (?,?,?,?,?,?,?,?)`,
        [l.it.id_produto, 'ENTRADA', 'DEVOLUCAO', l.qtd, l.it.custo_unitario, idVenda, usuarioId, `Devolução #${idDevolucao}`]);
    }
    await auditar(conn, {
      entidade: 'vendas', id_registro: idVenda, campo: `devolução #${idDevolucao}`, antes: null,
      depois: `${linhas.length} item(ns), ${valorTotal.toFixed(2)} (abatido ${valorAbatido.toFixed(2)}, reembolso ${valorReembolso.toFixed(2)})`,
      motivo: motivoFinal, req,
    });
    await conn.commit();
    return { id_devolucao: idDevolucao, valor_total: valorTotal, valor_abatido: valorAbatido, valor_reembolso: valorReembolso };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { criarVenda, registrarVenda, cancelarVenda, devolverVenda, devolvidoPorItem };
