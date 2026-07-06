'use strict';

const db = require('../config/db');

// CNH não é obrigatória em geral, mas passa a ser quando o cargo do funcionário é Motorista
// (casamento por nome do cargo, já que não há um campo "tipo" em cargos).
async function cargoExigeCnh(id_cargo) {
  if (!id_cargo) return false;
  const [[cargo]] = await db.pool.query('SELECT cargo FROM cargos WHERE id_cargo = ?', [id_cargo]);
  return !!(cargo && /motorista/i.test(cargo.cargo));
}

module.exports = { cargoExigeCnh };
