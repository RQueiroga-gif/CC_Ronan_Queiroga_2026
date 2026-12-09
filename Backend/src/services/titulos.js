'use strict';

// Baixa, estorno e cancelamento de títulos (parcelas de contas_pagar e contas_receber).
//
// Cada pagamento/recebimento é uma BAIXA em baixas_titulo — pode ser parcial e leva juros,
// multa e desconto. A parcela guarda em valor_baixado a soma do principal das baixas ativas;
// só vira PAGA/RECEBIDA quando o saldo (valor - valor_baixado) zera.
//
//   baixa (total ou parcial)     qualquer perfil financeiro; data nem futura nem antes da origem
//   encargos                     por padrão os da condição de pagamento (juros ao mês pro rata,
//                                multa após o vencimento, desconto até o vencimento); dispensar
//                                juros/multa ou dar desconto acima do previsto exige gestor
//   estorno de uma baixa         só gestor, com motivo (a baixa fica marcada, não é apagada)
//   cancelamento da parcela      só gestor, com motivo, e só sem baixas ativas
// Toda mudança vai para a auditoria, na mesma transação.

const { HttpError, dataLocalISO } = require('../utils/http');
const { emTransacao } = require('../utils/transacao');
const { auditar } = require('./auditoria');
const { exigirGestor, exigirMotivo } = require('../config/governanca');

const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
const TOL = 0.005;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
const isoDe = (d) => (d instanceof Date ? dataLocalISO(d) : String(d).slice(0, 10));
const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000);

const CONTAS_PAGAR = {
  tipo: 'PAGAR', tabela: 'contas_pagar', colunaRef: 'id_compra', entidade: 'contas_pagar',
  statusQuitado: 'PAGA', colunaData: 'data_pagamento', rotulo: 'Conta a pagar',
  sqlDataOrigem: `SELECT DATE_FORMAT(n.dataEmissaoNfe, '%Y-%m-%d') AS d FROM Compras c
                  JOIN NotasFiscalEletronica n ON n.numNfe = c.numNfe AND n.serie = c.serie AND n.modelo = c.modelo AND n.codForn = c.codForn
                  WHERE c.idCompra = ?`,
  sqlCondicao: `SELECT cp.juros, cp.multa, cp.desconto FROM Compras c
                JOIN condicoes_pagamento cp ON cp.id_condicao_pagamento = c.idCondPagto WHERE c.idCompra = ?`,
};
const CONTAS_RECEBER = {
  tipo: 'RECEBER', tabela: 'contas_receber', colunaRef: 'id_venda', entidade: 'contas_receber',
  statusQuitado: 'RECEBIDA', colunaData: 'data_recebimento', rotulo: 'Conta a receber',
  sqlDataOrigem: "SELECT DATE_FORMAT(data_venda, '%Y-%m-%d') AS d FROM vendas WHERE id_venda = ?",
  sqlCondicao: `SELECT cp.juros, cp.multa, cp.desconto FROM vendas v
                JOIN condicoes_pagamento cp ON cp.id_condicao_pagamento = v.id_condicao_pagamento WHERE v.id_venda = ?`,
};

async function travarTitulo(conn, cfg, idRef, numParcela) {
  const [[titulo]] = await conn.query(
    `SELECT * FROM ${cfg.tabela} WHERE ${cfg.colunaRef} = ? AND numero_parcela = ? FOR UPDATE`, [idRef, numParcela]
  );
  if (!titulo) throw new HttpError(404, `${cfg.rotulo} não encontrada`);
  return titulo;
}

const saldoDe = (t) => round2(parseFloat(t.valor) - parseFloat(t.valor_baixado || 0));

async function validarData(conn, cfg, idRef, data) {
  if (!RE_DATA.test(data)) throw new HttpError(400, 'Data no formato AAAA-MM-DD');
  if (data > dataLocalISO()) throw new HttpError(400, 'A data da baixa não pode estar no futuro');
  // Nem antes da operação que gerou o título (venda / emissão da nota do fornecedor).
  const [[origem]] = await conn.query(cfg.sqlDataOrigem, [idRef]);
  const dataOrigem = origem?.d ? String(origem.d).slice(0, 10) : null;
  if (dataOrigem && data < dataOrigem)
    throw new HttpError(400, `A data da baixa não pode ser anterior a ${dataOrigem.split('-').reverse().join('/')} (data da operação de origem)`);
}

// Encargos previstos na condição de pagamento para pagar `principal` na data `data`.
//   atraso > 0: multa % fixa + juros % ao mês, pro rata dia (30 dias);
//   em dia:     desconto % (pontualidade / antecipação).
async function calcularEncargos(conn, cfg, titulo, data, principal) {
  const [[cond]] = await conn.query(cfg.sqlCondicao, [titulo[cfg.colunaRef]]);
  const pct = (v) => parseFloat(v || 0) || 0;
  const diasAtraso = Math.max(0, diasEntre(isoDe(titulo.vencimento), data));
  if (diasAtraso > 0) {
    return {
      dias_atraso: diasAtraso,
      multa: round2((principal * pct(cond?.multa)) / 100),
      juros: round2((principal * pct(cond?.juros) * diasAtraso) / 3000),
      desconto: 0,
    };
  }
  return { dias_atraso: 0, multa: 0, juros: 0, desconto: round2((principal * pct(cond?.desconto)) / 100) };
}

// Simulação para a tela (não grava nada).
async function simularBaixa(cfg, { idRef, numParcela, data, valor }) {
  return emTransacao(async (conn) => {
    const [[titulo]] = await conn.query(
      `SELECT * FROM ${cfg.tabela} WHERE ${cfg.colunaRef} = ? AND numero_parcela = ?`, [idRef, numParcela]);
    if (!titulo) throw new HttpError(404, `${cfg.rotulo} não encontrada`);
    const saldo = saldoDe(titulo);
    const dataBaixa = data && RE_DATA.test(data) ? data : dataLocalISO();
    const principal = Math.min(saldo, num(valor) ?? saldo);
    const enc = await calcularEncargos(conn, cfg, titulo, dataBaixa, principal);
    return { saldo, principal, data: dataBaixa, ...enc, valor_pago: round2(principal + enc.juros + enc.multa - enc.desconto) };
  });
}

// Registra uma baixa (total ou parcial) dentro da transação do chamador.
async function registrarBaixa(conn, cfg, { idRef, numParcela, body = {}, req, interna = false }) {
  const titulo = await travarTitulo(conn, cfg, idRef, numParcela);
  if (titulo.status !== 'ABERTA')
    throw new HttpError(400, titulo.status === 'CANCELADA' ? 'Parcela cancelada não pode ser baixada' : `A parcela já está ${titulo.status}`);
  const saldo = saldoDe(titulo);

  const principal = round2(num(body.valor) ?? saldo);
  if (!(principal > 0)) throw new HttpError(400, 'O valor da baixa precisa ser maior que zero');
  if (principal > saldo + TOL)
    throw new HttpError(400, `O valor da baixa (${principal.toFixed(2)}) é maior que o saldo da parcela (${saldo.toFixed(2)})`);

  const data = body.data || body[cfg.colunaData] || dataLocalISO();
  await validarData(conn, cfg, idRef, data);

  const previsto = await calcularEncargos(conn, cfg, titulo, data, principal);
  const juros = round2(num(body.juros) ?? previsto.juros);
  const multa = round2(num(body.multa) ?? previsto.multa);
  const desconto = round2(num(body.desconto) ?? previsto.desconto);
  if (juros < 0 || multa < 0 || desconto < 0) throw new HttpError(400, 'Juros, multa e desconto não podem ser negativos');
  if (desconto > principal + TOL) throw new HttpError(400, 'O desconto não pode ser maior que o valor baixado');
  if (!interna) {
    if (juros + multa < previsto.juros + previsto.multa - TOL)
      exigirGestor(req.user, `dispensar juros/multa (previsto ${(previsto.juros + previsto.multa).toFixed(2)} por ${previsto.dias_atraso} dia(s) de atraso)`);
    if (desconto > previsto.desconto + TOL)
      exigirGestor(req.user, `conceder desconto acima do previsto na condição (${previsto.desconto.toFixed(2)})`);
  }

  const [r] = await conn.query(
    `INSERT INTO baixas_titulo (tipo, id_ref, numero_parcela, data_baixa, valor_principal, juros, multa, desconto, id_forma_pagamento, id_usuario)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [cfg.tipo, idRef, numParcela, data, principal, juros, multa, desconto,
     body.id_forma_pagamento || titulo.id_forma_pagamento, req?.user?.id_usuario ?? null]
  );
  const novoBaixado = round2(parseFloat(titulo.valor_baixado || 0) + principal);
  const quitou = parseFloat(titulo.valor) - novoBaixado <= TOL;
  await conn.query(
    `UPDATE ${cfg.tabela} SET valor_baixado = ?, status = ?, ${cfg.colunaData} = ? WHERE ${cfg.colunaRef} = ? AND numero_parcela = ?`,
    [novoBaixado, quitou ? cfg.statusQuitado : 'ABERTA', quitou ? data : null, idRef, numParcela]
  );
  const valorPago = round2(principal + juros + multa - desconto);
  await auditar(conn, {
    entidade: cfg.entidade, id_registro: idRef, campo: `parcela ${numParcela}: baixa #${r.insertId}`,
    antes: `saldo ${saldo.toFixed(2)}`,
    depois: `${quitou ? cfg.statusQuitado : 'PARCIAL'} em ${data}: principal ${principal.toFixed(2)}, juros ${juros.toFixed(2)}, multa ${multa.toFixed(2)}, desconto ${desconto.toFixed(2)} = ${valorPago.toFixed(2)}`,
    req,
  });
  return {
    id_baixa: r.insertId, status: quitou ? cfg.statusQuitado : 'ABERTA', saldo: round2(saldo - principal),
    valor_principal: principal, juros, multa, desconto, valor_pago: valorPago, [cfg.colunaData]: quitou ? data : null,
  };
}

// Estorna uma baixa (cheque devolvido, lançamento errado...). Dentro da transação do chamador.
async function estornarBaixa(conn, cfg, { idBaixa, motivo, req, interna = false }) {
  if (!interna) exigirGestor(req.user, 'estornar uma baixa');
  const motivoFinal = exigirMotivo(motivo, 'estornar a baixa');
  const [[baixa]] = await conn.query('SELECT * FROM baixas_titulo WHERE id_baixa = ? AND tipo = ? FOR UPDATE', [idBaixa, cfg.tipo]);
  if (!baixa) throw new HttpError(404, 'Baixa não encontrada');
  if (baixa.estornada) throw new HttpError(400, 'Esta baixa já foi estornada');
  const titulo = await travarTitulo(conn, cfg, baixa.id_ref, baixa.numero_parcela);
  if (titulo.status === 'CANCELADA') throw new HttpError(400, 'Parcela cancelada não pode ser alterada');

  await conn.query('UPDATE baixas_titulo SET estornada = TRUE, data_estorno = NOW(), motivo_estorno = ? WHERE id_baixa = ?', [motivoFinal, idBaixa]);
  const novoBaixado = Math.max(0, round2(parseFloat(titulo.valor_baixado) - parseFloat(baixa.valor_principal)));
  await conn.query(
    `UPDATE ${cfg.tabela} SET valor_baixado = ?, status = 'ABERTA', ${cfg.colunaData} = NULL WHERE ${cfg.colunaRef} = ? AND numero_parcela = ?`,
    [novoBaixado, baixa.id_ref, baixa.numero_parcela]
  );
  await auditar(conn, {
    entidade: cfg.entidade, id_registro: baixa.id_ref, campo: `parcela ${baixa.numero_parcela}: baixa #${idBaixa}`,
    antes: `${titulo.status} (baixa de ${parseFloat(baixa.valor_pago).toFixed(2)} em ${isoDe(baixa.data_baixa)})`,
    depois: 'ESTORNADA', motivo: motivoFinal, req,
  });
  return { id_baixa: Number(idBaixa), status: 'ABERTA', saldo: round2(parseFloat(titulo.valor) - novoBaixado) };
}

async function estornarBaixasAtivas(conn, cfg, { idRef, numParcela, motivo, req, interna = false }) {
  const [baixas] = await conn.query(
    'SELECT id_baixa FROM baixas_titulo WHERE tipo = ? AND id_ref = ? AND numero_parcela = ? AND estornada = FALSE ORDER BY id_baixa DESC',
    [cfg.tipo, idRef, numParcela]
  );
  for (const b of baixas) await estornarBaixa(conn, cfg, { idBaixa: b.id_baixa, motivo, req, interna });
  return baixas.length;
}

async function listarBaixas(conn, cfg, idRef, numParcela) {
  const [rows] = await conn.query(
    `SELECT b.*, fp.forma_pagamento, u.login AS usuario
     FROM baixas_titulo b
     LEFT JOIN formas_pagamento fp ON fp.id_forma_pagamento = b.id_forma_pagamento
     LEFT JOIN usuarios u ON u.id_usuario = b.id_usuario
     WHERE b.tipo = ? AND b.id_ref = ? AND b.numero_parcela = ? ORDER BY b.id_baixa`,
    [cfg.tipo, idRef, numParcela]
  );
  return rows;
}

// PUT /api/contas-*/:id/:parcela — mantém o contrato antigo por status:
//   PAGA/RECEBIDA → baixa do saldo inteiro (aceita juros, multa, desconto e data)
//   ABERTA        → estorna todas as baixas ativas (gestor + motivo)
//   CANCELADA     → cancela a parcela (gestor + motivo, sem baixas ativas)
async function atualizarTitulo(cfg, { idRef, numParcela, body, req }) {
  const { status, motivo } = body || {};
  if (![cfg.statusQuitado, 'ABERTA', 'CANCELADA'].includes(status))
    throw new HttpError(400, `Status inválido — use ${cfg.statusQuitado}, ABERTA (estorno) ou CANCELADA`);

  return emTransacao(async (conn) => {
    if (status === cfg.statusQuitado) {
      const r = await registrarBaixa(conn, cfg, { idRef, numParcela, body: { ...body, valor: undefined }, req });
      return { status: r.status, [cfg.colunaData]: r[cfg.colunaData], baixa: r };
    }
    const titulo = await travarTitulo(conn, cfg, idRef, numParcela);
    if (titulo.status === 'CANCELADA') throw new HttpError(400, 'Parcela cancelada não pode ser alterada');
    if (status === 'ABERTA') {
      if (!(parseFloat(titulo.valor_baixado) > 0)) throw new HttpError(400, 'A parcela não tem baixa para estornar');
      exigirGestor(req.user, 'estornar uma baixa');
      const motivoFinal = exigirMotivo(motivo, 'estornar a baixa');
      const n = await estornarBaixasAtivas(conn, cfg, { idRef, numParcela, motivo: motivoFinal, req });
      return { status: 'ABERTA', [cfg.colunaData]: null, baixas_estornadas: n };
    }
    // ABERTA → CANCELADA
    if (titulo.status !== 'ABERTA' || parseFloat(titulo.valor_baixado) > 0)
      throw new HttpError(400, 'Só parcelas em aberto e sem pagamento podem ser canceladas — estorne as baixas antes');
    exigirGestor(req.user, 'cancelar uma parcela');
    const motivoFinal = exigirMotivo(motivo, 'cancelar a parcela');
    await conn.query(`UPDATE ${cfg.tabela} SET status = 'CANCELADA' WHERE ${cfg.colunaRef} = ? AND numero_parcela = ?`, [idRef, numParcela]);
    await auditar(conn, {
      entidade: cfg.entidade, id_registro: idRef, campo: `parcela ${numParcela}: status`,
      antes: `ABERTA (${titulo.valor})`, depois: 'CANCELADA', motivo: motivoFinal, req,
    });
    return { status: 'CANCELADA', [cfg.colunaData]: null };
  });
}

module.exports = {
  atualizarTitulo, registrarBaixa, estornarBaixa, estornarBaixasAtivas, listarBaixas, simularBaixa,
  calcularEncargos, CONTAS_PAGAR, CONTAS_RECEBER, round2,
};
