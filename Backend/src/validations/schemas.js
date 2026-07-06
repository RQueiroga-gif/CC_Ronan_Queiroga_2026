'use strict';

const Joi = require('joi');

const iso = () => Joi.string().isoDate().allow('', null);
const isoReq = () => Joi.string().isoDate().required();
const str = (max = 100) => Joi.string().max(max).allow('', null);
const strReq = (max = 100) => Joi.string().max(max).required();
const num = () => Joi.number().min(0).allow(null);
const numReq = () => Joi.number().min(0).required();

const schemas = {
  funcionario: Joi.object({
    funcionario:      Joi.string().max(100).required(),
    apelido:          str(50),
    cpf_cnpj:         Joi.string().max(14).required(),
    registro_geral:   str(20),
    cnh:              str(11),
    data_nascimento:  isoReq(),
    sexo:             Joi.string().valid('M','F','OUTRO').allow('',null),
    email:            Joi.string().email({ tlds: { allow: false } }).max(100).allow('',null),
    telefone:         strReq(15),
    id_cargo:         Joi.number().integer().required(),
    salario:          num(),
    logradouro:       str(100),
    numero:           str(10),
    complemento:      str(50),
    bairro:           str(50),
    cep:              str(8),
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
    cliente:                Joi.string().max(50).required(),
    nome_fantasia:          str(100),
    cpf_cnpj:               Joi.string().max(14).required(),
    tipo:                   Joi.string().valid('FISICA','JURIDICA').required(),
    rg_ins_est:             str(14),
    data_nascimento:        iso(),
    email:                  Joi.string().email({ tlds: { allow: false } }).max(50).required(),
    telefone:               str(15),
    celular:                str(15),
    site:                   str(50),
    logradouro:             strReq(50),
    numero:                 str(5),
    complemento:            str(20),
    bairro:                 strReq(30),
    cep:                    strReq(8),
    id_cidade:              Joi.number().integer().allow(null),
    limite_credito:         num(),
    id_condicao_pagamento:  Joi.number().integer().allow(null),
    status:                 Joi.string().valid('ATIVO','INATIVO').allow(null),
    observacoes:            str(2000),
  }),

  fornecedor: Joi.object({
    fornecedor:             Joi.string().max(100).required(),
    cpf_cnpj:               Joi.string().max(14).required(),
    tipo:                   Joi.string().valid('FISICA','JURIDICA').allow(null),
    nome_fantasia:          str(100),
    registro_geral:         str(14),
    email:                  Joi.string().email({ tlds: { allow: false } }).max(50).required(),
    telefone:               strReq(15),
    site:                   str(50),
    contato_responsavel:    str(100),
    logradouro:             strReq(50),
    numero:                 str(5),
    complemento:            str(20),
    bairro:                 strReq(30),
    cep:                    strReq(8),
    id_cidade:              Joi.number().integer().allow(null),
    id_condicao_pagamento:  Joi.number().integer().allow(null),
    status:                 Joi.string().valid('ATIVO','INATIVO').allow(null),
    observacoes:            str(2000),
  }),

  produto: Joi.object({
    produto:          Joi.string().max(50).required(),
    codigo_barras:    str(11),
    id_marca:         Joi.number().integer().allow(null),
    id_grupo:         Joi.number().integer().allow(null),
    ncm:              str(8),
    unidade:          strReq(6),
    peso_bruto:       num(),
    peso_liquido:     num(),
    preco_venda:      numReq(),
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
    cpf_cnpj:        str(14),
    registro_geral:  str(14),
    email:           Joi.string().email({ tlds: { allow: false } }).max(50).allow('',null),
    telefone:        str(15),
    logradouro:      str(50),
    numero:          str(5),
    complemento:     str(20),
    bairro:          str(30),
    cep:             str(8),
    id_cidade:       Joi.number().integer().allow(null),
  }),

  grupo:           Joi.object({ grupo:           Joi.string().max(50).required() }),
  marca:           Joi.object({ marca:           Joi.string().max(50).required() }),

  pais: Joi.object({
    pais:           Joi.string().max(60).required(),
    sigla:          Joi.string().max(3).required(),
    ddi:            str(3),
    moeda:          str(3),
    nacionalidade:  str(30),
    codigo_ibge:    Joi.number().integer().allow(null),
  }),

  estado: Joi.object({
    estado:      Joi.string().max(40).required(),
    uf:          Joi.string().max(2).required(),
    codigo_ibge: str(2),
    id_pais:     Joi.number().integer().required(),
  }),

  cidade: Joi.object({
    cidade:      Joi.string().max(60).required(),
    codigo_ibge: str(7),
    ddd:         str(3),
    id_estado:   Joi.number().integer().required(),
  }),

  forma_pagamento: Joi.object({
    forma_pagamento: Joi.string().max(50).required(),
    ativo:           Joi.boolean().allow(null),
  }),

  condicao_pagamento: Joi.object({
    condicao_pagamento:  Joi.string().max(50).required(),
    quantidade_parcelas: Joi.number().integer().min(1).allow(null),
    juros:               num(),
    multa:               num(),
    desconto:            num(),
    ativo:               Joi.boolean().allow(null),
  }),

  nfe: Joi.object({
    tipo_operacao:      Joi.string().valid('ENTRADA','SAIDA').required(),
    numero:             Joi.number().integer().required(),
    serie:              Joi.number().integer().required(),
    modelo:             Joi.number().integer().required(),
    id_fornecedor:      Joi.number().integer().allow(null),
    id_cliente:         Joi.number().integer().allow(null),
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
    id_condicao_pagamento:  Joi.number().integer().allow(null),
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
      status:                 Joi.string().valid('ORCAMENTO','CONFIRMADA','FATURADA','ENTREGUE','CANCELADA').allow(null),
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
    custo_unitario:  num(),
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
    'peso_bruto','peso_liquido','preco_venda','custo_medio',
    'estoque_minimo','status',
  ],
  nfe: [
    'tipo_operacao','numero','serie','modelo','id_fornecedor','id_cliente',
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
