'use strict';

const db = require('../config/db');

// Trilha de auditoria (tabela `auditoria`, só de inclusão — triggers no banco impedem UPDATE e
// DELETE). Complementa `logs`, que só sabe "quem chamou qual rota", não "o que mudou".
//
// Duas formas de gravar:
//   • auditar(conn, evento)  — AGUARDADA e dentro da transação da operação: se a auditoria
//     falhar, a operação inteira é desfeita. Use em tudo que mexe com dinheiro, estoque ou
//     documento fiscal (não pode existir alteração sem rastro).
//   • registrarAuditoria / registrarExclusao — "dispara e esquece", para cadastros.

const str = (v) => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v));

// Contexto de quem fez: usuário (pode ser nulo para o admin do .env) e IP de origem.
const contexto = (req) => ({ id_usuario: req?.user?.id_usuario ?? null, ip: req?.ip ?? null });

// evento: { entidade, id_registro, campo, antes, depois, motivo, req }
async function auditar(conn, { entidade, id_registro, campo, antes, depois, motivo, req }) {
  const { id_usuario, ip } = contexto(req);
  await (conn || db.pool).query(
    `INSERT INTO auditoria (entidade, id_registro, campo, valor_antigo, valor_novo, id_usuario, motivo, ip)
     VALUES (?,?,?,?,?,?,?,?)`,
    [entidade, Number(id_registro) || 0, campo, str(antes), str(depois), id_usuario, motivo || null, ip]
  );
}

// Compara `antes` (linha atual do banco) com `campos` (o que está sendo atualizado) e
// grava uma linha de auditoria para cada campo que realmente mudou de valor.
function registrarAuditoria(entidade, id_registro, antes, campos, id_usuario, extra = {}) {
  if (!db.pool || !antes) return;
  for (const [campo, valorNovo] of Object.entries(campos)) {
    if (valorNovo === undefined) continue;
    const antigoStr = str(antes[campo]);
    const novoStr   = str(valorNovo);
    if (antigoStr === novoStr) continue;
    db.pool.query(
      'INSERT INTO auditoria (entidade,id_registro,campo,valor_antigo,valor_novo,id_usuario,motivo,ip) VALUES (?,?,?,?,?,?,?,?)',
      [entidade, id_registro, campo, antigoStr, novoStr, id_usuario ?? null, extra.motivo || null, extra.ip || null]
    ).catch((err) => console.error('[auditoria] falha ao registrar:', err.message));
  }
}

// Registra a exclusão de um registro inteiro (não um campo específico), preservando um
// retrato do que foi apagado e por quem, já que a linha original deixa de existir.
function registrarExclusao(entidade, id_registro, dadosAntigos, id_usuario, extra = {}) {
  if (!db.pool || !dadosAntigos) return;
  db.pool.query(
    'INSERT INTO auditoria (entidade,id_registro,campo,valor_antigo,valor_novo,id_usuario,motivo,ip) VALUES (?,?,?,?,?,?,?,?)',
    [entidade, id_registro, 'exclusao', JSON.stringify(dadosAntigos), null, id_usuario ?? null, extra.motivo || null, extra.ip || null]
  ).catch((err) => console.error('[auditoria] falha ao registrar:', err.message));
}

module.exports = { auditar, registrarAuditoria, registrarExclusao, contexto };
