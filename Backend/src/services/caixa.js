'use strict';

async function getCaixaAberto(conn) {
  const [[caixa]] = await conn.query(
    "SELECT * FROM caixas WHERE status = 'ABERTO' ORDER BY id_caixa DESC LIMIT 1"
  );
  return caixa || null;
}

// Trava a linha do caixa (FOR UPDATE) para recalcular valor_atual sem "perder" um
// movimento concorrente — sem isso, dois movimentos quase simultâneos podiam ler o
// mesmo valor_atual antigo e um deles sobrescrever o incremento do outro.
async function registrarMovimento(conn, { id_caixa, tipo, valor, descricao, id_usuario, id_forma_pagamento, id_venda }) {
  const [[caixa]] = await conn.query('SELECT valor_atual FROM caixas WHERE id_caixa = ? FOR UPDATE', [id_caixa]);
  const novoValor = tipo === 'ENTRADA' ? Number(caixa.valor_atual) + valor : Number(caixa.valor_atual) - valor;

  const [result] = await conn.query(
    `INSERT INTO caixa_movimentos (id_caixa, tipo, descricao, valor, id_forma_pagamento, id_venda, id_usuario)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id_caixa, tipo, descricao || null, valor, id_forma_pagamento || null, id_venda || null, id_usuario || null]
  );
  await conn.query('UPDATE caixas SET valor_atual = ? WHERE id_caixa = ?', [novoValor, id_caixa]);
  return { id_movimento: result.insertId, valor_atual: novoValor };
}

module.exports = { getCaixaAberto, registrarMovimento };
