'use strict';

const { dataLocalISO, HttpError } = require('../utils/http');

// Incrementa e lê um contador atômico dentro da transação em curso (UPDATE trava a
// linha até o commit/rollback), evitando que duas requisições concorrentes recebam
// o mesmo próximo número (o que antes só falhava tarde, na UNIQUE KEY, com erro feio).
async function proximoNumero(conn, nome) {
  const [r] = await conn.query('UPDATE contadores SET valor = valor + 1 WHERE nome = ?', [nome]);
  // Sem a linha do contador o UPDATE não afeta nada e o SELECT volta vazio — antes isso virava
  // um "Cannot read properties of undefined" genérico. Os contadores são criados no boot
  // (migracoes.js), então chegar aqui indica banco fora do schema esperado.
  if (!r.affectedRows) throw new Error(`Contador de numeração "${nome}" não existe na tabela contadores — reinicie o backend para aplicar as migrações`);
  const [[row]] = await conn.query('SELECT valor FROM contadores WHERE nome = ?', [nome]);
  return row.valor;
}

// Gera as parcelas de uma condição de pagamento em contas_pagar/contas_receber.
// A última parcela recebe o valor restante exato (em vez de valor*percentual/100),
// absorvendo o arredondamento das demais — assim a soma das parcelas nunca fica
// alguns centavos abaixo do valor_total (ex.: 3x 33,33% de R$100 fechando em R$99,99).
// "AAAA-MM-DD" (ou Date) → Date à meia-noite LOCAL (new Date("AAAA-MM-DD") seria UTC).
function _dataBaseLocal(v) {
  if (!v) return new Date();
  if (v instanceof Date) return new Date(v.getFullYear(), v.getMonth(), v.getDate());
  const [a, m, d] = String(v).slice(0, 10).split('-').map(Number);
  return new Date(a, m - 1, d);
}

// dataBase: a partir de quando contam os dias de vencimento (venda: hoje; compra: emissão da
// nota do fornecedor — antes era sempre "hoje", e uma compra confirmada dias depois da emissão
// ficava com vencimentos errados).
// Condição inativa ou sem parcelas é recusada: antes gerarParcelas simplesmente não gerava
// nada, e a venda/compra a prazo ficava SEM títulos a receber/pagar, em silêncio.
async function gerarParcelas(conn, { tabela, colunaRef, idRef, id_condicao_pagamento, valor_total, dataBase }) {
  const [[cond]] = await conn.query(
    'SELECT condicao_pagamento, ativo FROM condicoes_pagamento WHERE id_condicao_pagamento = ?', [id_condicao_pagamento]
  );
  if (!cond) throw new HttpError(400, 'Condição de pagamento não encontrada');
  if (!cond.ativo) throw new HttpError(400, `A condição de pagamento "${cond.condicao_pagamento}" está inativa`);
  const [parcelas] = await conn.query(
    'SELECT * FROM condicao_pagamento_parcelas WHERE id_condicao_pagamento = ? ORDER BY numero_parcela',
    [id_condicao_pagamento]
  );
  if (!parcelas.length)
    throw new HttpError(400, `A condição de pagamento "${cond.condicao_pagamento}" não tem parcelas configuradas`);
  const total = Math.round(parseFloat(valor_total || 0) * 100) / 100;
  if (!(total > 0))
    throw new HttpError(400, 'Operação de valor zero não gera parcelas — use pagamento à vista');

  // Calcula TODAS as parcelas antes de gravar qualquer uma: nenhuma pode ser zero ou negativa,
  // e a soma tem que fechar exatamente no total. Antes, um percentual 0 virava 100%
  // (`percentual || 100`) e uma condição 50% / 0% / 50% de R$ 100 gerava R$ 50, R$ 100 e
  // −R$ 50 — a soma batia, mas a cobrança era absurda.
  const calculadas = [];
  let acumulado = 0;
  for (let i = 0; i < parcelas.length; i++) {
    const p = parcelas[i];
    const percentual = parseFloat(p.percentual ?? 100);
    const dtVenc = _dataBaseLocal(dataBase);
    dtVenc.setDate(dtVenc.getDate() + (p.dias_vencimento || 0));
    const ehUltima = i === parcelas.length - 1;
    const valor = ehUltima
      ? Math.round((total - acumulado) * 100) / 100
      : Math.round(total * percentual) / 100;
    if (!ehUltima) acumulado = Math.round((acumulado + valor) * 100) / 100;
    calculadas.push({ p, valor, vencimento: dataLocalISO(dtVenc) });
  }
  const invalida = calculadas.find((c) => !(c.valor > 0));
  if (invalida)
    throw new HttpError(400, `A condição de pagamento "${cond.condicao_pagamento}" gera a parcela ${invalida.p.numero_parcela} com valor ${invalida.valor.toFixed(2)} — revise os percentuais da condição`);
  const soma = Math.round(calculadas.reduce((s, c) => s + c.valor, 0) * 100) / 100;
  if (soma !== total)
    throw new Error(`Parcelas somam ${soma.toFixed(2)} e o total é ${total.toFixed(2)}`); // invariante: nunca deve ocorrer

  for (const { p, valor, vencimento } of calculadas) {
    await conn.query(
      `INSERT INTO ${tabela} (${colunaRef}, numero_parcela, id_forma_pagamento, valor, vencimento) VALUES (?,?,?,?,?)`,
      [idRef, p.numero_parcela, p.id_forma_pagamento, valor.toFixed(2), vencimento]
    );
  }
}

module.exports = { proximoNumero, gerarParcelas };
