const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');
const mysql = require('mysql2/promise');
const { dbReady } = require('../server');
const db = require('../src/config/db');
const { aplicarMigracoes } = require('../src/config/migracoes');

const { DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, DB_PORT } = process.env;
const DB_LEGADO = `${DB_NAME}_legado`;

// Estrutura comparável de um schema: colunas, FKs (sem nome — bancos antigos têm "*_ibfk_N"),
// índices únicos, triggers e views. Ordem das colunas fica de fora: ADD COLUMN sempre anexa no fim.
async function estrutura(conn, schema) {
  const [colunas] = await conn.query(
    `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA, GENERATION_EXPRESSION
     FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, COLUMN_NAME`, [schema]);
  const [fks] = await conn.query(
    `SELECT k.TABLE_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.DELETE_RULE
     FROM information_schema.KEY_COLUMN_USAGE k
     JOIN information_schema.REFERENTIAL_CONSTRAINTS r
       ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
     WHERE k.TABLE_SCHEMA = ? ORDER BY 1, 2, 3`, [schema]);
  const [uniques] = await conn.query(
    `SELECT TABLE_NAME, INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
     FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND NON_UNIQUE = 0
     GROUP BY TABLE_NAME, INDEX_NAME ORDER BY 1, 2`, [schema]);
  const [triggers] = await conn.query(
    'SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY 1', [schema]);
  const [views] = await conn.query(
    'SELECT TABLE_NAME FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? ORDER BY 1', [schema]);
  const [contadores] = await conn.query(`SELECT nome FROM \`${schema}\`.contadores ORDER BY nome`);
  return { colunas, fks, uniques, triggers, views, contadores };
}

let conn;

beforeAll(async () => {
  await dbReady;
  conn = await mysql.createConnection({
    host: DB_HOST, user: DB_USER, password: DB_PASSWORD, port: Number(DB_PORT || 3306), multipleStatements: true,
  });
});

afterAll(async () => {
  await conn.query(`DROP DATABASE IF EXISTS \`${DB_LEGADO}\``);
  await conn.end();
});

test('banco criado pelo BD_completo_Kaneko.sql não precisa de nenhuma migração (sem drift)', () => {
  // Se falhar: o schema mudou só no .sql ou só em migracoes.js. A mensagem lista o que divergiu.
  expect(db.migracoes.acoes).toEqual([]);
  expect(db.migracoes.pendencias).toEqual([]);
});

// Banco legado = o schema da última versão publicada (tests/fixtures/schema_legado_v1.sql,
// o BD_completo_Kaneko.sql do commit anterior à normalização de produtos e ao novo módulo de
// compras), com dados no formato antigo.
test('banco legado (versão publicada anterior) é migrado até ficar idêntico ao .sql, sem perder dados', async () => {
  const args = ['-h', DB_HOST || '127.0.0.1', '-P', String(DB_PORT || 3306), '-u', DB_USER || 'root'];
  if (DB_PASSWORD) args.push(`-p${DB_PASSWORD}`);
  const sql = `DROP DATABASE IF EXISTS \`${DB_LEGADO}\`;\n` +
    fs.readFileSync(path.resolve(__dirname, 'fixtures/schema_legado_v1.sql'), 'utf8').replace(/bd_kaneko_completo/g, DB_LEGADO);
  execSync(`mysql ${args.join(' ')}`, { input: sql, stdio: ['pipe', 'ignore', 'inherit'] });

  // Dados no formato antigo: produto com cadastro + preço + saldo na mesma tabela, saldo vindo
  // do kardex (pelas triggers antigas), um orçamento órfão e um item com valor_total gravado à mão.
  await conn.query(`USE \`${DB_LEGADO}\``);
  await conn.query("INSERT INTO unidades_medida (sigla, descricao) VALUES ('UN', 'Unidade')");
  await conn.query("INSERT INTO marcas (marca) VALUES ('Marca Legada')");
  await conn.query(
    `INSERT INTO produtos (produto, codigo_barras, id_marca, unidade, preco_venda, custo_medio, estoque_minimo)
     VALUES ('Produto Legado', '78912345678', 1, 'UN', 12.5, 4, 2)`
  );
  await conn.query("INSERT INTO movimentacao_estoque (id_produto, tipo_movimento, origem, quantidade, custo_unitario) VALUES (1, 'ENTRADA', 'AJUSTE', 5, 4)");
  await conn.query('INSERT INTO orcamentos (numero, id_cliente) VALUES (7, 999999)');
  await conn.query(
    'INSERT INTO itens_orcamento (id_orcamento, num_item, id_produto, quantidade, preco_unitario, valor_desconto, valor_total) VALUES (LAST_INSERT_ID(), 1, 1, 3, 10, 5, 0)'
  );

  const pool = mysql.createPool({ host: DB_HOST, user: DB_USER, password: DB_PASSWORD, port: Number(DB_PORT || 3306), database: DB_LEGADO });
  try {
    const primeira = await aplicarMigracoes(pool, DB_LEGADO);
    expect(primeira.acoes).toEqual(expect.arrayContaining([
      'produtos normalizado em Produtos + ProdutosEstoque (1 produto(s) preservado(s))',
      'contas_pagar (vazia) recriada ancorada em Compras',
      'nfe restrita a notas de saída (entradas agora em NotasFiscalEletronica)',
      'tabela criada: NotasFiscalEletronica',
      'tabela criada: Compras',
      'tabela criada: ItensCompra',
      'tabela criada: contas_pagar',
      'tabela criada: caixas',
      'coluna adicionada: movimentacao_estoque.id_compra',
      'FK criada: fk_mov_compra',
      'FK ajustada: fk_forma_de_pagamento (CASCADE -> RESTRICT)',
      'coluna removida: veiculos.id_modelo',
      'índice único criado: marcas.uk_marca',
      'trigger criada: trg_mov_estoque_bi',
      'trigger criada: trg_mov_estoque_ai',
      'view criada: vw_produtos',
      'contador criado: nfe_saida = 0',
    ]));
    // Dados de referência que faltavam (o legado não tinha unidades nem CFOPs; 'UN' já existia).
    expect(primeira.acoes).toEqual(expect.arrayContaining([
      'dados de referência inseridos: unidades_medida (+10)',
      'dados de referência inseridos: cfop (+13)',
    ]));
    // Órfão não derruba o boot nem é "corrigido" sozinho: vira pendência e a FK fica para depois.
    expect(primeira.pendencias).toHaveLength(1);
    expect(primeira.pendencias[0]).toMatch(/orcamentos\.id_cliente.*fk_orc_cliente/);

    // Produto preservado e dividido: cadastro em Produtos, operacional em ProdutosEstoque.
    const [[cadastro]] = await pool.query('SELECT * FROM Produtos');
    expect(cadastro).toEqual({ codProd: 1, descProd: 'Produto Legado', ncmShProd: null, undProd: 'UN' });
    const [[p]] = await pool.query('SELECT * FROM vw_produtos WHERE id_produto = 1');
    expect(p).toMatchObject({ produto: 'Produto Legado', codigo_barras: '78912345678', id_marca: 1, unidade: 'UN', status: 'ATIVO' });
    expect([p.preco_venda, p.custo_medio, p.saldo_atual, p.estoque_minimo].map(parseFloat)).toEqual([12.5, 4, 5, 2]);

    // As triggers recriadas passam a manter saldo e custo médio em ProdutosEstoque.
    await pool.query("INSERT INTO movimentacao_estoque (id_produto, tipo_movimento, origem, quantidade, custo_unitario) VALUES (1, 'ENTRADA', 'AJUSTE', 5, 6)");
    const [[e]] = await pool.query('SELECT saldo_atual, custo_medio FROM ProdutosEstoque WHERE codProd = 1');
    expect([parseFloat(e.saldo_atual), parseFloat(e.custo_medio)]).toEqual([10, 5]);

    // Item de orçamento preservado, com o total agora calculado pelo banco: 3 x 10 - 5 = 25.
    const [[item]] = await pool.query('SELECT valor_total FROM itens_orcamento');
    expect(parseFloat(item.valor_total)).toBe(25);

    // Resolvida a inconsistência, a FK pendente é criada na próxima execução.
    await pool.query("INSERT INTO clientes (cliente, cpf_cnpj) VALUES ('Cliente Legado', '52998224725')");
    await pool.query('UPDATE orcamentos SET id_cliente = LAST_INSERT_ID()');
    const segunda = await aplicarMigracoes(pool, DB_LEGADO);
    expect(segunda.acoes).toEqual(['FK criada: fk_orc_cliente']);
    expect(segunda.pendencias).toEqual([]);

    // Idempotente: nada mais a fazer.
    const terceira = await aplicarMigracoes(pool, DB_LEGADO);
    expect(terceira.acoes).toEqual([]);

    // E o resultado é estruturalmente igual a um banco novo criado pelo .sql.
    const [legado, novo] = await Promise.all([estrutura(conn, DB_LEGADO), estrutura(conn, DB_NAME)]);
    expect(legado).toEqual(novo);
  } finally {
    await pool.end();
  }
}, 120000);
