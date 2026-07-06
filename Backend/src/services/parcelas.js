'use strict';

const { dataLocalISO } = require('../utils/http');

// Incrementa e lê um contador atômico dentro da transação em curso (UPDATE trava a
// linha até o commit/rollback), evitando que duas requisições concorrentes recebam
// o mesmo próximo número (o que antes só falhava tarde, na UNIQUE KEY, com erro feio).
async function proximoNumero(conn, nome) {
  await conn.query('UPDATE contadores SET valor = valor + 1 WHERE nome = ?', [nome]);
  const [[row]] = await conn.query('SELECT valor FROM contadores WHERE nome = ?', [nome]);
  return row.valor;
}

// Gera as parcelas de uma condição de pagamento em contas_pagar/contas_receber.
// A última parcela recebe o valor restante exato (em vez de valor*percentual/100),
// absorvendo o arredondamento das demais — assim a soma das parcelas nunca fica
// alguns centavos abaixo do valor_total (ex.: 3x 33,33% de R$100 fechando em R$99,99).
async function gerarParcelas(conn, { tabela, colunaRef, idRef, id_condicao_pagamento, valor_total }) {
  const [parcelas] = await conn.query(
    'SELECT * FROM condicao_pagamento_parcelas WHERE id_condicao_pagamento = ? ORDER BY numero_parcela',
    [id_condicao_pagamento]
  );
  if (!parcelas.length) return;
  const total = parseFloat(valor_total || 0);
  let acumulado = 0;
  for (let i = 0; i < parcelas.length; i++) {
    const p = parcelas[i];
    const dtVenc = new Date();
    dtVenc.setDate(dtVenc.getDate() + (p.dias_vencimento || 0));
    const vencimento = dataLocalISO(dtVenc);
    const ehUltima = i === parcelas.length - 1;
    const valorParcela = ehUltima
      ? (total - acumulado).toFixed(2)
      : ((total * parseFloat(p.percentual || 100)) / 100).toFixed(2);
    if (!ehUltima) acumulado += parseFloat(valorParcela);
    await conn.query(
      `INSERT INTO ${tabela} (${colunaRef}, numero_parcela, id_forma_pagamento, valor, vencimento) VALUES (?,?,?,?,?)`,
      [idRef, p.numero_parcela, p.id_forma_pagamento, valorParcela, vencimento]
    );
  }
}

module.exports = { proximoNumero, gerarParcelas };
