// Os models descrevem a estrutura das tabelas (colunas, PK, FKs). Este teste garante que
// essa descrição é EXATAMENTE a do banco criado por BD_completo_Kaneko.sql.
const mysql = require('mysql2/promise');
const { dbReady } = require('../server');
const { Produto, NotaFiscalEletronica, Compra, ItemCompra } = require('../src/models');

const { DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, DB_PORT } = process.env;
let conn;

beforeAll(async () => {
  await dbReady;
  conn = await mysql.createConnection({ host: DB_HOST, user: DB_USER, password: DB_PASSWORD, port: Number(DB_PORT || 3306) });
});
afterAll(() => conn.end());

async function colunas(tabela) {
  const [rows] = await conn.query(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`, [DB_NAME, tabela]);
  return rows.map((r) => r.c);
}

async function chavePrimaria(tabela) {
  const [rows] = await conn.query(
    `SELECT COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY ORDINAL_POSITION`,
    [DB_NAME, tabela]);
  return rows.map((r) => r.c);
}

async function relacionamentos(tabela) {
  const [rows] = await conn.query(
    `SELECT CONSTRAINT_NAME AS fk, COLUMN_NAME AS c, LOWER(REFERENCED_TABLE_NAME) AS ref, REFERENCED_COLUMN_NAME AS rc
     FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND REFERENCED_TABLE_NAME IS NOT NULL
     ORDER BY CONSTRAINT_NAME, ORDINAL_POSITION`, [DB_NAME, tabela]);
  const porFk = new Map();
  for (const r of rows) {
    const fk = porFk.get(r.fk) || { colunas: [], referencia: r.ref, colunasReferencia: [] };
    fk.colunas.push(r.c); fk.colunasReferencia.push(r.rc);
    porFk.set(r.fk, fk);
  }
  return [...porFk.values()].sort((a, b) => a.colunas.join().localeCompare(b.colunas.join()));
}

const normalizar = (rels) => rels
  .map((r) => ({ ...r, referencia: r.referencia.toLowerCase() }))
  .sort((a, b) => a.colunas.join().localeCompare(b.colunas.join()));

describe.each([
  ['NotasFiscalEletronica', NotaFiscalEletronica],
  ['Compras', Compra],
  ['ItensCompra', ItemCompra],
  ['Produtos', Produto],
])('model %s', (tabela, model) => {
  test('aponta para a tabela certa', () => expect(model.TABELA).toBe(tabela));
  test('colunas idênticas às do banco', async () => expect(model.COLUNAS).toEqual(await colunas(tabela)));
  test('chave primária idêntica', async () => expect(model.CHAVE_PRIMARIA).toEqual(await chavePrimaria(tabela)));
  test('relacionamentos (FKs) idênticos', async () => expect(normalizar(model.RELACIONAMENTOS)).toEqual(await relacionamentos(tabela)));
});

test('ProdutosEstoque: colunas do model idênticas às do banco', async () => {
  expect(Produto.COLUNAS_ESTOQUE).toEqual(await colunas(Produto.TABELA_ESTOQUE));
});

test('Compras referencia a PK composta inteira da nota, e a nota é única por compra (1:1)', async () => {
  const [fk] = (await relacionamentos('Compras')).filter((r) => r.referencia === 'notasfiscaleletronica');
  expect(fk.colunas).toEqual(NotaFiscalEletronica.CHAVE_PRIMARIA);
  const [[{ unico }]] = await conn.query(
    `SELECT COUNT(*) AS unico FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'Compras' AND INDEX_NAME = 'uk_compra_nota' AND NON_UNIQUE = 0`, [DB_NAME]);
  expect(unico).toBe(NotaFiscalEletronica.CHAVE_PRIMARIA.length);
  const [nulas] = await conn.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'Compras' AND COLUMN_NAME IN (?) AND IS_NULLABLE = 'YES'`,
    [DB_NAME, NotaFiscalEletronica.CHAVE_PRIMARIA]);
  expect(nulas).toEqual([]); // toda compra TEM nota
});
