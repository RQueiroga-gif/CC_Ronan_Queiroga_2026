'use strict';

// Model: Produtos (cadastro normalizado) + ProdutosEstoque (complemento operacional, 1:1).
//
// Produtos guarda SOMENTE o cadastro: codProd, descProd, ncmShProd, undProd. Preço, custo
// médio, saldo, estoque mínimo e situação mudam com compras e vendas e ficam em
// ProdutosEstoque. Saldo e custo médio só são alterados pelas triggers do kardex
// (movimentacao_estoque), nunca por este model.
//
// A API e o frontend continuam usando os nomes de campo de antes (id_produto, produto, ncm,
// unidade, preco_venda...): leituras passam pela view vw_produtos e este model traduz os
// campos nas gravações. Metadados conferidos contra o banco em tests/models.test.js.

const TABELA = 'Produtos';
const CHAVE_PRIMARIA = ['codProd'];
const COLUNAS = ['codProd', 'descProd', 'ncmShProd', 'undProd'];
const RELACIONAMENTOS = [
  { colunas: ['ncmShProd'], referencia: 'ncm',             colunasReferencia: ['ncm'] },
  { colunas: ['undProd'],   referencia: 'unidades_medida', colunasReferencia: ['sigla'] },
];

const TABELA_ESTOQUE = 'ProdutosEstoque';
const COLUNAS_ESTOQUE = [
  'codProd', 'codigo_barras', 'id_marca', 'id_grupo', 'peso_bruto', 'peso_liquido',
  'preco_venda', 'custo_medio', 'saldo_atual', 'estoque_minimo', 'status',
  'data_inclusao', 'data_alteracao',
];

const VIEW = 'vw_produtos';

// Campo da API → coluna de Produtos. Os campos editáveis restantes são colunas de ProdutosEstoque.
const CAMPOS_CADASTRO = { produto: 'descProd', ncm: 'ncmShProd', unidade: 'undProd' };
const CAMPOS_ESTOQUE = [
  'codigo_barras', 'id_marca', 'id_grupo', 'peso_bruto', 'peso_liquido',
  'preco_venda', 'custo_medio', 'estoque_minimo', 'status',
];

function separar(dados) {
  const cadastro = {}, estoque = {};
  for (const [campo, valor] of Object.entries(dados)) {
    if (valor === undefined) continue;
    if (CAMPOS_CADASTRO[campo]) cadastro[CAMPOS_CADASTRO[campo]] = valor;
    else if (CAMPOS_ESTOQUE.includes(campo)) estoque[campo] = valor;
  }
  return { cadastro, estoque };
}

// Deve rodar dentro de uma transação (duas tabelas). O produto SEMPRE nasce com saldo 0:
// estoque só entra pelo kardex (compra, inventário de gestor, devolução). Antes a importação
// CSV gravava saldo_atual direto aqui — estoque sem nota e sem movimento registrado.
async function criar(conn, d) {
  const [r] = await conn.query(
    'INSERT INTO Produtos (descProd, ncmShProd, undProd) VALUES (?,?,?)',
    [d.produto, d.ncm || null, d.unidade || null]
  );
  const codProd = r.insertId;
  await conn.query(
    `INSERT INTO ProdutosEstoque
       (codProd, codigo_barras, id_marca, id_grupo, peso_bruto, peso_liquido,
        preco_venda, custo_medio, saldo_atual, estoque_minimo, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [codProd, d.codigo_barras || null, d.id_marca || null, d.id_grupo || null,
     d.peso_bruto || null, d.peso_liquido || null, d.preco_venda || 0, d.custo_medio || 0,
     0, d.estoque_minimo || 0, d.status || 'ATIVO']
  );
  return codProd;
}

// Atualiza só os campos informados, cada um na sua tabela. Retorna false se não existe.
async function atualizar(conn, codProd, dados) {
  const { cadastro, estoque } = separar(dados);
  const [[existe]] = await conn.query('SELECT codProd FROM Produtos WHERE codProd = ?', [codProd]);
  if (!existe) return false;
  for (const [tabela, campos] of [['Produtos', cadastro], ['ProdutosEstoque', estoque]]) {
    const nomes = Object.keys(campos);
    if (!nomes.length) continue;
    await conn.query(
      `UPDATE ${tabela} SET ${nomes.map((c) => `\`${c}\` = ?`).join(', ')} WHERE codProd = ?`,
      [...Object.values(campos), codProd]
    );
  }
  return true;
}

async function buscar(conn, codProd) {
  const [[p]] = await conn.query('SELECT * FROM vw_produtos WHERE id_produto = ?', [codProd]);
  return p || null;
}

// Trava a linha de estoque do produto até o fim da transação (venda, ajuste, orçamento).
async function travarEstoque(conn, codProd) {
  const [[p]] = await conn.query(
    `SELECT p.descProd AS produto, e.saldo_atual, e.estoque_minimo, e.preco_venda, e.custo_medio, e.status
     FROM ProdutosEstoque e JOIN Produtos p ON p.codProd = e.codProd
     WHERE e.codProd = ? FOR UPDATE`,
    [codProd]
  );
  return p || null;
}

async function definirStatus(conn, codProd, status) {
  await conn.query('UPDATE ProdutosEstoque SET status = ? WHERE codProd = ?', [status, codProd]);
}

// ProdutosEstoque sai junto (ON DELETE CASCADE). Produto com histórico (venda, compra,
// kardex...) é protegido pelas FKs → ER_ROW_IS_REFERENCED_2 (409).
async function excluir(conn, codProd) {
  await conn.query('DELETE FROM Produtos WHERE codProd = ?', [codProd]);
}

module.exports = {
  TABELA, CHAVE_PRIMARIA, COLUNAS, RELACIONAMENTOS, TABELA_ESTOQUE, COLUNAS_ESTOQUE, VIEW,
  CAMPOS_CADASTRO, CAMPOS_ESTOQUE,
  criar, atualizar, buscar, travarEstoque, definirStatus, excluir,
};
