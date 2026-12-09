'use strict';

const Joi = require('joi');
const NotaFiscalEletronica = require('../models/notaFiscalEletronica');
const { validarCNH, validarGTIN } = require('./cpfCnpj');
const { MOTIVOS_AJUSTE } = require('../config/governanca');

const iso = () => Joi.string().isoDate().allow('', null);
const isoReq = () => Joi.string().isoDate().required();
const str = (max = 100) => Joi.string().max(max).allow('', null);
const strReq = (max = 100) => Joi.string().max(max).required();
const num = () => Joi.number().min(0).allow(null);
const numReq = () => Joi.number().min(0).required();

// Documentos e contatos: chegam só com dígitos / em maiúsculas (middleware/normalizar.js), então
// aqui valida o formato. Dígito verificador de CPF/CNPJ fica no validarCpfCnpjMiddleware das rotas.
const padrao = (re, msg) => Joi.string().pattern(re).messages({ 'string.pattern.base': msg });
const verificado = (fn, msg) => Joi.string()
  .custom((v, helpers) => (fn(v) ? v : helpers.error('any.invalid')))
  .messages({ 'any.invalid': msg });
const cpfCnpj  = () => padrao(/^(\d{11}|\d{14})$/, 'CPF/CNPJ deve ter 11 (CPF) ou 14 (CNPJ) dígitos');
const cep      = () => padrao(/^\d{8}$/, 'CEP deve ter 8 dígitos');
const telefone = () => padrao(/^\d{10,11}$/, 'Telefone deve ter DDD + número (10 ou 11 dígitos)');
const cnh      = () => verificado(validarCNH, 'CNH inválida — verifique os 11 dígitos');
const gtin     = () => verificado(validarGTIN, 'Código de barras inválido — use EAN-8, EAN-13, UPC-A ou GTIN-14 com dígito verificador correto');

const schemas = {
  funcionario: Joi.object({
    funcionario:      Joi.string().max(100).required(),
    apelido:          str(50),
    cpf_cnpj:         cpfCnpj().required(),
    registro_geral:   str(20),
    cnh:              cnh().allow('',null),
    data_nascimento:  isoReq(),
    sexo:             Joi.string().valid('M','F','OUTRO').allow('',null),
    email:            Joi.string().email({ tlds: { allow: false } }).max(100).allow('',null),
    telefone:         telefone().required(),
    id_cargo:         Joi.number().integer().required(),
    salario:          num(),
    logradouro:       str(100),
    numero:           str(10),
    complemento:      str(50),
    bairro:           str(50),
    cep:              cep().allow('',null),
    id_cidade:        Joi.number().integer().allow(null),
    data_contratado:  isoReq(),
    data_demitido:    iso(),
    status:           Joi.string().valid('ATIVO','INATIVO','AFASTADO').allow(null),
  }),

  usuario: Joi.object({
    login:           Joi.string().min(3).max(50).required(),
    senha:           Joi.string().min(8).max(100).pattern(/^(?=.*[A-Za-z])(?=.*\d).+$/).required()
                       .messages({ 'string.pattern.base': 'Senha deve conter letras e números', 'string.min': 'Senha deve ter ao menos 8 caracteres' }),
    perfil:          Joi.string().valid('ADMIN','SUPERVISOR','FINANCEIRO','ESTOQUE','COMPRAS','VENDAS','ATENDENTE').required(),
    email_login:     Joi.string().email({ tlds: { allow: false } }).max(100).allow('',null),
    id_funcionario:  Joi.number().integer().allow(null),
    status:          Joi.string().valid('ATIVO','INATIVO').allow(null),
    permissoes_extra: Joi.array().items(Joi.string()).allow(null),
  }),

  cliente: Joi.object({
    cliente:                Joi.string().max(100).required(),
    nome_fantasia:          str(100),
    cpf_cnpj:               cpfCnpj().required(),
    tipo:                   Joi.string().valid('FISICA','JURIDICA').required(),
    rg_ins_est:             str(14),
    data_nascimento:        iso(),
    email:                  Joi.string().email({ tlds: { allow: false } }).max(100).required(),
    telefone:               telefone().allow('',null),
    celular:                telefone().allow('',null),
    site:                   str(100),
    logradouro:             strReq(100),
    numero:                 str(10),
    complemento:            str(50),
    bairro:                 strReq(50),
    cep:                    cep().required(),
    id_cidade:              Joi.number().integer().allow(null),
    limite_credito:         num(),
    id_condicao_pagamento:  Joi.number().integer().allow(null),
    status:                 Joi.string().valid('ATIVO','INATIVO').allow(null),
    observacoes:            str(2000),
  }),

  fornecedor: Joi.object({
    fornecedor:             Joi.string().max(100).required(),
    cpf_cnpj:               cpfCnpj().required(),
    tipo:                   Joi.string().valid('FISICA','JURIDICA').allow(null),
    nome_fantasia:          str(100),
    registro_geral:         str(14),
    email:                  Joi.string().email({ tlds: { allow: false } }).max(100).required(),
    telefone:               telefone().required(),
    site:                   str(100),
    contato_responsavel:    str(100),
    logradouro:             strReq(100),
    numero:                 str(10),
    complemento:            str(50),
    bairro:                 strReq(50),
    cep:                    cep().required(),
    id_cidade:              Joi.number().integer().allow(null),
    id_condicao_pagamento:  Joi.number().integer().allow(null),
    status:                 Joi.string().valid('ATIVO','INATIVO').allow(null),
    observacoes:            str(2000),
  }),

  produto: Joi.object({
    produto:          Joi.string().max(100).required(),
    codigo_barras:    gtin().allow('',null),
    id_marca:         Joi.number().integer().allow(null),
    id_grupo:         Joi.number().integer().allow(null),
    ncm:              str(8),
    unidade:          strReq(6),
    peso_bruto:       num(),
    peso_liquido:     num(),
    preco_venda:      Joi.number().min(0),   // opcional (padrão 0): pode ser definido depois, ex.: produto cadastrado na compra
    custo_medio:      num(),
    saldo_atual:      num(),
    estoque_minimo:   numReq(),
    status:           Joi.string().valid('ATIVO','INATIVO').allow(null),
  }),

  cargo: Joi.object({
    cargo:     Joi.string().max(50).required(),
    descricao: str(150),
  }),

  transportador: Joi.object({
    transportador:   Joi.string().max(150).required(),
    tipo:            Joi.string().valid('FISICA','JURIDICA').allow('',null),
    cpf_cnpj:        cpfCnpj().allow('',null),
    registro_geral:  str(14),
    email:           Joi.string().email({ tlds: { allow: false } }).max(100).allow('',null),
    telefone:        telefone().allow('',null),
    logradouro:      str(100),
    numero:          str(10),
    complemento:     str(50),
    bairro:          str(50),
    cep:             cep().allow('',null),
    id_cidade:       Joi.number().integer().allow(null),
  }),

  grupo:           Joi.object({ grupo:           Joi.string().max(50).required() }),
  marca:           Joi.object({ marca:           Joi.string().max(50).required() }),

  pais: Joi.object({
    pais:           Joi.string().max(60).required(),
    sigla:          padrao(/^[A-Z]{2,3}$/, 'Sigla do país deve ter 2 ou 3 letras').required(),
    ddi:            padrao(/^\d{1,3}$/, 'DDI deve ter de 1 a 3 dígitos').allow('',null),
    moeda:          padrao(/^[A-Z]{3}$/, 'Moeda deve ser o código de 3 letras (ex.: BRL)').allow('',null),
    nacionalidade:  str(30),
    codigo_ibge:    Joi.number().integer().allow(null),
  }),

  estado: Joi.object({
    estado:      Joi.string().max(40).required(),
    uf:          padrao(/^[A-Z]{2}$/, 'UF deve ter 2 letras').required(),
    codigo_ibge: padrao(/^\d{2}$/, 'Código IBGE do estado deve ter 2 dígitos').allow('',null),
    id_pais:     Joi.number().integer().required(),
  }),

  cidade: Joi.object({
    cidade:      Joi.string().max(60).required(),
    codigo_ibge: padrao(/^\d{7}$/, 'Código IBGE da cidade deve ter 7 dígitos').allow('',null),
    ddd:         padrao(/^\d{2}$/, 'DDD deve ter 2 dígitos').allow('',null),
    id_estado:   Joi.number().integer().required(),
  }),

  forma_pagamento: Joi.object({
    forma_pagamento: Joi.string().max(50).required(),
    ativo:           Joi.boolean().allow(null),
  }),

  condicao_pagamento: Joi.object({
    condicao_pagamento:  Joi.string().max(50).required(),
    quantidade_parcelas: Joi.number().integer().min(1).allow(null),
    // Percentuais (DECIMAL(5,2) no banco): fora de 0–100 não faz sentido de negócio.
    juros:               Joi.number().min(0).max(100).allow(null),
    multa:               Joi.number().min(0).max(100).allow(null),
    desconto:            Joi.number().min(0).max(100).allow(null),
    ativo:               Joi.boolean().allow(null),
  }),

  nfe: Joi.object({
    // Só NF-e de saída; notas de entrada são lançadas com a compra (models/compra.js).
    tipo_operacao:      Joi.string().valid('SAIDA'),
    numero:             Joi.number().integer().required(),
    serie:              Joi.number().integer().required(),
    modelo:             Joi.number().integer().required(),
    id_cliente:         Joi.number().integer().required(),
    id_venda:           Joi.number().integer().allow(null),
    natureza_operacao:  str(60),
    chave_acesso:       str(44),
    protocolo:          str(30),
    data_emissao:       iso(),
    data_entrada_saida: iso(),
    base_calc_icms: num(), valor_icms: num(), base_calc_icms_st: num(), valor_icms_st: num(),
    valor_ipi: num(), valor_frete: num(), valor_seguro: num(), valor_desconto: num(), outras_despesas: num(),
    valor_produtos: num(), valor_total: num(),
    id_transportador:      Joi.number().integer().allow(null),
    id_veiculo:             Joi.number().integer().allow(null),
    modalidade_frete:       Joi.number().integer().allow(null),
    status:                 str(20),
    info_complementar:      str(2000),
  }),

  nfe_item: Joi.object({
    id_produto:     Joi.number().integer().required(),
    cfop:           str(10),
    csosn:          str(10),
    quantidade:     Joi.number().greater(0).required(),
    valor_unitario: num(), valor_desconto: num(),
    aliquota_icms: num(), valor_icms: num(), base_calc_icms: num(),
    aliquota_ipi: num(), valor_ipi: num(),
  }),

  venda: Joi.object({
    venda: Joi.object({
      id_cliente:             Joi.number().integer().required(),
      id_funcionario:         Joi.number().integer().required(),
      id_condicao_pagamento:  Joi.number().integer().allow(null),
      id_forma_pagamento:     Joi.number().integer().allow(null),
      // Venda nasce sempre CONFIRMADA. 'ORCAMENTO' baixava estoque e gerava cobrança sem NF-e e
      // fora do faturamento (orçamento agora é o módulo /api/orcamentos, que não mexe no estoque).
      status:                 Joi.string().valid('CONFIRMADA').allow(null),
      valor_bruto: num(), valor_desconto: num(), valor_frete: num(), valor_total: num(),
      observacoes: str(2000),
    }).required(),
    itens: Joi.array().min(1).items(Joi.object({
      id_produto:               Joi.number().integer().required(),
      quantidade:               Joi.number().greater(0).required(),
      preco_unitario_aplicado:  num(),
      valor_desconto:           num(),
    })).required(),
  }),

  estoque_ajuste: Joi.object({
    id_produto:      Joi.number().integer().required(),
    quantidade:      Joi.number().greater(0).required(),
    tipo_movimento:  Joi.string().valid('ENTRADA','SAIDA').required(),
    motivo:          Joi.string().valid(...MOTIVOS_AJUSTE).required()
                       .messages({ 'any.required': 'Informe o motivo do ajuste', 'any.only': `Motivo deve ser um de: ${MOTIVOS_AJUSTE.join(', ')}` }),
    observacao:      str(255),
    custo_unitario:  Joi.any().forbidden()
                       .messages({ 'any.unknown': 'O ajuste não aceita custo — o custo médio só muda pela compra' }),
  }),

  notificacao: Joi.object({
    tipo:                 str(20),
    titulo:               Joi.string().max(150).required(),
    mensagem:             str(500),
    id_usuario_destino:   Joi.number().integer().allow(null),
  }),

  meta: Joi.object({
    titulo:          Joi.string().max(100).required(),
    tipo:            str(20),
    valor_meta:      Joi.number().greater(0).required(),
    periodo_inicio:  Joi.string().isoDate().required(),
    periodo_fim:     Joi.string().isoDate().required(),
  }),

  api_token: Joi.object({
    nome:       Joi.string().max(100).required(),
    escopo:     Joi.string().valid('LEITURA','ESCRITA','TOTAL').allow(null),
    expira_em:  iso(),
    id_usuario: Joi.number().integer().allow(null), // dono do token (herda o perfil dele)
  }),

  orcamento: Joi.object({
    id_cliente:      Joi.number().integer().required(),
    id_funcionario:  Joi.number().integer().allow(null),
    validade:        iso(),
    valor_bruto: num(), valor_desconto: num(), valor_total: num(),
    observacoes:     str(2000),
    itens: Joi.array().min(1).items(Joi.object({
      id_produto:      Joi.number().integer().required(),
      quantidade:      Joi.number().greater(0).required(),
      preco_unitario:  num(),
      valor_desconto:  num(),
    })).required(),
  }),

  pedido_compra: Joi.object({
    id_fornecedor:          Joi.number().integer().required(),
    id_funcionario:         Joi.number().integer().allow(null),
    id_condicao_pagamento:  Joi.number().integer().allow(null),
    data_prevista:          iso(),
    observacoes:            str(2000),
    itens: Joi.array().min(1).items(Joi.object({
      id_produto:      Joi.number().integer().required(),
      quantidade:      Joi.number().greater(0).required(),
      preco_unitario:  Joi.number().greater(0).required(),
    })).required(),
  }),

  pedido_compra_receber: Joi.object({
    recebimentos: Joi.array().min(1).items(Joi.object({
      id_item:       Joi.number().integer().required(),
      qtd_recebida:  Joi.number().min(0).required(),
    })).required(),
    // Nota fiscal que acompanha a mercadoria — o emitente (codForn) é o fornecedor do pedido.
    nota: NotaFiscalEletronica.schema.keys({ codForn: Joi.forbidden() }).required(),
  }),

};

// ─── CAMPOS PERMITIDOS PARA UPDATE ────────────────────────────────────────────
const FIELDS = {
  funcionario: [
    'funcionario','apelido','cpf_cnpj','registro_geral','cnh','data_nascimento','sexo',
    'email','telefone','id_cargo','salario','logradouro','numero','complemento','bairro','cep',
    'id_cidade','data_contratado','data_demitido','status',
  ],
  usuario: ['login','senha_hash','email_login','perfil','id_funcionario','status','ultimo_acesso'],
  pais:    ['pais','sigla','ddi','moeda','nacionalidade','codigo_ibge'],
  estado:  ['estado','uf','codigo_ibge','id_pais'],
  cidade:  ['cidade','codigo_ibge','ddd','id_estado'],
  cliente: [
    'cliente','nome_fantasia','cpf_cnpj','tipo','rg_ins_est','data_nascimento','email',
    'telefone','celular','site','logradouro','numero','complemento','bairro','cep',
    'id_cidade','limite_credito','id_condicao_pagamento','status','observacoes',
  ],
  fornecedor: [
    'fornecedor','tipo','nome_fantasia','cpf_cnpj','registro_geral','email','telefone',
    'site','contato_responsavel','logradouro','numero','complemento','bairro','cep','id_cidade',
    'id_condicao_pagamento','status','observacoes',
  ],
  // 'saldo_atual' fica de fora de propósito: estoque só muda via /api/estoque/ajuste
  // (ou vendas/recebimento de pedido), nunca por PUT direto no cadastro do produto.
  produto: [
    'produto','codigo_barras','id_marca','id_grupo','ncm','unidade',
    'peso_bruto','peso_liquido','preco_venda',
    'estoque_minimo','status',
  ],
  nfe: [
    'numero','serie','modelo','id_cliente',
    'id_venda','natureza_operacao','chave_acesso','protocolo',
    'data_emissao','data_entrada_saida','base_calc_icms','valor_icms',
    'base_calc_icms_st','valor_icms_st','valor_ipi','valor_frete','valor_seguro',
    'valor_desconto','outras_despesas','valor_produtos','valor_total',
    'id_transportador','id_veiculo','modalidade_frete','status','info_complementar',
  ],
  item_nfe: [
    'cfop','csosn','quantidade','valor_unitario','valor_desconto',
    'aliquota_icms','valor_icms','base_calc_icms','aliquota_ipi','valor_ipi',
  ],
  venda: [
    'data_venda','id_cliente','id_funcionario','id_condicao_pagamento','id_forma_pagamento',
    'status','valor_bruto','valor_desconto','valor_frete','valor_total','observacoes',
  ],
  transportador: [
    'transportador','tipo','cpf_cnpj','registro_geral','email','telefone',
    'logradouro','numero','complemento','bairro','cep','id_cidade',
  ],
  forma_pagamento: ['forma_pagamento','ativo'],
  condicao_pagamento: ['condicao_pagamento','quantidade_parcelas','juros','multa','desconto','ativo'],
  cargo: ['cargo','descricao'],
};

module.exports = { iso, isoReq, str, strReq, num, numReq, schemas, FIELDS };
