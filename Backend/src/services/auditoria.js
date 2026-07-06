'use strict';

const db = require('../config/db');

// Compara `antes` (linha atual do banco) com `campos` (o que está sendo atualizado) e
// grava uma linha de auditoria para cada campo que realmente mudou de valor.
// Complementa `logs`, que só sabe "quem chamou qual rota", não "o que mudou".
function registrarAuditoria(entidade, id_registro, antes, campos, id_usuario) {
  if (!db.pool || !antes) return;
  for (const [campo, valorNovo] of Object.entries(campos)) {
    if (valorNovo === undefined) continue;
    const valorAntigo = antes[campo];
    const antigoStr = valorAntigo === null || valorAntigo === undefined ? null : String(valorAntigo);
    const novoStr    = valorNovo  === null ? null : String(valorNovo);
    if (antigoStr === novoStr) continue;
    db.pool.query(
      'INSERT INTO auditoria (entidade,id_registro,campo,valor_antigo,valor_novo,id_usuario) VALUES (?,?,?,?,?,?)',
      [entidade, id_registro, campo, antigoStr, novoStr, id_usuario ?? null]
    ).catch(() => {});
  }
}

// Registra a exclusão de um registro inteiro (não um campo específico) — usado em
// exclusões protegidas por confirmação de senha (usuários, produtos), para preservar
// no log um retrato do que foi apagado e por quem, já que a linha original deixa de existir.
function registrarExclusao(entidade, id_registro, dadosAntigos, id_usuario) {
  if (!db.pool || !dadosAntigos) return;
  db.pool.query(
    'INSERT INTO auditoria (entidade,id_registro,campo,valor_antigo,valor_novo,id_usuario) VALUES (?,?,?,?,?,?)',
    [entidade, id_registro, 'exclusao', JSON.stringify(dadosAntigos), null, id_usuario ?? null]
  ).catch(() => {});
}

module.exports = { registrarAuditoria, registrarExclusao };
