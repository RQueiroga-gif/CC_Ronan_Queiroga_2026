'use strict';

// Model: NotasFiscalEletronica — cabeçalho da nota fiscal de ENTRADA emitida pelo fornecedor.
//
// Identificada pela chave natural do documento (número + série + modelo + emitente): dois
// fornecedores podem emitir a mesma "nota 1, série 1", por isso codForn compõe a PK.
// Os totais de produtos/descontos/impostos do cabeçalho são a soma dos itens da compra
// (ItensCompra) e são calculados pelo serviço de compras; vlrTotalNfe é calculado pelo banco.
//
// Os metadados abaixo (TABELA, CHAVE_PRIMARIA, COLUNAS, RELACIONAMENTOS) espelham o DDL de
// BD_completo_Kaneko.sql — tests/models.test.js falha se divergirem.

const Joi = require('joi');

const TABELA = 'NotasFiscalEletronica';
const CHAVE_PRIMARIA = ['numNfe', 'serie', 'modelo', 'codForn'];
const COLUNAS = [
  'numNfe', 'serie', 'modelo', 'codForn',
  'chaveAcessoNfe', 'naturezaOperacaoNfe', 'dataEmissaoNfe', 'dataEntradaNfe',
  'vlrProdutosNfe', 'vlrDescNfe', 'vlrFreteNfe', 'vlrSeguroNfe', 'vlrOutrasDespNfe',
  'baseCalcIcmsNfe', 'vlrIcmsNfe', 'vlrIpiNfe', 'vlrTotalNfe',
  'codTransp', 'modalidadeFreteNfe', 'infoComplNfe', 'dataInclusao',
];
const COLUNAS_CALCULADAS = ['vlrTotalNfe']; // coluna gerada (STORED): nunca é gravada pela aplicação
const RELACIONAMENTOS = [
  { colunas: ['codForn'],   referencia: 'fornecedores',    colunasReferencia: ['id_fornecedor'] },
  { colunas: ['codTransp'], referencia: 'transportadores', colunasReferencia: ['id_transportador'] },
];

const MODELOS = ['55', '65']; // 55 = NF-e, 65 = NFC-e

// Datas da nota (colunas DATE): só "AAAA-MM-DD", e precisa ser um dia que existe.
// Antes era Joi.isoDate(), que aceitava "2026-10-20T23:00:00-03:00" — o MySQL truncava o
// horário em UTC e a nota ficava gravada com o dia seguinte; e "2026-02-30" virava março.
const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
const diaExiste = (v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
// "Hoje" + 1 dia de folga: o navegador do usuário pode estar num fuso à frente do servidor.
const amanhaLocal = () => {
  const d = new Date(Date.now() + 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dataNota = () => Joi.string().pattern(RE_DATA).custom((v, h) => (diaExiste(v) ? v : h.error('any.invalid')))
  .messages({ 'string.pattern.base': '{#label} deve estar no formato AAAA-MM-DD', 'any.invalid': '{#label} não é uma data válida' });

const dataEmissao = () => dataNota()
  .custom((v, h) => (v <= amanhaLocal() ? v : h.error('date.futura')))
  .messages({ 'date.futura': 'A data de emissão da nota não pode estar no futuro' })
  .label('Data de emissão');

// A mercadoria não pode ter entrado antes de a nota ser emitida.
const dataEntrada = () => dataNota()
  .custom((v, h) => {
    const emissao = h.state.ancestors[0]?.dataEmissaoNfe;
    return !emissao || v >= emissao ? v : h.error('date.antesEmissao');
  })
  .messages({ 'date.antesEmissao': 'A data de entrada não pode ser anterior à data de emissão' })
  .label('Data de entrada');

// Dados do cabeçalho informados por quem lança a compra. codForn é obrigatório na compra
// manual; no recebimento de pedido de compra ele vem do próprio pedido.
const schema = Joi.object({
  numNfe:              Joi.number().integer().min(1).max(999999999).required(),
  serie:               Joi.number().integer().min(0).max(999).required(),
  modelo:              Joi.string().valid(...MODELOS),
  codForn:             Joi.number().integer(),
  chaveAcessoNfe:      Joi.string().pattern(/^\d{44}$/).allow(null, '')
                         .messages({ 'string.pattern.base': 'chaveAcessoNfe deve ter 44 dígitos' }),
  naturezaOperacaoNfe: Joi.string().max(60).allow(null, ''),
  dataEmissaoNfe:      dataEmissao().required(),
  dataEntradaNfe:      dataEntrada().allow(null, ''),
  vlrFreteNfe:         Joi.number().min(0).allow(null),
  vlrSeguroNfe:        Joi.number().min(0).allow(null),
  vlrOutrasDespNfe:    Joi.number().min(0).allow(null),
  codTransp:           Joi.number().integer().allow(null),
  modalidadeFreteNfe:  Joi.number().integer().min(0).max(9).allow(null),
  infoComplNfe:        Joi.string().max(2000).allow(null, ''),
});

const chaveDe = (o) => ({ numNfe: o.numNfe, serie: o.serie, modelo: String(o.modelo), codForn: o.codForn });
const WHERE_CHAVE = 'numNfe = ? AND serie = ? AND modelo = ? AND codForn = ?';
const valoresChave = (c) => [c.numNfe, c.serie, String(c.modelo), c.codForn];

// `nota` = cabeçalho validado + totais dos itens ({ vlrProdutosNfe, vlrDescNfe, baseCalcIcmsNfe,
// vlrIcmsNfe, vlrIpiNfe }). Nota já cadastrada (mesma PK ou chave de acesso) → ER_DUP_ENTRY.
async function inserir(conn, nota) {
  const chave = chaveDe({ ...nota, modelo: nota.modelo || '55' });
  await conn.query(
    `INSERT INTO NotasFiscalEletronica
       (numNfe, serie, modelo, codForn, chaveAcessoNfe, naturezaOperacaoNfe, dataEmissaoNfe, dataEntradaNfe,
        vlrProdutosNfe, vlrDescNfe, vlrFreteNfe, vlrSeguroNfe, vlrOutrasDespNfe,
        baseCalcIcmsNfe, vlrIcmsNfe, vlrIpiNfe, codTransp, modalidadeFreteNfe, infoComplNfe)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [...valoresChave(chave), nota.chaveAcessoNfe || null, nota.naturezaOperacaoNfe || 'COMPRA',
     nota.dataEmissaoNfe, nota.dataEntradaNfe || null,
     nota.vlrProdutosNfe || 0, nota.vlrDescNfe || 0, nota.vlrFreteNfe || 0, nota.vlrSeguroNfe || 0,
     nota.vlrOutrasDespNfe || 0, nota.baseCalcIcmsNfe || 0, nota.vlrIcmsNfe || 0, nota.vlrIpiNfe || 0,
     nota.codTransp || null, nota.modalidadeFreteNfe ?? 9, nota.infoComplNfe || null]
  );
  return chave;
}

async function buscar(conn, chave) {
  const [[nota]] = await conn.query(`SELECT * FROM NotasFiscalEletronica WHERE ${WHERE_CHAVE}`, valoresChave(chave));
  return nota || null;
}

async function excluir(conn, chave) {
  await conn.query(`DELETE FROM NotasFiscalEletronica WHERE ${WHERE_CHAVE}`, valoresChave(chave));
}

module.exports = {
  TABELA, CHAVE_PRIMARIA, COLUNAS, COLUNAS_CALCULADAS, RELACIONAMENTOS, MODELOS, schema,
  chaveDe, inserir, buscar, excluir,
};
