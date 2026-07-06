'use strict';

const env = require('../config/env');
const db  = require('../config/db');

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// "YYYY-MM-DD" a partir do horário LOCAL do servidor — nunca use Date#toISOString()
// para isso: ele converte para UTC antes de fatiar a data, o que em fusos negativos
// (ex.: Brasília, UTC-3) empurra a data para o dia anterior sempre que o horário local
// cair depois das 21h (21h local = 00h UTC do dia seguinte). Como as colunas DATETIME do
// MySQL usam o fuso do próprio servidor (não UTC), comparações de data precisam ficar
// no mesmo referencial local, senão "hoje" no filtro nunca bate com "hoje" no banco.
function dataLocalISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sendError(res, err, status = 500) {
  if (err.code === 'LIMIT_FILE_SIZE')
    return res.status(400).json({ error: 'Arquivo muito grande (máximo 2MB)' });
  if (err.code === 'ER_DUP_ENTRY') {
    const m = err.message || '';
    let campo = 'campo';
    if (/cpf_cnpj/i.test(m))     campo = 'CPF/CNPJ';
    if (/login/i.test(m))        campo = 'Login';
    if (/email/i.test(m))        campo = 'E-mail';
    if (/codigo_barras/i.test(m)) campo = 'Código de barras';
    if (/placa/i.test(m))        campo = 'Placa do veículo';
    return res.status(409).json({ error: `${campo} já cadastrado` });
  }
  if (err.code === 'ER_NO_REFERENCED_ROW_2')
    return res.status(400).json({ error: 'Referência inválida: registro relacionado não encontrado' });
  if (err.code === 'ER_ROW_IS_REFERENCED_2')
    return res.status(409).json({ error: 'Não é possível remover: registro em uso por outros dados' });
  if (err.sqlState === '45000')
    return res.status(400).json({ error: err.message });
  console.error(env.NODE_ENV === 'production' ? err.message : err);
  res.status(status).json({ error: env.NODE_ENV === 'production' ? 'Erro interno do servidor' : err.message });
}

// Neutraliza fórmulas embutidas em exports CSV/Excel (=, +, -, @ no início da célula):
// abrir o arquivo no Excel/Sheets executaria a "fórmula" se o valor não for prefixado.
function sanitizeCsvCell(value) {
  const s = String(value ?? '');
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

function csvLinha(row) {
  return Object.values(row).map((v) => `"${sanitizeCsvCell(v).replace(/"/g, '""')}"`).join(',');
}

function buildUpdate(body, allowed) {
  const entries = Object.entries(body).filter(([k]) => allowed.includes(k));
  if (!entries.length) return null;
  return { fields: entries.map(([k]) => k), values: entries.map(([, v]) => v) };
}

async function paginatedQuery(table, cols, searchFields, search, orderBy, page, limit, extraWhere = '', extraParams = []) {
  const offset = (page - 1) * limit;
  const conds  = [...(extraWhere ? [extraWhere] : [])];
  const params = [...extraParams];
  if (search) {
    const term = `%${String(search).trim().slice(0, 100)}%`;
    conds.push('(' + searchFields.map(() => '?? LIKE ?').join(' OR ') + ')');
    searchFields.forEach((f) => params.push(f, term));
  }
  const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
  const [[{ total }]] = await db.pool.query(`SELECT COUNT(*) AS total FROM ${table}${where}`, params);
  const [rows]        = await db.pool.query(`SELECT ${cols} FROM ${table}${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  return { rows, total };
}

module.exports = { asyncHandler, dataLocalISO, sendError, buildUpdate, paginatedQuery, csvLinha };
