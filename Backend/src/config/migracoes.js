'use strict';

// Evolução de schema de bancos JÁ existentes, executada no boot.
//
// Fonte única da estrutura: BD_completo_Kaneko.sql. Banco novo nasce dele; banco antigo é
// trazido ao mesmo estado aqui, de forma idempotente:
//   1. tabelas/triggers/views ausentes são criadas a partir do PRÓPRIO .sql (não há DDL
//      duplicado neste arquivo — antes, caixas/caixa_movimentos só existiam no db.js e
//      compras_estoque só no .sql, e um dos dois caminhos sempre ficava quebrado);
//   2. evoluções de coluna/FK/índice em tabelas que já existiam ficam declaradas abaixo;
//   0. antes de tudo, reestruturações que mudam a FORMA de tabelas existentes (ex.: produtos
//      dividido em Produtos + ProdutosEstoque) — ver migracoesEstruturais().
//
// Nomes de tabela: no Windows o MySQL roda com lower_case_table_names=1 e guarda `Produtos`
// como `produtos` (o information_schema já compara sem diferenciar maiúsculas); no Linux os
// nomes diferenciam maiúsculas. Por isso o código usa sempre a grafia do .sql e só a lista de
// tabelas existentes (passo 1) é comparada em minúsculas.
//
// Toda alteração aplicada vai para `acoes`; o que não pôde ser aplicado com segurança (ex.:
// FK com registros órfãos, UNIQUE com duplicados) vai para `pendencias` e é só avisado —
// migração de boot nunca apaga nem "corrige" dados por conta própria.
// tests/schema_sync.test.js exige `acoes` vazio num banco recém-criado pelo .sql: se falhar,
// alguém mudou o schema só em um dos dois lugares.

const fs   = require('fs');
const path = require('path');

const SCHEMA_SQL = path.resolve(__dirname, '../../BD_completo_Kaneko.sql');

// Estado alvo das tabelas que existiam antes das mudanças de schema mais recentes.
const COLUNAS_NOVAS = {
  usuarios: {
    // Lockout por conta após tentativas de login erradas — complementa o rate-limit por IP.
    tentativas_login: 'INT NOT NULL DEFAULT 0',
    bloqueado_ate:    'DATETIME DEFAULT NULL',
  },
  // Forma de pagamento da venda à vista — é o que permite lançá-la no caixa aberto.
  vendas:               { id_forma_pagamento: 'INT NULL' },
  caixa_movimentos:     { id_forma_pagamento: 'INT NULL', id_venda: 'INT NULL' },
  caixas:               { valor_contado: 'DECIMAL(15,2) NULL', diferenca: 'DECIMAL(15,2) NULL' },
  movimentacao_estoque: { id_compra: 'INT DEFAULT NULL', motivo: 'VARCHAR(30) DEFAULT NULL', observacao: 'VARCHAR(255) DEFAULT NULL' },
  // Desconto da compra passou a ser informado por unidade (o total do item continua em vlrDescProdNfe).
  ItensCompra:          { vlrDescUnitProdNfe: 'DECIMAL(12,4) NOT NULL DEFAULT 0 AFTER vlrDescProdNfe' },
  // Governança: justificativa e origem na auditoria; motivo do ajuste manual de estoque;
  // custo do item no momento da venda (CMV estável).
  auditoria:            { motivo: 'VARCHAR(255) NULL', ip: 'VARCHAR(45) NULL' },
  itens_venda:          { custo_unitario: 'DECIMAL(12,4) DEFAULT NULL' },
  // Baixa parcial: soma do principal das baixas (baixas_titulo) não estornadas.
  contas_pagar:         { valor_baixado: 'DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER data_pagamento' },
  contas_receber:       { valor_baixado: 'DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER data_recebimento' },
};

// Preenchimento de uma coluna recém-adicionada a partir de dados que já existiam. Roda só no
// boot em que a coluna é criada (nunca sobrescreve valor digitado depois).
const PREENCHER_COLUNA_NOVA = {
  'ItensCompra.vlrDescUnitProdNfe':
    'UPDATE ItensCompra SET vlrDescUnitProdNfe = ROUND(vlrDescProdNfe / quantidadeComprada, 4) WHERE vlrDescProdNfe > 0',
  // Parcelas já quitadas antes da baixa parcial: viram uma baixa integral na data registrada
  // (o fluxo de caixa realizado passa a ler baixas_titulo).
  'contas_pagar.valor_baixado': [
    "UPDATE contas_pagar SET valor_baixado = valor WHERE status = 'PAGA'",
    `INSERT INTO baixas_titulo (tipo, id_ref, numero_parcela, data_baixa, valor_principal, id_forma_pagamento)
     SELECT 'PAGAR', id_compra, numero_parcela, COALESCE(data_pagamento, DATE(data_alteracao)), valor, id_forma_pagamento
     FROM contas_pagar WHERE status = 'PAGA'`,
  ],
  'contas_receber.valor_baixado': [
    "UPDATE contas_receber SET valor_baixado = valor WHERE status = 'RECEBIDA'",
    `INSERT INTO baixas_titulo (tipo, id_ref, numero_parcela, data_baixa, valor_principal, id_forma_pagamento)
     SELECT 'RECEBER', id_venda, numero_parcela, COALESCE(data_recebimento, DATE(data_alteracao)), valor, id_forma_pagamento
     FROM contas_receber WHERE status = 'RECEBIDA'`,
  ],
};

// Só alarga (nunca encurta): [tabela, coluna, tamanho mínimo, definição completa].
const BLOCO_ENDERECO = [
  ['logradouro',  100, 'VARCHAR(100) DEFAULT NULL'],
  ['numero',       10, 'VARCHAR(10) DEFAULT NULL'],
  ['complemento',  50, 'VARCHAR(50) DEFAULT NULL'],
  ['bairro',       50, 'VARCHAR(50) DEFAULT NULL'],
  ['email',       100, 'VARCHAR(100) DEFAULT NULL'],
];
const TAMANHOS = [
  ['clientes', 'cliente', 100, 'VARCHAR(100) NOT NULL'],
  ['clientes', 'site',    100, 'VARCHAR(100) DEFAULT NULL'],
  ['fornecedores', 'site', 100, 'VARCHAR(100) DEFAULT NULL'],
  ...['clientes', 'fornecedores', 'transportadores'].flatMap((t) => BLOCO_ENDERECO.map((c) => [t, ...c])),
  // (produto/unidade/código de barras: tratados na normalização de produtos, passo 0)
];

// TIMESTAMP → DATETIME: padroniza com o resto do schema e evita o limite de 2038.
const DATETIMES = [
  ['notificacoes',     'criado_em',       'DATETIME DEFAULT CURRENT_TIMESTAMP'],
  ['metas',            'criado_em',       'DATETIME DEFAULT CURRENT_TIMESTAMP'],
  ['api_tokens',       'criado_em',       'DATETIME DEFAULT CURRENT_TIMESTAMP'],
  ['api_tokens',       'ultimo_uso',      'DATETIME NULL'],
  ['orcamentos',       'criado_em',       'DATETIME DEFAULT CURRENT_TIMESTAMP'],
  ['pedidos_compra',   'criado_em',       'DATETIME DEFAULT CURRENT_TIMESTAMP'],
  ['caixas',           'data_abertura',   'DATETIME DEFAULT CURRENT_TIMESTAMP'],
  ['caixas',           'data_fechamento', 'DATETIME NULL'],
  ['caixa_movimentos', 'criado_em',       'DATETIME DEFAULT CURRENT_TIMESTAMP'],
];

// Totais de item calculados pelo próprio banco (igual a itens_venda/itens_nfe).
const COLUNAS_GERADAS = [
  ['itens_orcamento',     'valor_total', 'DECIMAL(15,2) AS ((quantidade * preco_unitario) - COALESCE(valor_desconto, 0)) STORED'],
  ['itens_pedido_compra', 'valor_total', 'DECIMAL(15,2) AS (quantidade * preco_unitario) STORED'],
];

// [tabela, coluna, tabela referenciada, coluna referenciada, ON DELETE, nome]
const FKS = [
  // Era CASCADE: excluir uma forma de pagamento apagava em silêncio parcelas de condições.
  ['condicao_pagamento_parcelas', 'id_forma_pagamento', 'formas_pagamento', 'id_forma_pagamento', 'RESTRICT', 'fk_forma_de_pagamento'],
  // Eram SET NULL: excluir uma condição/forma em uso apagava o vínculo das vendas e compras
  // antigas. Agora a exclusão é recusada (409) e a condição fora de uso é inativada.
  ['vendas',               'id_forma_pagamento',    'formas_pagamento',    'id_forma_pagamento',    'RESTRICT', 'fk_venda_forma'],
  ['vendas',               'id_condicao_pagamento', 'condicoes_pagamento', 'id_condicao_pagamento', 'RESTRICT', 'fk_venda_cond'],
  ['Compras',              'idCondPagto',           'condicoes_pagamento', 'id_condicao_pagamento', 'RESTRICT', 'fk_compra_cond'],
  ['movimentacao_estoque', 'id_compra',             'Compras',             'idCompra',              'SET NULL', 'fk_mov_compra'],
  ['orcamentos',           'id_cliente',            'clientes',            'id_cliente',            'RESTRICT', 'fk_orc_cliente'],
  ['orcamentos',           'id_funcionario',        'funcionarios',        'id_funcionario',        'SET NULL', 'fk_orc_func'],
  ['orcamentos',           'id_venda',              'vendas',              'id_venda',              'SET NULL', 'fk_orc_venda'],
  ['itens_orcamento',      'id_orcamento',          'orcamentos',          'id_orcamento',          'CASCADE',  'fk_io_orcamento'],
  ['itens_orcamento',      'id_produto',            'Produtos',            'codProd',               'RESTRICT', 'fk_io_produto'],
  ['pedidos_compra',       'id_fornecedor',         'fornecedores',        'id_fornecedor',         'RESTRICT', 'fk_pc_fornecedor'],
  ['pedidos_compra',       'id_funcionario',        'funcionarios',        'id_funcionario',        'SET NULL', 'fk_pc_func'],
  ['pedidos_compra',       'id_condicao_pagamento', 'condicoes_pagamento', 'id_condicao_pagamento', 'RESTRICT', 'fk_pc_cond'],
  ['itens_pedido_compra',  'id_pedido',             'pedidos_compra',      'id_pedido',             'CASCADE',  'fk_ipc_pedido'],
  ['itens_pedido_compra',  'id_produto',            'Produtos',            'codProd',               'RESTRICT', 'fk_ipc_produto'],
  ['caixas',               'id_usuario_abertura',   'usuarios',            'id_usuario',            'SET NULL', 'fk_caixa_user_abertura'],
  ['caixas',               'id_usuario_fechamento', 'usuarios',            'id_usuario',            'SET NULL', 'fk_caixa_user_fechamento'],
  ['caixa_movimentos',     'id_caixa',              'caixas',              'id_caixa',              'CASCADE',  'fk_cm_caixa'],
  ['caixa_movimentos',     'id_forma_pagamento',    'formas_pagamento',    'id_forma_pagamento',    'SET NULL', 'fk_cm_forma'],
  ['caixa_movimentos',     'id_venda',              'vendas',              'id_venda',              'SET NULL', 'fk_cm_venda'],
  ['caixa_movimentos',     'id_usuario',            'usuarios',            'id_usuario',            'SET NULL', 'fk_cm_user'],
  ['notificacoes',         'id_usuario_destino',    'usuarios',            'id_usuario',            'CASCADE',  'fk_notif_usuario'],
  ['api_tokens',           'id_usuario',            'usuarios',            'id_usuario',            'CASCADE',  'fk_token_usuario'],
];

// [tabela, nome, expressão] — CHECKs de regra de negócio. Só são criados se nenhum registro
// existente os violar (senão viram pendência, para não derrubar o boot nem "corrigir" dados).
const CHECKS = [
  ['condicao_pagamento_parcelas', 'chk_cpp_percentual', 'percentual > 0 AND percentual <= 100'],
  ['condicao_pagamento_parcelas', 'chk_cpp_dias',       'dias_vencimento >= 0'],
  ['contas_pagar',                'chk_cp_valor',       'valor > 0'],
  ['contas_receber',              'chk_cr_valor',       'valor > 0'],
  ['movimentacao_estoque',        'chk_mov_quantidade', 'quantidade > 0'],
];

const UNIQUES = [
  ['marcas', 'uk_marca', 'marca'],
];

// Colunas removidas do schema; só são dropadas se não tiverem nenhum valor preenchido.
const COLUNAS_REMOVIDAS = [
  ['veiculos', 'id_modelo'], // apontava para uma tabela "modelos" que nunca existiu
];

// Contadores de numeração: semeados (ou realinhados para cima) a partir do maior número já
// gravado — senão um banco com dados anteriores ao contador geraria número repetido.
const CONTADORES = [
  ['orcamento',      'SELECT COALESCE(MAX(numero),0) AS m FROM orcamentos'],
  ['pedido_compra',  'SELECT COALESCE(MAX(numero),0) AS m FROM pedidos_compra'],
  ['nfe_saida',      "SELECT COALESCE(MAX(numero),0) AS m FROM nfe WHERE tipo_operacao = 'SAIDA'"],
];

// Contadores que deixaram de existir (Compras usa idCompra como número).
const CONTADORES_OBSOLETOS = ['compra_estoque'];

// Colunas operacionais que saem de produtos e passam a morar em ProdutosEstoque.
const COLUNAS_ESTOQUE = [
  'codigo_barras', 'id_marca', 'id_grupo', 'peso_bruto', 'peso_liquido', 'preco_venda',
  'custo_medio', 'saldo_atual', 'estoque_minimo', 'status', 'data_inclusao', 'data_alteracao',
];

// Tabelas cujos INSERTs do .sql são garantidos também em bancos já existentes (INSERT IGNORE):
// sem unidades de medida nenhum produto pode ser cadastrado (FK de Produtos.undProd).
const TABELAS_REFERENCIA = ['unidades_medida', 'cfop'];

// ─── leitura do .sql ──────────────────────────────────────────────────────────

function lerSchema() {
  const sql = fs.readFileSync(SCHEMA_SQL, 'utf8').replace(/\r\n/g, '\n');
  const tabelas = [...sql.matchAll(/^CREATE TABLE (\w+) \([\s\S]*?^\) ENGINE=[^;]*;/gm)]
    .map((m) => ({ nome: m[1], ddl: m[0].replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ').replace(/;$/, '') }));
  const triggers = [...sql.matchAll(/^CREATE TRIGGER `(\w+)`[\s\S]*?^END\/\//gm)]
    .map((m) => ({ nome: m[1], ddl: m[0].replace(/\/\/$/, '') }));
  const views = [...sql.matchAll(/^CREATE OR REPLACE VIEW `(\w+)`[\s\S]*?;/gm)]
    .map((m) => ({ nome: m[1], ddl: m[0].replace(/;$/, '') }));
  // Dados de referência sem os quais o sistema não funciona (FKs de Produtos e ItensCompra).
  const referencias = [...sql.matchAll(new RegExp(`^INSERT INTO (${TABELAS_REFERENCIA.join('|')}) [\\s\\S]*?\\);$`, 'gm'))]
    .map((m) => ({ tabela: m[1], sql: m[0].replace(/^INSERT INTO /, 'INSERT IGNORE INTO ').replace(/;$/, '') }));
  return { tabelas, triggers, views, referencias };
}

// ─── migrador ─────────────────────────────────────────────────────────────────

async function aplicarMigracoes(pool, dbName) {
  const acoes = [];
  const pendencias = [];
  const conn = await pool.getConnection();

  const q = (sql, params) => conn.query(sql, params).then(([r]) => r);
  const avisar = (msg) => { pendencias.push(msg); console.warn(`[migracoes] PENDENTE: ${msg}`); };

  async function coluna(tabela, nome) {
    const [c] = await q(
      `SELECT DATA_TYPE, COLUMN_TYPE, CHARACTER_MAXIMUM_LENGTH AS len, EXTRA
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [dbName, tabela, nome]
    );
    return c || null;
  }

  async function tabelaExiste(tabela) {
    const [r] = await q(
      'SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [dbName, tabela]
    );
    return Boolean(r);
  }

  async function contar(sql) {
    const [{ n }] = await q(sql);
    return Number(n);
  }

  // Nomes das FKs de uma coluna (opcionalmente só as que apontam para `ref`).
  async function fksDaColuna(tabela, col, ref) {
    const rows = await q(
      `SELECT CONSTRAINT_NAME AS nome FROM information_schema.KEY_COLUMN_USAGE
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?
         AND REFERENCED_TABLE_NAME IS NOT NULL ${ref ? 'AND REFERENCED_TABLE_NAME = ?' : ''}`,
      ref ? [dbName, tabela, col, ref] : [dbName, tabela, col]
    );
    return rows.map((r) => r.nome);
  }

  // Ignora o erro "já existe" de uma corrida check-then-act com outro processo/container
  // subindo ao mesmo tempo (o objetivo — o objeto existir — foi atingido).
  async function alterar(sql, codigosBenignos, acao) {
    try {
      await q(sql);
      acoes.push(acao);
    } catch (err) {
      if (!codigosBenignos.includes(err.code)) throw err;
    }
  }

  // DDL de uma tabela do .sql, pelo nome.
  const ddlDe = (schema, nome) => schema.tabelas.find((t) => t.nome.toLowerCase() === nome.toLowerCase()).ddl;

  // 0. Reestruturações de forma. Cada uma detecta o formato antigo pela presença de uma
  //    coluna que só existia nele, então num banco já atualizado (ou novo) não fazem nada.
  async function migracoesEstruturais(schema) {
    // 0a. produtos (cadastro + preço + saldo numa tabela só) → Produtos (só cadastro) +
    //     ProdutosEstoque (1:1, dados operacionais). Preserva todos os dados e as FKs das
    //     tabelas filhas (RENAME COLUMN atualiza as referências automaticamente).
    if (await coluna('produtos', 'id_produto')) {
      // Triggers e view leem colunas que vão mudar de tabela; são recriadas do .sql no passo 6.
      await q('DROP TRIGGER IF EXISTS `trg_mov_estoque_bi`');
      await q('DROP TRIGGER IF EXISTS `trg_mov_estoque_ai`');
      await q('DROP VIEW IF EXISTS `vw_estoque_repor`');
      // Renomear e alterar o tipo de uma coluna com FK no mesmo ALTER não é suportado pelo
      // MySQL (o rename exige ALGORITHM=INPLACE): primeiro só os renames, depois os tamanhos.
      await q(`ALTER TABLE produtos
                 RENAME COLUMN id_produto TO codProd, RENAME COLUMN produto TO descProd,
                 RENAME COLUMN ncm TO ncmShProd, RENAME COLUMN unidade TO undProd`);
      await q('ALTER TABLE produtos MODIFY COLUMN descProd VARCHAR(100) NOT NULL');
      await q('ALTER TABLE produtos MODIFY COLUMN undProd VARCHAR(6) DEFAULT NULL');
      const [{ lctn }] = await q('SELECT @@lower_case_table_names AS lctn');
      if (Number(lctn) === 0) await q('RENAME TABLE produtos TO Produtos'); // Linux: nome é case-sensitive

      await q(ddlDe(schema, 'ProdutosEstoque'));
      const copiados = await q(
        `INSERT INTO ProdutosEstoque (codProd, ${COLUNAS_ESTOQUE.map((c) => `\`${c}\``).join(', ')})
         SELECT codProd, ${COLUNAS_ESTOQUE.map((c) => `\`${c}\``).join(', ')} FROM Produtos`
      );
      for (const col of ['id_marca', 'id_grupo']) {
        for (const fk of await fksDaColuna('Produtos', col)) await q(`ALTER TABLE Produtos DROP FOREIGN KEY \`${fk}\``);
      }
      await q(`ALTER TABLE Produtos ${COLUNAS_ESTOQUE.map((c) => `DROP COLUMN \`${c}\``).join(', ')}`);
      const [{ n: idxNcm }] = await q(
        `SELECT COUNT(*) AS n FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'Produtos' AND INDEX_NAME = 'idx_ncm'`, [dbName]
      );
      if (idxNcm) await q('ALTER TABLE Produtos RENAME INDEX idx_ncm TO idx_prod_ncm');
      acoes.push(`produtos normalizado em Produtos + ProdutosEstoque (${copiados.affectedRows} produto(s) preservado(s))`);
    }

    // 0b. Versão intermediária do módulo de compras (compras_estoque/itens_compra_estoque),
    //     substituída por NotasFiscalEletronica/Compras/ItensCompra. Só é removida vazia.
    for (const tabela of ['itens_compra_estoque', 'compras_estoque']) {
      if (!(await tabelaExiste(tabela))) continue;
      const n = await contar(`SELECT COUNT(*) AS n FROM \`${tabela}\``);
      if (n > 0) { avisar(`${tabela} (substituída por Compras/ItensCompra) tem ${n} registro(s) — migre-os manualmente e remova a tabela`); continue; }
      if (tabela === 'compras_estoque') {
        for (const fk of await fksDaColuna('movimentacao_estoque', 'id_compra', 'compras_estoque')) {
          await q(`ALTER TABLE movimentacao_estoque DROP FOREIGN KEY \`${fk}\``);
        }
      }
      await q(`DROP TABLE \`${tabela}\``);
      acoes.push(`tabela removida (vazia, substituída): ${tabela}`);
    }

    // 0c. contas_pagar ancorada na NF-e de entrada (id_nfe) → ancorada na compra (id_compra).
    if (await coluna('contas_pagar', 'id_nfe')) {
      const n = await contar('SELECT COUNT(*) AS n FROM contas_pagar');
      if (n > 0) {
        avisar(`contas_pagar tem ${n} parcela(s) ligadas a NF-e de entrada antiga — associe-as a Compras manualmente`);
      } else {
        await q('DROP VIEW IF EXISTS `vw_pagar_abertas`');
        await q('DROP TABLE contas_pagar'); // recriada pelo passo 1 com a estrutura nova
        acoes.push('contas_pagar (vazia) recriada ancorada em Compras');
      }
    }

    // 0d. nfe passa a guardar só notas de SAÍDA; as de entrada vivem em NotasFiscalEletronica.
    if (await coluna('nfe', 'id_fornecedor')) {
      const n = await contar("SELECT COUNT(*) AS n FROM nfe WHERE tipo_operacao = 'ENTRADA' OR id_fornecedor IS NOT NULL");
      if (n > 0) {
        avisar(`nfe tem ${n} nota(s) de ENTRADA — cadastre-as em NotasFiscalEletronica/Compras e remova-as de nfe`);
      } else {
        const [chk] = await q(
          `SELECT CONSTRAINT_NAME AS nome FROM information_schema.TABLE_CONSTRAINTS
           WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'nfe' AND CONSTRAINT_NAME = 'chk_nfe_parte'`, [dbName]
        );
        if (chk) await q('ALTER TABLE nfe DROP CHECK chk_nfe_parte');
        for (const fk of await fksDaColuna('nfe', 'id_fornecedor')) await q(`ALTER TABLE nfe DROP FOREIGN KEY \`${fk}\``);
        await q(`ALTER TABLE nfe DROP COLUMN id_fornecedor,
                   MODIFY COLUMN tipo_operacao ENUM('ENTRADA','SAIDA') NOT NULL DEFAULT 'SAIDA',
                   ADD CONSTRAINT chk_nfe_saida CHECK (tipo_operacao = 'SAIDA' AND id_cliente IS NOT NULL)`);
        acoes.push('nfe restrita a notas de saída (entradas agora em NotasFiscalEletronica)');
      }
    }
  }

  try {
    const schema = lerSchema();

    await migracoesEstruturais(schema);

    // 1. Objetos inteiros ausentes, criados a partir do .sql.
    const existentes = new Set((await q(
      'SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?', [dbName]
    )).map((r) => r.t.toLowerCase()));
    const faltando = schema.tabelas.filter((t) => !existentes.has(t.nome.toLowerCase()));
    if (faltando.length) {
      await q('SET FOREIGN_KEY_CHECKS = 0'); // FKs entre tabelas novas, em qualquer ordem
      try {
        for (const t of faltando) {
          await q(t.ddl);
          acoes.push(`tabela criada: ${t.nome}`);
        }
      } finally {
        await q('SET FOREIGN_KEY_CHECKS = 1');
      }
    }

    // 2. Colunas novas em tabelas antigas.
    for (const [tabela, colunas] of Object.entries(COLUNAS_NOVAS)) {
      for (const [nome, def] of Object.entries(colunas)) {
        if (await coluna(tabela, nome)) continue;
        await alterar(`ALTER TABLE \`${tabela}\` ADD COLUMN \`${nome}\` ${def}`, ['ER_DUP_FIELDNAME'],
          `coluna adicionada: ${tabela}.${nome}`);
        const preencher = [].concat(PREENCHER_COLUNA_NOVA[`${tabela}.${nome}`] || []);
        for (const sql of preencher) {
          const r = await q(sql);
          if (r.affectedRows) acoes.push(`coluna preenchida: ${tabela}.${nome} (${r.affectedRows} linha(s))`);
        }
      }
    }

    // 3. Ajustes de tipo/tamanho.
    for (const [tabela, nome, tamanho, def] of TAMANHOS) {
      const c = await coluna(tabela, nome);
      if (!c || Number(c.len) >= tamanho) continue;
      await q(`ALTER TABLE \`${tabela}\` MODIFY COLUMN \`${nome}\` ${def}`);
      acoes.push(`coluna alargada: ${tabela}.${nome} ${c.COLUMN_TYPE} -> ${def}`);
    }
    for (const [tabela, nome, def] of DATETIMES) {
      const c = await coluna(tabela, nome);
      if (!c || c.DATA_TYPE === 'datetime') continue;
      await q(`ALTER TABLE \`${tabela}\` MODIFY COLUMN \`${nome}\` ${def}`);
      acoes.push(`coluna convertida: ${tabela}.${nome} ${c.DATA_TYPE} -> datetime`);
    }
    for (const [tabela, nome, def] of COLUNAS_GERADAS) {
      const c = await coluna(tabela, nome);
      if (!c || /GENERATED/i.test(c.EXTRA)) continue;
      await q(`ALTER TABLE \`${tabela}\` MODIFY COLUMN \`${nome}\` ${def}`);
      acoes.push(`coluna passou a ser calculada: ${tabela}.${nome}`);
    }
    for (const [tabela, nome] of COLUNAS_REMOVIDAS) {
      if (!(await coluna(tabela, nome))) continue;
      const [{ n }] = await q(`SELECT COUNT(*) AS n FROM \`${tabela}\` WHERE \`${nome}\` IS NOT NULL`);
      if (n > 0) { avisar(`${tabela}.${nome} saiu do schema mas tem ${n} valor(es) preenchido(s) — não removida`); continue; }
      await q(`ALTER TABLE \`${tabela}\` DROP COLUMN \`${nome}\``);
      acoes.push(`coluna removida: ${tabela}.${nome}`);
    }

    // 4. Índices únicos.
    for (const [tabela, indice, col] of UNIQUES) {
      const [{ n: existe }] = await q(
        'SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?',
        [dbName, tabela, indice]
      );
      if (existe) continue;
      const dup = await q(`SELECT \`${col}\` AS v FROM \`${tabela}\` GROUP BY \`${col}\` HAVING COUNT(*) > 1 LIMIT 5`);
      if (dup.length) { avisar(`${tabela}.${col} tem valores duplicados (${dup.map((d) => d.v).join(', ')}) — UNIQUE ${indice} não criado`); continue; }
      await alterar(`ALTER TABLE \`${tabela}\` ADD UNIQUE KEY \`${indice}\` (\`${col}\`)`, ['ER_DUP_KEYNAME'],
        `índice único criado: ${tabela}.${indice}`);
    }

    // 4b. CHECKs de regra de negócio.
    for (const [tabela, nome, expr] of CHECKS) {
      const [{ n: existe }] = await q(
        `SELECT COUNT(*) AS n FROM information_schema.TABLE_CONSTRAINTS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? AND CONSTRAINT_TYPE = 'CHECK'`,
        [dbName, tabela, nome]
      );
      if (existe) continue;
      const [{ n: violam }] = await q(`SELECT COUNT(*) AS n FROM \`${tabela}\` WHERE NOT (${expr})`);
      if (violam > 0) { avisar(`${tabela} tem ${violam} registro(s) que violam ${nome} (${expr}) — CHECK não criado`); continue; }
      await alterar(`ALTER TABLE \`${tabela}\` ADD CONSTRAINT \`${nome}\` CHECK (${expr})`, ['ER_CHECK_CONSTRAINT_DUP_NAME'],
        `CHECK criado: ${tabela}.${nome}`);
    }

    // 5. Chaves estrangeiras (localizadas por coluna+tabela referenciada, não por nome, porque
    //    as tabelas antigas criadas pelo db.js tinham FKs com nome automático "*_ibfk_N").
    for (const [tabela, col, ref, refCol, onDelete, nome] of FKS) {
      const [atual] = await q(
        `SELECT k.CONSTRAINT_NAME AS nome, r.DELETE_RULE AS regra
         FROM information_schema.KEY_COLUMN_USAGE k
         JOIN information_schema.REFERENTIAL_CONSTRAINTS r
           ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
         WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME = ? AND k.COLUMN_NAME = ?
           AND k.REFERENCED_TABLE_NAME = ?`,
        [dbName, tabela, col, ref]
      );
      const normaliza = (r) => (r === 'NO ACTION' ? 'RESTRICT' : r);
      if (atual && normaliza(atual.regra) === onDelete) continue;

      const [{ n: orfaos }] = await q(
        `SELECT COUNT(*) AS n FROM \`${tabela}\` x LEFT JOIN \`${ref}\` y ON y.\`${refCol}\` = x.\`${col}\`
         WHERE x.\`${col}\` IS NOT NULL AND y.\`${refCol}\` IS NULL`
      );
      if (orfaos > 0) {
        avisar(`${tabela}.${col} tem ${orfaos} registro(s) apontando para ${ref} inexistente — FK ${nome} não criada`);
        continue;
      }
      if (atual) await q(`ALTER TABLE \`${tabela}\` DROP FOREIGN KEY \`${atual.nome}\``);
      await alterar(
        `ALTER TABLE \`${tabela}\` ADD CONSTRAINT \`${nome}\` FOREIGN KEY (\`${col}\`) REFERENCES \`${ref}\` (\`${refCol}\`) ON DELETE ${onDelete}`,
        ['ER_FK_DUP_NAME'],
        atual ? `FK ajustada: ${nome} (${atual.regra} -> ${onDelete})` : `FK criada: ${nome}`
      );
    }

    // 6. Triggers e views ausentes (o estoque depende das triggers para manter saldo/custo).
    const triggersExistentes = new Set((await q(
      'SELECT TRIGGER_NAME AS t FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?', [dbName]
    )).map((r) => r.t));
    for (const t of schema.triggers) {
      if (triggersExistentes.has(t.nome)) continue;
      try {
        await q(t.ddl);
        acoes.push(`trigger criada: ${t.nome}`);
      } catch (err) {
        avisar(`trigger ${t.nome} ausente e não pôde ser criada (${err.code}) — rode o trecho de triggers do BD_completo_Kaneko.sql`);
      }
    }
    const viewsExistentes = new Set((await q(
      'SELECT TABLE_NAME AS v FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?', [dbName]
    )).map((r) => r.v));
    for (const v of schema.views) {
      if (viewsExistentes.has(v.nome)) continue;
      await q(v.ddl);
      acoes.push(`view criada: ${v.nome}`);
    }

    // 7. Contadores.
    for (const [nome, sqlMax] of CONTADORES) {
      const [{ m }] = await q(sqlMax);
      const [row] = await q('SELECT valor FROM contadores WHERE nome = ?', [nome]);
      if (!row) {
        await q('INSERT IGNORE INTO contadores (nome, valor) VALUES (?, ?)', [nome, m]);
        acoes.push(`contador criado: ${nome} = ${m}`);
      } else if (Number(row.valor) < Number(m)) {
        await q('UPDATE contadores SET valor = GREATEST(valor, ?) WHERE nome = ?', [m, nome]);
        acoes.push(`contador realinhado: ${nome} ${row.valor} -> ${m}`);
      }
    }
    for (const nome of CONTADORES_OBSOLETOS) {
      const r = await q('DELETE FROM contadores WHERE nome = ?', [nome]);
      if (r.affectedRows) acoes.push(`contador removido: ${nome}`);
    }

    // 8. Dados de referência obrigatórios (só insere o que falta; nunca altera o existente).
    for (const ref of schema.referencias) {
      const r = await q(ref.sql);
      if (r.affectedRows) acoes.push(`dados de referência inseridos: ${ref.tabela} (+${r.affectedRows})`);
    }
  } finally {
    conn.release();
  }

  for (const a of acoes) console.log(`[migracoes] ${a}`);
  return { acoes, pendencias };
}

module.exports = { aplicarMigracoes, lerSchema };
