'use strict';

// Model: ItensCompra — tabela associativa Compras ⇄ Produtos.
//
// Cada linha é um produto da nota da compra, com a quantidade, o valor unitário e os dados
// fiscais do item (CSOSN, CFOP, desconto, ICMS, IPI). É esta tabela que dita a entrada no
// estoque: ao confirmar a compra, cada item vira um movimento de ENTRADA no kardex.
//
// Desconto: é informado POR UNIDADE (vlrDescUnitProdNfe). O desconto total do item
// (vlrDescProdNfe = quantidade x desconto unitário, como vem na NF-e) é sempre calculado aqui,
// nunca aceito do cliente — assim os dois nunca divergem.
//
// Os nomes de coluna seguem a especificação do trabalho (inclusive "csnsnProdNfe", o CSOSN,
// e "cfopprodNfe"). Metadados conferidos contra o banco em tests/models.test.js.

const Joi = require('joi');

const TABELA = 'ItensCompra';
const CHAVE_PRIMARIA = ['idCompra', 'codProd'];
const COLUNAS = [
  'idCompra', 'codProd', 'quantidadeComprada', 'valorUnitario',
  'csnsnProdNfe', 'cfopprodNfe', 'vlrDescProdNfe', 'vlrDescUnitProdNfe', 'baseCalcIcmsProd',
  'vlrIcmsProdNfe', 'vlrIpiProdNfe', 'AliqIcmsProdNfe', 'AliqIpiProdNfe',
];
const RELACIONAMENTOS = [
  { colunas: ['idCompra'],    referencia: 'Compras',  colunasReferencia: ['idCompra'] },
  { colunas: ['codProd'],     referencia: 'Produtos', colunasReferencia: ['codProd'] },
  { colunas: ['cfopprodNfe'], referencia: 'cfop',     colunasReferencia: ['cfop'] },
];

const valor = () => Joi.number().min(0).allow(null);
const aliquota = () => Joi.number().min(0).max(100).allow(null);

const schema = Joi.object({
  codProd:            Joi.number().integer().required(),
  quantidadeComprada: Joi.number().greater(0).required(),
  valorUnitario:      Joi.number().min(0).required(),
  csnsnProdNfe:       Joi.string().pattern(/^\d{3}$/).allow(null, '')
                        .messages({ 'string.pattern.base': 'csnsnProdNfe (CSOSN) deve ter 3 dígitos' }),
  cfopprodNfe:        Joi.string().pattern(/^\d{4}$/).allow(null, '')
                        .messages({ 'string.pattern.base': 'cfopprodNfe (CFOP) deve ter 4 dígitos' }),
  vlrDescUnitProdNfe: Joi.number().min(0).max(Joi.ref('valorUnitario')).allow(null)
                        .messages({ 'number.max': 'O desconto por unidade não pode ser maior que o valor unitário do item' }),
  vlrDescProdNfe:     Joi.any().forbidden()
                        .messages({ 'any.unknown': 'Informe o desconto por unidade (vlrDescUnitProdNfe) — o total do item é calculado pelo sistema' }),
  baseCalcIcmsProd:   valor(),
  vlrIcmsProdNfe:     valor(),
  vlrIpiProdNfe:      valor(),
  AliqIcmsProdNfe:    aliquota(),
  AliqIpiProdNfe:     aliquota(),
});

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const floor2 = (n) => Math.floor((Number(n) + 1e-9) * 100) / 100;
const n = (v) => parseFloat(v || 0);

// Desconto total do item = quantidade x desconto por unidade, em centavos. Limitado ao valor
// bruto do item (arredondado para baixo) para o arredondamento nunca violar o CHECK
// chk_itcompra_desc quando o desconto unitário é igual ao valor unitário.
function descontoTotal(it) {
  const bruto = n(it.quantidadeComprada) * n(it.valorUnitario);
  return Math.min(round2(n(it.quantidadeComprada) * n(it.vlrDescUnitProdNfe)), floor2(bruto));
}

// Valor do item na nota, líquido do desconto (sem IPI, que é "por fora").
const valorLiquido = (it) => n(it.quantidadeComprada) * n(it.valorUnitario) - n(it.vlrDescProdNfe);

// Custo de cada unidade que entra no estoque: valor unitário menos o desconto por unidade.
const custoUnitario = (it) => n(it.valorUnitario) - n(it.vlrDescUnitProdNfe);

// Totais do cabeçalho da nota a partir dos itens.
function totalizar(itens) {
  const soma = (f) => round2(itens.reduce((s, it) => s + f(it), 0));
  return {
    vlrProdutosNfe:  soma((it) => n(it.quantidadeComprada) * n(it.valorUnitario)),
    vlrDescNfe:      soma(descontoTotal),
    baseCalcIcmsNfe: soma((it) => n(it.baseCalcIcmsProd)),
    vlrIcmsNfe:      soma((it) => n(it.vlrIcmsProdNfe)),
    vlrIpiNfe:       soma((it) => n(it.vlrIpiProdNfe)),
  };
}

async function inserirVarios(conn, idCompra, itens) {
  for (const it of itens) {
    await conn.query(
      `INSERT INTO ItensCompra
         (idCompra, codProd, quantidadeComprada, valorUnitario, csnsnProdNfe, cfopprodNfe,
          vlrDescProdNfe, vlrDescUnitProdNfe, baseCalcIcmsProd, vlrIcmsProdNfe, vlrIpiProdNfe, AliqIcmsProdNfe, AliqIpiProdNfe)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [idCompra, it.codProd, it.quantidadeComprada, it.valorUnitario,
       it.csnsnProdNfe || null, it.cfopprodNfe || null,
       descontoTotal(it), n(it.vlrDescUnitProdNfe),
       n(it.baseCalcIcmsProd), n(it.vlrIcmsProdNfe), n(it.vlrIpiProdNfe),
       n(it.AliqIcmsProdNfe), n(it.AliqIpiProdNfe)]
    );
  }
}

async function listarPorCompra(conn, idCompra) {
  const [rows] = await conn.query(
    `SELECT ic.*, p.descProd, p.undProd
     FROM ItensCompra ic JOIN Produtos p ON p.codProd = ic.codProd
     WHERE ic.idCompra = ? ORDER BY ic.codProd`,
    [idCompra]
  );
  return rows;
}

module.exports = {
  TABELA, CHAVE_PRIMARIA, COLUNAS, RELACIONAMENTOS, schema,
  descontoTotal, valorLiquido, custoUnitario, totalizar, inserirVarios, listarPorCompra,
};
