'use strict';

// Model: Compras — o evento comercial de compra.
//
// Toda compra está vinculada a exatamente uma nota fiscal (FK composta NOT NULL para
// NotasFiscalEletronica, com UNIQUE: a mesma nota não alimenta o estoque duas vezes) e tem
// N itens em ItensCompra. Ciclo de vida: RASCUNHO → CONFIRMADA (deu entrada no estoque e
// gerou contas a pagar) ou RASCUNHO → CANCELADA.
//
// Metadados conferidos contra o banco em tests/models.test.js.

const Joi = require('joi');
const NotaFiscalEletronica = require('./notaFiscalEletronica');
const ItemCompra = require('./itemCompra');

const TABELA = 'Compras';
const CHAVE_PRIMARIA = ['idCompra'];
const CHAVE_NOTA = NotaFiscalEletronica.CHAVE_PRIMARIA; // FK composta
const COLUNAS = [
  'idCompra', 'dataCompra', 'statusCompra', 'valorTotal',
  ...CHAVE_NOTA,
  'idPedido', 'idCondPagto', 'idUsuario', 'observacoes',
];
const RELACIONAMENTOS = [
  { colunas: CHAVE_NOTA,      referencia: 'NotasFiscalEletronica', colunasReferencia: CHAVE_NOTA },
  { colunas: ['idPedido'],    referencia: 'pedidos_compra',        colunasReferencia: ['id_pedido'] },
  { colunas: ['idCondPagto'], referencia: 'condicoes_pagamento',   colunasReferencia: ['id_condicao_pagamento'] },
  { colunas: ['idUsuario'],   referencia: 'usuarios',              colunasReferencia: ['id_usuario'] },
];
const STATUS = { RASCUNHO: 'RASCUNHO', CONFIRMADA: 'CONFIRMADA', CANCELADA: 'CANCELADA' };

// Lançamento manual: a nota (com o fornecedor emitente) + os itens. Cada produto aparece uma
// única vez por compra — a PK de ItensCompra é (idCompra, codProd).
const schema = Joi.object({
  nota:        NotaFiscalEletronica.schema.keys({ codForn: Joi.number().integer().required() }).required(),
  idCondPagto: Joi.number().integer().allow(null),
  observacoes: Joi.string().max(2000).allow(null, ''),
  itens:       Joi.array().min(1).items(ItemCompra.schema).unique('codProd').required()
                 .messages({ 'array.unique': 'Cada produto pode aparecer uma única vez na compra' }),
});

async function inserir(conn, c) {
  const [r] = await conn.query(
    `INSERT INTO Compras
       (statusCompra, valorTotal, numNfe, serie, modelo, codForn, idPedido, idCondPagto, idUsuario, observacoes)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [c.statusCompra || STATUS.RASCUNHO, c.valorTotal, c.numNfe, c.serie, String(c.modelo), c.codForn,
     c.idPedido || null, c.idCondPagto || null, c.idUsuario || null, c.observacoes || null]
  );
  return r.insertId;
}

// Datas da nota saem como texto "AAAA-MM-DD": sem isso o mysql2 entrega a coluna DATE como
// Date à meia-noite do fuso do SERVIDOR e o JSON a serializa em UTC — num servidor em UTC
// (Docker) a emissão 06/12 chegava ao navegador como "2026-12-06T00:00:00Z" e aparecia 05/12.
const SELECT_COMPLETA = `
  SELECT c.*, f.fornecedor, n.chaveAcessoNfe,
         DATE_FORMAT(n.dataEmissaoNfe, '%Y-%m-%d') AS dataEmissaoNfe,
         DATE_FORMAT(n.dataEntradaNfe, '%Y-%m-%d') AS dataEntradaNfe,
         n.vlrProdutosNfe, n.vlrDescNfe, n.vlrFreteNfe, n.vlrSeguroNfe, n.vlrOutrasDespNfe,
         n.baseCalcIcmsNfe, n.vlrIcmsNfe, n.vlrIpiNfe, n.vlrTotalNfe
  FROM Compras c
  JOIN NotasFiscalEletronica n
    ON n.numNfe = c.numNfe AND n.serie = c.serie AND n.modelo = c.modelo AND n.codForn = c.codForn
  JOIN fornecedores f ON f.id_fornecedor = c.codForn`;

async function buscar(conn, idCompra) {
  const [[compra]] = await conn.query(`${SELECT_COMPLETA} WHERE c.idCompra = ?`, [idCompra]);
  if (!compra) return null;
  return { ...compra, itens: await ItemCompra.listarPorCompra(conn, idCompra) };
}

async function listar(conn, { search = '', page = 1, limit = 20 } = {}) {
  const params = [];
  let where = '';
  if (search) {
    where = 'WHERE (f.fornecedor LIKE ? OR c.numNfe LIKE ? OR c.statusCompra LIKE ?)';
    const termo = `%${String(search).trim().slice(0, 100)}%`;
    params.push(termo, termo, termo);
  }
  const [[{ total }]] = await conn.query(
    `SELECT COUNT(*) AS total FROM Compras c JOIN fornecedores f ON f.id_fornecedor = c.codForn ${where}`, params
  );
  const [rows] = await conn.query(
    `${SELECT_COMPLETA} ${where} ORDER BY c.idCompra DESC LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit]
  );
  return { rows, total };
}

async function travar(conn, idCompra) {
  const [[compra]] = await conn.query('SELECT * FROM Compras WHERE idCompra = ? FOR UPDATE', [idCompra]);
  return compra || null;
}

async function atualizarStatus(conn, idCompra, statusCompra) {
  await conn.query('UPDATE Compras SET statusCompra = ? WHERE idCompra = ?', [statusCompra, idCompra]);
}

// Os itens saem junto (ON DELETE CASCADE); a nota é removida pelo serviço, por ser 1:1.
async function excluir(conn, idCompra) {
  await conn.query('DELETE FROM Compras WHERE idCompra = ?', [idCompra]);
}

module.exports = {
  TABELA, CHAVE_PRIMARIA, CHAVE_NOTA, COLUNAS, RELACIONAMENTOS, STATUS, schema,
  inserir, buscar, listar, travar, atualizarStatus, excluir,
};
