'use strict';

// Gera uma notificação real (persistida) quando o saldo de um produto cruza para
// nível crítico (<= estoque_minimo). Evita duplicar: só cria uma nova se não existir
// outra ainda não lida para o mesmo produto — dedup pelo nome do produto (prefixo da
// mensagem), não pela mensagem inteira, já que a quantidade muda a cada ajuste e uma
// comparação exata deixaria passar uma notificação nova por cada saldo diferente.
async function notificarEstoqueCritico(conn, { produto, saldo_atual, estoque_minimo }) {
  const saldo = parseFloat(saldo_atual);
  const minimo = parseFloat(estoque_minimo || 0);
  if (saldo > minimo) return;

  const titulo = 'Estoque crítico';
  const mensagem = `${produto}: ${saldo} un. em estoque (mínimo ${minimo})`;

  const [[existente]] = await conn.query(
    `SELECT id FROM notificacoes WHERE tipo = 'ESTOQUE' AND titulo = ? AND mensagem LIKE ? AND lida = 0 LIMIT 1`,
    [titulo, `${produto}:%`]
  );
  if (existente) return;

  await conn.query(
    `INSERT INTO notificacoes (tipo, titulo, mensagem) VALUES ('ESTOQUE', ?, ?)`,
    [titulo, mensagem]
  );
}

module.exports = { notificarEstoqueCritico };
