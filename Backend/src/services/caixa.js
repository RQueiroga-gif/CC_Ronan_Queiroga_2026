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
//
// A soma/subtração acontece em DECIMAL, dentro do MySQL (valor_atual = valor_atual ± ?),
// nunca convertendo para float JS (IEEE-754): depois de muitos movimentos, o acúmulo de
// erros de ponto flutuante (0.1 + 0.2 = 0.30000000000000004) faria o campo "diferenca" do
// fechamento acusar quebras de caixa fantasma. O FOR UPDATE mantém a atomicidade.
async function registrarMovimento(conn, { id_caixa, tipo, valor, descricao, id_usuario, id_forma_pagamento, id_venda }) {
  await conn.query('SELECT id_caixa FROM caixas WHERE id_caixa = ? FOR UPDATE', [id_caixa]);

  const [result] = await conn.query(
    `INSERT INTO caixa_movimentos (id_caixa, tipo, descricao, valor, id_forma_pagamento, id_venda, id_usuario)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id_caixa, tipo, descricao || null, valor, id_forma_pagamento || null, id_venda || null, id_usuario || null]
  );
  await conn.query(
    `UPDATE caixas SET valor_atual = valor_atual ${tipo === 'ENTRADA' ? '+' : '-'} ? WHERE id_caixa = ?`,
    [valor, id_caixa]
  );
  const [[{ valor_atual }]] = await conn.query('SELECT valor_atual FROM caixas WHERE id_caixa = ?', [id_caixa]);
  return { id_movimento: result.insertId, valor_atual };
}

module.exports = { getCaixaAberto, registrarMovimento };
