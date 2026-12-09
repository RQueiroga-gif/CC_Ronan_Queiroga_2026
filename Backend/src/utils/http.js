'use strict';

const env = require('../config/env');
const db  = require('../config/db');

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// Erro de negócio com status HTTP explícito e mensagem segura para o cliente. Permite que
// os services (fora das rotas) sinalizem "produto não encontrado" (404) ou "estoque
// insuficiente" (400) sem conhecer o objeto `res` — o error handler central traduz.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.expose = true; // mensagem é segura para exibir ao cliente
  }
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
  // Erro de negócio já com status e mensagem seguros (HttpError) — repassa direto.
  if (err.expose && err.status)
    return res.status(err.status).json({ error: err.message });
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
    if (/uk_marca/i.test(m))     campo = 'Marca';
    if (/notasfiscaleletronica\.PRIMARY|uk_compra_nota/i.test(m)) campo = 'Nota fiscal (número/série/modelo) deste fornecedor';
    if (/uk_nfe_chave_acesso/i.test(m)) campo = 'Chave de acesso da nota fiscal';
    return res.status(409).json({ error: `${campo} já cadastrado` });
  }
  if (err.code === 'ER_NO_REFERENCED_ROW_2')
    return res.status(400).json({ error: 'Referência inválida: registro relacionado não encontrado' });
  if (err.code === 'ER_ROW_IS_REFERENCED_2')
    return res.status(409).json({ error: 'Não é possível remover: registro em uso por outros dados' });
  // Regra de integridade do schema (CHECK) — ex.: número de nota fora da faixa, alíquota > 100.
  if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
    const regra = (/constraint '([^']+)'/i.exec(err.message) || [])[1];
    return res.status(400).json({ error: `Dados inválidos: violação da regra ${regra || 'de integridade'}` });
  }
  if (err.sqlState === '45000')
    return res.status(400).json({ error: err.message });
  // Loga o stack COMPLETO no servidor mesmo em produção — é exatamente a informação
  // necessária para depurar um 500. O cliente continua recebendo só a mensagem genérica.
  console.error(err);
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

// Envia um CSV com cabeçalho mesmo quando não há linhas (antes, tabela vazia gerava um
// arquivo em branco) e com BOM UTF-8 — sem ele o Excel abre acentos como "SÃ£o Paulo".
// `fields` é o 2º retorno do mysql2 (pool.query) e dá os nomes das colunas.
function enviarCsv(res, filename, fields, rows) {
  const header = fields.map((f) => f.name).join(',');
  const corpo = rows.map(csvLinha).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(`\uFEFF${header}\n${corpo}`);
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

module.exports = { asyncHandler, HttpError, dataLocalISO, sendError, buildUpdate, paginatedQuery, csvLinha, enviarCsv };
