-- ═══════════════════════════════════════════════════════════════════════════════
-- SCHEMA COMPLETO — instalação NOVA do banco.
--
-- Este arquivo é a fonte única da estrutura (tabelas, triggers, views, seeds).
-- Ele NÃO apaga nada: rodar contra um banco que já tem as tabelas falha logo no
-- primeiro CREATE TABLE, sem tocar nos dados. Bancos já existentes são trazidos
-- para esta mesma estrutura pelo backend no boot (src/config/migracoes.js), que
-- lê os CREATE TABLE daqui quando falta uma tabela e aplica as evoluções de
-- coluna/FK/índice de forma idempotente.
--
-- REGRA: toda mudança de schema entra AQUI e, se mexer em tabela já existente,
-- também em migracoes.js. O teste tests/schema_sync.test.js falha se um banco
-- criado por este arquivo ainda precisar de qualquer migração (= drift).
-- ═══════════════════════════════════════════════════════════════════════════════

SET FOREIGN_KEY_CHECKS = 0;

CREATE DATABASE IF NOT EXISTS bd_kaneko_completo
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE bd_kaneko_completo;

--   GEOGRAFIA
--   Tabelas: paises, estados, cidades

CREATE TABLE paises (
  id_pais        INT NOT NULL AUTO_INCREMENT,
  pais           VARCHAR(60) NOT NULL,
  sigla          CHAR(3) NOT NULL,
  ddi            CHAR(3) DEFAULT NULL,
  moeda          CHAR(3) DEFAULT NULL,
  nacionalidade  VARCHAR(30) DEFAULT NULL,
  codigo_ibge    INT DEFAULT NULL,
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_pais),
  UNIQUE KEY uk_pais (pais),
  UNIQUE KEY uk_pais_sigla (sigla)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE estados (
  id_estado      INT NOT NULL AUTO_INCREMENT,
  estado         VARCHAR(40) NOT NULL,
  uf             CHAR(2) NOT NULL,
  codigo_ibge    CHAR(2) DEFAULT NULL,
  id_pais        INT NOT NULL,
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_estado),
  UNIQUE KEY uk_estado_pais_nome (id_pais, estado),
  UNIQUE KEY uk_uf_pais (id_pais, uf),
  INDEX idx_pais (id_pais),
  CONSTRAINT fk_estado_pais FOREIGN KEY (id_pais) REFERENCES paises (id_pais)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cidades (
  id_cidade      INT NOT NULL AUTO_INCREMENT,
  cidade         VARCHAR(60) NOT NULL,
  codigo_ibge    CHAR(7) DEFAULT NULL,
  ddd            CHAR(3) DEFAULT NULL,
  id_estado      INT NOT NULL,
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_cidade),
  UNIQUE KEY uk_cidade_estado_nome (id_estado, cidade),
  UNIQUE KEY uk_cidade_ibge (codigo_ibge),
  INDEX idx_estado (id_estado),
  CONSTRAINT fk_cidade_estado FOREIGN KEY (id_estado) REFERENCES estados (id_estado)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   APOIO FISCAL
--   Tabelas: ncm, cfop, unidades_medida

CREATE TABLE ncm (
  ncm            CHAR(8) NOT NULL,
  descricao      VARCHAR(300) NOT NULL,
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (ncm)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cfop (
  cfop           CHAR(4) NOT NULL,
  descricao      VARCHAR(255) NOT NULL,
  tipo           ENUM('ENTRADA','SAIDA') NOT NULL,
  PRIMARY KEY (cfop)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE unidades_medida (
  sigla          VARCHAR(6) NOT NULL,
  descricao      VARCHAR(60) NOT NULL,
  PRIMARY KEY (sigla)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   RH E CONTROLE DE ACESSO
--   Tabelas: cargos, funcionarios, usuarios

CREATE TABLE cargos (
  id_cargo       INT NOT NULL AUTO_INCREMENT,
  cargo          VARCHAR(50) NOT NULL,
  descricao      VARCHAR(150) DEFAULT NULL,
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_cargo),
  UNIQUE KEY uk_cargo (cargo)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE funcionarios (
  id_funcionario INT NOT NULL AUTO_INCREMENT,
  funcionario    VARCHAR(100) NOT NULL,
  apelido        VARCHAR(50) DEFAULT NULL,
  cpf_cnpj       VARCHAR(14) NOT NULL,
  registro_geral VARCHAR(20) DEFAULT NULL,
  cnh            VARCHAR(11) DEFAULT NULL,
  data_nascimento DATE DEFAULT NULL,
  sexo           ENUM('M','F','OUTRO') DEFAULT NULL,
  email          VARCHAR(100) DEFAULT NULL,
  telefone       VARCHAR(15) DEFAULT NULL,
  id_cargo       INT NOT NULL,
  salario        DECIMAL(10,2) DEFAULT NULL,
  logradouro     VARCHAR(100) DEFAULT NULL,
  numero         VARCHAR(10) DEFAULT NULL,
  bairro         VARCHAR(50) DEFAULT NULL,
  complemento    VARCHAR(50) DEFAULT NULL,
  cep            VARCHAR(8) DEFAULT NULL,
  id_cidade      INT DEFAULT NULL,
  data_contratado DATE DEFAULT NULL,
  data_demitido  DATE DEFAULT NULL,
  `status`       ENUM('ATIVO','INATIVO','AFASTADO') NOT NULL DEFAULT 'ATIVO',
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_funcionario),
  INDEX idx_cargo (id_cargo),
  INDEX idx_cidade (id_cidade),
  INDEX idx_status (`status`),
  CONSTRAINT fk_func_cargo FOREIGN KEY (id_cargo) REFERENCES cargos (id_cargo),
  CONSTRAINT fk_func_cidade FOREIGN KEY (id_cidade) REFERENCES cidades (id_cidade) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE usuarios (
  id_usuario     INT NOT NULL AUTO_INCREMENT,
  id_funcionario INT DEFAULT NULL,
  login          VARCHAR(50) NOT NULL,
  senha_hash     VARCHAR(255) NOT NULL,
  email_login    VARCHAR(100) DEFAULT NULL,
  perfil         ENUM('ADMIN', 'SUPERVISOR', 'FINANCEIRO','ESTOQUE','COMPRAS','VENDAS','ATENDENTE') NOT NULL,
  permissoes_extra JSON DEFAULT NULL,
  token_version  INT NOT NULL DEFAULT 0,
  reset_token         VARCHAR(64) DEFAULT NULL,
  reset_token_expira  DATETIME DEFAULT NULL,
  two_factor_secret   VARCHAR(64) DEFAULT NULL,
  two_factor_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
  tentativas_login INT NOT NULL DEFAULT 0,
  bloqueado_ate  DATETIME DEFAULT NULL,
  ultimo_acesso  DATETIME DEFAULT NULL,
  `status`       ENUM('ATIVO','INATIVO') NOT NULL DEFAULT 'ATIVO',
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_usuario),
  UNIQUE KEY uk_login (login),
  INDEX idx_func (id_funcionario),
  CONSTRAINT fk_user_func FOREIGN KEY (id_funcionario) REFERENCES funcionarios (id_funcionario) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   PAGAMENTOS
--   Tabelas: condicoes_pagamento, condicao_pagamento_parcelas, formas_pagamento

CREATE TABLE formas_pagamento (
  id_forma_pagamento    INT NOT NULL AUTO_INCREMENT,
  forma_pagamento       VARCHAR(50) NOT NULL,
  ativo                 BOOLEAN NOT NULL DEFAULT TRUE,
  data_inclusao         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_forma_pagamento),
  UNIQUE KEY uk_forma (forma_pagamento)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE condicoes_pagamento (
  id_condicao_pagamento INT NOT NULL AUTO_INCREMENT,
  condicao_pagamento    VARCHAR(50) NOT NULL,
  quantidade_parcelas   INT NOT NULL DEFAULT 1,
  juros                 DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  multa                 DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  desconto              DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  ativo                 BOOLEAN NOT NULL DEFAULT TRUE,
  data_inclusao         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_condicao_pagamento),
  UNIQUE KEY uk_condicao (condicao_pagamento)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE condicao_pagamento_parcelas (
  id_condicao_pagamento INT NOT NULL,
  id_forma_pagamento    INT NOT NULL,
  numero_parcela        INT NOT NULL,
  dias_vencimento       INT NOT NULL DEFAULT 0,
  percentual            DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  PRIMARY KEY (id_condicao_pagamento, numero_parcela),
  CONSTRAINT fk_cpp_cond FOREIGN KEY (id_condicao_pagamento) REFERENCES condicoes_pagamento (id_condicao_pagamento) ON DELETE CASCADE,
  -- RESTRICT: excluir uma forma de pagamento em uso NÃO pode apagar em silêncio as
  -- parcelas das condições que a usam (antes era CASCADE).
  CONSTRAINT fk_forma_de_pagamento FOREIGN KEY (id_forma_pagamento) REFERENCES formas_pagamento (id_forma_pagamento) ON DELETE RESTRICT,
  -- Percentual 0 ou negativo gerava parcela zerada/negativa (a soma 100% não pegava isso).
  CONSTRAINT chk_cpp_percentual CHECK (percentual > 0 AND percentual <= 100),
  CONSTRAINT chk_cpp_dias CHECK (dias_vencimento >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   ATORES COMERCIAIS
--   Tabelas: clientes, fornecedores, transportadores, veiculos

CREATE TABLE clientes (
  id_cliente            INT NOT NULL AUTO_INCREMENT,
  tipo                  ENUM('FISICA','JURIDICA') NOT NULL DEFAULT 'FISICA',
  cliente               VARCHAR(100) NOT NULL,
  nome_fantasia         VARCHAR(100) DEFAULT NULL,
  -- INICIO BLOCO PADRONIZADO
  logradouro            VARCHAR(100) DEFAULT NULL,
  numero                VARCHAR(10) DEFAULT NULL,
  complemento           VARCHAR(50) DEFAULT NULL,
  bairro                VARCHAR(50) DEFAULT NULL,
  cep                   VARCHAR(8) DEFAULT NULL,
  id_cidade             INT DEFAULT NULL,
  email                 VARCHAR(100) DEFAULT NULL,
  telefone              VARCHAR(15) DEFAULT NULL,
  celular               VARCHAR(15) DEFAULT NULL,
  site                  VARCHAR(100) DEFAULT NULL,
  cpf_cnpj              VARCHAR(14) NOT NULL,
  rg_ins_est            VARCHAR(14) DEFAULT NULL,
  -- FIM BLOCO PADRONIZADO
  data_nascimento       DATE DEFAULT NULL,
  id_condicao_pagamento INT DEFAULT NULL,
  limite_credito        DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `status`              ENUM('ATIVO','INATIVO') NOT NULL DEFAULT 'ATIVO',
  observacoes           TEXT DEFAULT NULL,
  data_inclusao         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_cliente),
  UNIQUE KEY uk_cli_doc (cpf_cnpj),
  INDEX idx_cidade (id_cidade),
  INDEX idx_status (`status`),
  CONSTRAINT fk_cli_cidade FOREIGN KEY (id_cidade) REFERENCES cidades (id_cidade) ON DELETE SET NULL,
  CONSTRAINT fk_cli_cond FOREIGN KEY (id_condicao_pagamento) REFERENCES condicoes_pagamento (id_condicao_pagamento) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fornecedores (
  id_fornecedor         INT NOT NULL AUTO_INCREMENT,
  tipo                  ENUM('FISICA','JURIDICA') NOT NULL DEFAULT 'FISICA',
  fornecedor            VARCHAR(100) NOT NULL,
  -- INICIO BLOCO PADRONIZADO (Sequência e Tamanho iguais a Cliente)
  logradouro            VARCHAR(100) DEFAULT NULL,
  numero                VARCHAR(10) DEFAULT NULL,
  complemento           VARCHAR(50) DEFAULT NULL,
  bairro                VARCHAR(50) DEFAULT NULL,
  cep                   VARCHAR(8) DEFAULT NULL,
  id_cidade             INT DEFAULT NULL,
  email                 VARCHAR(100) DEFAULT NULL,
  telefone              VARCHAR(15) DEFAULT NULL,
  cpf_cnpj              VARCHAR(14) NOT NULL,
  registro_geral        VARCHAR(14) DEFAULT NULL,
  -- FIM BLOCO PADRONIZADO
  nome_fantasia         VARCHAR(100) DEFAULT NULL,
  site                  VARCHAR(100) DEFAULT NULL,
  contato_responsavel   VARCHAR(100) DEFAULT NULL,
  id_condicao_pagamento INT DEFAULT NULL,
  `status`              ENUM('ATIVO','INATIVO') NOT NULL DEFAULT 'ATIVO',
  observacoes           TEXT DEFAULT NULL,
  data_inclusao         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_fornecedor),
  UNIQUE KEY uk_forn_doc (cpf_cnpj),
  INDEX idx_cidade (id_cidade),
  INDEX idx_status (`status`),
  CONSTRAINT fk_forn_cidade FOREIGN KEY (id_cidade) REFERENCES cidades (id_cidade) ON DELETE SET NULL,
  CONSTRAINT fk_forn_cond FOREIGN KEY (id_condicao_pagamento) REFERENCES condicoes_pagamento (id_condicao_pagamento) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE transportadores (
  id_transportador INT NOT NULL AUTO_INCREMENT,
  tipo             ENUM('FISICA','JURIDICA') NOT NULL DEFAULT 'FISICA',
  transportador    VARCHAR(150) NOT NULL,
  -- INICIO BLOCO PADRONIZADO (Sequência e Tamanho iguais a Cliente)
  logradouro       VARCHAR(100) DEFAULT NULL,
  numero           VARCHAR(10) DEFAULT NULL,
  complemento      VARCHAR(50) DEFAULT NULL,
  bairro           VARCHAR(50) DEFAULT NULL,
  cep              VARCHAR(8) DEFAULT NULL,
  id_cidade        INT DEFAULT NULL,
  email            VARCHAR(100) DEFAULT NULL,
  telefone         VARCHAR(15) DEFAULT NULL,
  cpf_cnpj         VARCHAR(14) DEFAULT NULL,
  registro_geral   VARCHAR(14) DEFAULT NULL,
  -- FIM BLOCO PADRONIZADO
  data_inclusao    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_transportador),
  INDEX idx_cidade (id_cidade),
  CONSTRAINT fk_transp_cidade FOREIGN KEY (id_cidade) REFERENCES cidades (id_cidade) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE veiculos (
  id_veiculo     INT NOT NULL AUTO_INCREMENT,
  veiculo        VARCHAR(30) NOT NULL,
  placa          VARCHAR(10) NOT NULL,
  placa_mer      VARCHAR(10) DEFAULT NULL,
  renavam        VARCHAR(20) DEFAULT NULL,
  uf             CHAR(2) DEFAULT NULL,
  rntrc          VARCHAR(20) DEFAULT NULL,
  capacidade_kg  DECIMAL(10,2) DEFAULT NULL,
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_veiculo),
  UNIQUE KEY uk_placa (placa)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   PRODUTOS
--   Tabelas: grupos, marcas, Produtos, ProdutosEstoque, produto_fornecedor

CREATE TABLE grupos (
  id_grupo       INT NOT NULL AUTO_INCREMENT,
  grupo          VARCHAR(50) NOT NULL,
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_grupo),
  UNIQUE KEY uk_grupo (grupo)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE marcas (
  id_marca       INT NOT NULL AUTO_INCREMENT,
  marca          VARCHAR(50) NOT NULL,
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_marca),
  UNIQUE KEY uk_marca (marca)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Produtos: SOMENTE dados cadastrais (modelo normalizado). Tudo o que é operacional
-- (preço, custo médio, saldo, estoque mínimo, situação) e muda com compras/vendas fica em
-- ProdutosEstoque, 1:1 por codProd — assim o cadastro não mistura dados que dependem de
-- movimentação. Para as consultas, a view vw_produtos junta as duas tabelas.
CREATE TABLE Produtos (
  codProd    INT          NOT NULL AUTO_INCREMENT,
  descProd   VARCHAR(100) NOT NULL,
  ncmShProd  CHAR(8)      DEFAULT NULL,   -- NCM/SH
  undProd    VARCHAR(6)   DEFAULT NULL,   -- mesmo tamanho de unidades_medida.sigla (FK)
  PRIMARY KEY (codProd),
  INDEX idx_prod_ncm (ncmShProd),
  INDEX idx_prod_und (undProd),
  CONSTRAINT fk_prod_ncm  FOREIGN KEY (ncmShProd) REFERENCES ncm (ncm) ON DELETE SET NULL,
  CONSTRAINT fk_prod_unid FOREIGN KEY (undProd) REFERENCES unidades_medida (sigla) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ProdutosEstoque (
  codProd           INT NOT NULL,
  -- 14 = GTIN-14; cobre também EAN-13 (padrão no Brasil), EAN-8 e UPC-A (12).
  codigo_barras     VARCHAR(14) DEFAULT NULL,
  id_marca          INT DEFAULT NULL,
  id_grupo          INT DEFAULT NULL,
  peso_bruto        DECIMAL(10,3) DEFAULT NULL,
  peso_liquido      DECIMAL(10,3) DEFAULT NULL,
  preco_venda       DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  custo_medio       DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
  saldo_atual       DECIMAL(12,3) NOT NULL DEFAULT 0,
  estoque_minimo    DECIMAL(12,3) NOT NULL DEFAULT 0,
  `status`          ENUM('ATIVO','INATIVO') NOT NULL DEFAULT 'ATIVO',
  data_inclusao     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (codProd),
  UNIQUE KEY uk_barras (codigo_barras),
  INDEX idx_marca (id_marca),
  INDEX idx_grupo (id_grupo),
  INDEX idx_status (`status`),
  INDEX idx_estoque (saldo_atual, estoque_minimo),
  CONSTRAINT fk_pe_prod  FOREIGN KEY (codProd) REFERENCES Produtos (codProd) ON DELETE CASCADE,
  CONSTRAINT fk_pe_marca FOREIGN KEY (id_marca) REFERENCES marcas (id_marca) ON DELETE SET NULL,
  CONSTRAINT fk_pe_grupo FOREIGN KEY (id_grupo) REFERENCES grupos (id_grupo) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE produto_fornecedor (
  id_produto     INT NOT NULL,
  id_fornecedor  INT NOT NULL,
  ultimo_custo   DECIMAL(12,4) DEFAULT NULL,
  ultima_compra  DATE DEFAULT NULL,
  PRIMARY KEY (id_produto, id_fornecedor),
  INDEX idx_forn (id_fornecedor),
  CONSTRAINT fk_pf_prod FOREIGN KEY (id_produto) REFERENCES Produtos (codProd) ON DELETE CASCADE,
  CONSTRAINT fk_pf_forn FOREIGN KEY (id_fornecedor) REFERENCES fornecedores (id_fornecedor) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   VENDAS
--   Tabelas: vendas, itens_venda

CREATE TABLE vendas (
  id_venda              INT NOT NULL AUTO_INCREMENT,
  data_venda            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  id_cliente            INT NOT NULL,
  id_funcionario        INT NOT NULL,
  id_condicao_pagamento INT DEFAULT NULL,
  id_forma_pagamento    INT DEFAULT NULL,
  id_usuario            INT NOT NULL,
  `status`              ENUM('ORCAMENTO','CONFIRMADA','FATURADA','ENTREGUE','CANCELADA') NOT NULL DEFAULT 'CONFIRMADA',
  valor_bruto           DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  valor_desconto        DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  valor_frete           DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  valor_total           DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  observacoes           TEXT DEFAULT NULL,
  data_inclusao         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_venda),
  INDEX idx_cliente (id_cliente),
  INDEX idx_func (id_funcionario),
  INDEX idx_user (id_usuario),
  INDEX idx_status (`status`, data_venda),
  CONSTRAINT fk_venda_cli FOREIGN KEY (id_cliente) REFERENCES clientes (id_cliente),
  CONSTRAINT fk_venda_func FOREIGN KEY (id_funcionario) REFERENCES funcionarios (id_funcionario),
  CONSTRAINT fk_venda_user FOREIGN KEY (id_usuario) REFERENCES usuarios (id_usuario),
  -- RESTRICT: excluir condição/forma em uso apagava o vínculo do histórico (era SET NULL) —
  -- condição fora de uso é inativada (ativo = FALSE).
  CONSTRAINT fk_venda_cond FOREIGN KEY (id_condicao_pagamento) REFERENCES condicoes_pagamento (id_condicao_pagamento) ON DELETE RESTRICT,
  CONSTRAINT fk_venda_forma FOREIGN KEY (id_forma_pagamento) REFERENCES formas_pagamento (id_forma_pagamento) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE itens_venda (
  id_venda                INT NOT NULL,
  num_item                INT NOT NULL,
  id_produto              INT NOT NULL,
  quantidade              DECIMAL(12,3) NOT NULL,
  preco_unitario_aplicado DECIMAL(10,2) NOT NULL,
  valor_desconto          DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  valor_total             DECIMAL(14,2) AS ((quantidade * preco_unitario_aplicado) - valor_desconto) STORED,
  -- Custo médio do produto no instante da venda: o CMV/DRE de um mês fechado não muda depois.
  custo_unitario          DECIMAL(12,4) DEFAULT NULL,
  PRIMARY KEY (id_venda, num_item),
  INDEX idx_prod (id_produto),
  CONSTRAINT fk_iv_venda FOREIGN KEY (id_venda) REFERENCES vendas (id_venda) ON DELETE CASCADE,
  CONSTRAINT fk_iv_prod FOREIGN KEY (id_produto) REFERENCES Produtos (codProd)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   FISCAL (NF-e de SAÍDA)
--   Tabelas: nfe, itens_nfe
--   Notas emitidas pela empresa nas vendas. As notas de ENTRADA (compras, emitidas pelo
--   fornecedor) ficam em NotasFiscalEletronica, identificadas pela própria chave natural.

CREATE TABLE nfe (
  id_nfe             INT NOT NULL AUTO_INCREMENT,
  tipo_operacao      ENUM('ENTRADA','SAIDA') NOT NULL DEFAULT 'SAIDA',
  numero             INT NOT NULL,
  serie              INT NOT NULL,
  modelo             INT NOT NULL,
  chave_saida        VARCHAR(40) AS (CASE WHEN tipo_operacao = 'SAIDA'
                                          THEN CONCAT_WS('-', serie, numero, modelo)
                                          ELSE NULL END) STORED,
  id_cliente         INT DEFAULT NULL,
  id_venda           INT DEFAULT NULL,
  natureza_operacao  VARCHAR(60) NOT NULL,
  chave_acesso       VARCHAR(44) DEFAULT NULL,
  protocolo          VARCHAR(20) DEFAULT NULL,
  data_emissao       DATE DEFAULT NULL,
  data_entrada_saida DATE DEFAULT NULL,
  base_calc_icms     DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_icms         DECIMAL(12,2) NOT NULL DEFAULT 0,
  base_calc_icms_st  DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_icms_st      DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_ipi          DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_frete        DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_seguro       DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_desconto     DECIMAL(12,2) NOT NULL DEFAULT 0,
  outras_despesas    DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_produtos     DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_total        DECIMAL(12,2) NOT NULL DEFAULT 0,
  id_transportador   INT DEFAULT NULL,
  id_veiculo         INT DEFAULT NULL,
  modalidade_frete   INT NOT NULL DEFAULT 9,
  `status`           ENUM('DIGITACAO','AUTORIZADA','CANCELADA','DENEGADA') NOT NULL DEFAULT 'DIGITACAO',
  info_complementar  TEXT DEFAULT NULL,
  id_usuario         INT DEFAULT NULL,
  data_inclusao      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_nfe),
  UNIQUE KEY uk_chave (chave_acesso),
  UNIQUE KEY uk_num_saida (chave_saida),
  INDEX idx_tipo (tipo_operacao),
  INDEX idx_cliente (id_cliente),
  INDEX idx_emissao (data_emissao),
  CONSTRAINT fk_nfe_cli FOREIGN KEY (id_cliente) REFERENCES clientes (id_cliente),
  CONSTRAINT fk_nfe_venda FOREIGN KEY (id_venda) REFERENCES vendas (id_venda) ON DELETE SET NULL,
  CONSTRAINT fk_nfe_transp FOREIGN KEY (id_transportador) REFERENCES transportadores (id_transportador) ON DELETE SET NULL,
  CONSTRAINT fk_nfe_veic FOREIGN KEY (id_veiculo) REFERENCES veiculos (id_veiculo) ON DELETE SET NULL,
  CONSTRAINT fk_nfe_user FOREIGN KEY (id_usuario) REFERENCES usuarios (id_usuario) ON DELETE SET NULL,
  CONSTRAINT chk_nfe_saida CHECK (tipo_operacao = 'SAIDA' AND id_cliente IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE itens_nfe (
  id_nfe         INT NOT NULL,
  num_item       INT NOT NULL,
  id_produto     INT NOT NULL,
  cfop           CHAR(4) DEFAULT NULL,
  csosn          VARCHAR(10) DEFAULT NULL,
  quantidade     DECIMAL(12,3) NOT NULL DEFAULT 0,
  valor_unitario DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_desconto DECIMAL(12,2) NOT NULL DEFAULT 0,
  valor_total    DECIMAL(14,2) AS ((quantidade * valor_unitario) - valor_desconto) STORED,
  aliquota_icms  DECIMAL(5,2) NOT NULL DEFAULT 0,
  valor_icms     DECIMAL(12,2) NOT NULL DEFAULT 0,
  base_calc_icms DECIMAL(12,2) NOT NULL DEFAULT 0,
  aliquota_ipi   DECIMAL(5,2) NOT NULL DEFAULT 0,
  valor_ipi      DECIMAL(12,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (id_nfe, num_item),
  INDEX idx_prod (id_produto),
  INDEX idx_cfop (cfop),
  CONSTRAINT fk_infe_nfe FOREIGN KEY (id_nfe) REFERENCES nfe (id_nfe) ON DELETE CASCADE,
  CONSTRAINT fk_infe_prod FOREIGN KEY (id_produto) REFERENCES Produtos (codProd),
  CONSTRAINT fk_infe_cfop FOREIGN KEY (cfop) REFERENCES cfop (cfop) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   COMPRAS (entrada de mercadoria)
--   Tabelas: NotasFiscalEletronica, Compras, ItensCompra
--
--   NotasFiscalEletronica ──1:1── Compras ──1:N── ItensCompra ──N:1── Produtos
--
--   * A nota é identificada pela chave natural do documento fiscal: número + série +
--     modelo + emitente (o fornecedor). Dois fornecedores podem emitir a nota nº 1, série
--     1 — por isso codForn faz parte da PK.
--   * Toda compra tem exatamente uma nota (FK NOT NULL + UNIQUE): a mesma nota não pode
--     alimentar o estoque duas vezes.
--   * ItensCompra é o que dá entrada no estoque: ao confirmar a compra, cada item gera um
--     movimento de ENTRADA no kardex (movimentacao_estoque.id_compra), e as triggers do
--     kardex atualizam saldo e custo médio em ProdutosEstoque.

CREATE TABLE NotasFiscalEletronica (
  numNfe              INT          NOT NULL,
  serie               SMALLINT     NOT NULL,
  modelo              CHAR(2)      NOT NULL DEFAULT '55',   -- 55 = NF-e, 65 = NFC-e
  codForn             INT          NOT NULL,                -- emitente da nota
  chaveAcessoNfe      CHAR(44)     DEFAULT NULL,
  naturezaOperacaoNfe VARCHAR(60)  NOT NULL DEFAULT 'COMPRA',
  dataEmissaoNfe      DATE         NOT NULL,
  dataEntradaNfe      DATE         DEFAULT NULL,
  vlrProdutosNfe      DECIMAL(12,2) NOT NULL DEFAULT 0,
  vlrDescNfe          DECIMAL(12,2) NOT NULL DEFAULT 0,
  vlrFreteNfe         DECIMAL(12,2) NOT NULL DEFAULT 0,
  vlrSeguroNfe        DECIMAL(12,2) NOT NULL DEFAULT 0,
  vlrOutrasDespNfe    DECIMAL(12,2) NOT NULL DEFAULT 0,
  baseCalcIcmsNfe     DECIMAL(12,2) NOT NULL DEFAULT 0,
  vlrIcmsNfe          DECIMAL(12,2) NOT NULL DEFAULT 0,
  vlrIpiNfe           DECIMAL(12,2) NOT NULL DEFAULT 0,
  -- Total da nota calculado pelo banco a partir das parcelas do cabeçalho (IPI é "por fora").
  vlrTotalNfe         DECIMAL(12,2) AS (vlrProdutosNfe - vlrDescNfe + vlrFreteNfe + vlrSeguroNfe
                                        + vlrOutrasDespNfe + vlrIpiNfe) STORED,
  codTransp           INT          DEFAULT NULL,
  modalidadeFreteNfe  TINYINT      NOT NULL DEFAULT 9,      -- 9 = sem frete
  infoComplNfe        TEXT         DEFAULT NULL,
  dataInclusao        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (numNfe, serie, modelo, codForn),
  UNIQUE KEY uk_nfe_chave_acesso (chaveAcessoNfe),
  INDEX idx_nfe_forn (codForn),
  INDEX idx_nfe_emissao (dataEmissaoNfe),
  CONSTRAINT fk_nfe_ent_forn   FOREIGN KEY (codForn) REFERENCES fornecedores (id_fornecedor),
  CONSTRAINT fk_nfe_ent_transp FOREIGN KEY (codTransp) REFERENCES transportadores (id_transportador) ON DELETE SET NULL,
  CONSTRAINT chk_nfe_ent_numero CHECK (numNfe BETWEEN 1 AND 999999999),
  CONSTRAINT chk_nfe_ent_serie  CHECK (serie BETWEEN 0 AND 999),
  CONSTRAINT chk_nfe_ent_modelo CHECK (modelo IN ('55','65')),
  CONSTRAINT chk_nfe_ent_chave  CHECK (chaveAcessoNfe IS NULL OR chaveAcessoNfe REGEXP '^[0-9]{44}$'),
  CONSTRAINT chk_nfe_ent_valores CHECK (vlrProdutosNfe >= 0 AND vlrDescNfe >= 0 AND vlrFreteNfe >= 0
                                        AND vlrSeguroNfe >= 0 AND vlrOutrasDespNfe >= 0
                                        AND vlrIcmsNfe >= 0 AND vlrIpiNfe >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE Compras (
  idCompra      INT           NOT NULL AUTO_INCREMENT,
  dataCompra    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  statusCompra  ENUM('RASCUNHO','CONFIRMADA','CANCELADA') NOT NULL DEFAULT 'RASCUNHO',
  valorTotal    DECIMAL(12,2) NOT NULL DEFAULT 0,
  -- FK composta para a nota fiscal da compra (obrigatória)
  numNfe        INT           NOT NULL,
  serie         SMALLINT      NOT NULL,
  modelo        CHAR(2)       NOT NULL,
  codForn       INT           NOT NULL,
  -- Origem e financeiro (opcionais)
  idPedido      INT           DEFAULT NULL,   -- pedido de compra que originou o recebimento
  idCondPagto   INT           DEFAULT NULL,   -- gera as parcelas de contas_pagar
  idUsuario     INT           DEFAULT NULL,
  observacoes   TEXT          DEFAULT NULL,
  PRIMARY KEY (idCompra),
  UNIQUE KEY uk_compra_nota (numNfe, serie, modelo, codForn),
  INDEX idx_compra_status (statusCompra, dataCompra),
  INDEX idx_compra_pedido (idPedido),
  CONSTRAINT fk_compra_nota   FOREIGN KEY (numNfe, serie, modelo, codForn)
                              REFERENCES NotasFiscalEletronica (numNfe, serie, modelo, codForn),
  CONSTRAINT fk_compra_pedido FOREIGN KEY (idPedido) REFERENCES pedidos_compra (id_pedido) ON DELETE SET NULL,
  CONSTRAINT fk_compra_cond   FOREIGN KEY (idCondPagto) REFERENCES condicoes_pagamento (id_condicao_pagamento) ON DELETE RESTRICT,
  CONSTRAINT fk_compra_user   FOREIGN KEY (idUsuario) REFERENCES usuarios (id_usuario) ON DELETE SET NULL,
  CONSTRAINT chk_compra_valor CHECK (valorTotal >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ItensCompra (
  idCompra            INT           NOT NULL,
  codProd             INT           NOT NULL,
  quantidadeComprada  DECIMAL(12,3) NOT NULL,
  valorUnitario       DECIMAL(12,4) NOT NULL,
  -- Dados fiscais do item na nota
  csnsnProdNfe        VARCHAR(3)    DEFAULT NULL,   -- CSOSN (Simples Nacional)
  cfopprodNfe         CHAR(4)       DEFAULT NULL,
  -- Desconto informado POR UNIDADE; vlrDescProdNfe é o total do item (qtd x desc. unitário),
  -- que é o valor que a NF-e traz e que soma no cabeçalho da nota.
  vlrDescProdNfe      DECIMAL(12,2) NOT NULL DEFAULT 0,
  vlrDescUnitProdNfe  DECIMAL(12,4) NOT NULL DEFAULT 0,
  baseCalcIcmsProd    DECIMAL(12,2) NOT NULL DEFAULT 0,
  vlrIcmsProdNfe      DECIMAL(12,2) NOT NULL DEFAULT 0,
  vlrIpiProdNfe       DECIMAL(12,2) NOT NULL DEFAULT 0,
  AliqIcmsProdNfe     DECIMAL(5,2)  NOT NULL DEFAULT 0,
  AliqIpiProdNfe      DECIMAL(5,2)  NOT NULL DEFAULT 0,
  PRIMARY KEY (idCompra, codProd),
  INDEX idx_itcompra_prod (codProd),
  INDEX idx_itcompra_cfop (cfopprodNfe),
  CONSTRAINT fk_itcompra_compra FOREIGN KEY (idCompra) REFERENCES Compras (idCompra) ON DELETE CASCADE,
  CONSTRAINT fk_itcompra_prod   FOREIGN KEY (codProd) REFERENCES Produtos (codProd),
  CONSTRAINT fk_itcompra_cfop   FOREIGN KEY (cfopprodNfe) REFERENCES cfop (cfop),
  CONSTRAINT chk_itcompra_qtd   CHECK (quantidadeComprada > 0),
  CONSTRAINT chk_itcompra_valor CHECK (valorUnitario >= 0 AND vlrDescProdNfe >= 0 AND baseCalcIcmsProd >= 0
                                       AND vlrIcmsProdNfe >= 0 AND vlrIpiProdNfe >= 0),
  CONSTRAINT chk_itcompra_desc  CHECK (vlrDescProdNfe <= quantidadeComprada * valorUnitario),
  CONSTRAINT chk_itcompra_desc_unit CHECK (vlrDescUnitProdNfe >= 0 AND vlrDescUnitProdNfe <= valorUnitario),
  CONSTRAINT chk_itcompra_aliq  CHECK (AliqIcmsProdNfe BETWEEN 0 AND 100 AND AliqIpiProdNfe BETWEEN 0 AND 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   FINANCEIRO
--   contas_pagar (parcelas da compra)  e  contas_receber (parcelas da venda)

CREATE TABLE contas_pagar (
  id_compra          INT NOT NULL,
  numero_parcela     INT NOT NULL,
  id_forma_pagamento INT NOT NULL,
  valor              DECIMAL(12,2) NOT NULL,
  vencimento         DATE NOT NULL,
  `status`           ENUM('ABERTA','PAGA','CANCELADA') NOT NULL DEFAULT 'ABERTA',
  data_pagamento     DATE DEFAULT NULL,
  -- Soma do principal das baixas não estornadas (baixas_titulo). Saldo = valor - valor_baixado;
  -- a parcela só vira PAGA quando o saldo zera (baixa parcial fica ABERTA).
  valor_baixado      DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  data_inclusao      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_compra, numero_parcela),
  INDEX idx_status (`status`, vencimento),
  INDEX idx_forma (id_forma_pagamento),
  CONSTRAINT fk_cp_compra FOREIGN KEY (id_compra) REFERENCES Compras (idCompra),
  CONSTRAINT fk_cp_forma FOREIGN KEY (id_forma_pagamento) REFERENCES formas_pagamento (id_forma_pagamento),
  CONSTRAINT chk_cp_valor CHECK (valor > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE contas_receber (
  id_venda           INT NOT NULL,
  numero_parcela     INT NOT NULL,
  id_forma_pagamento INT NOT NULL,
  id_nfe             INT DEFAULT NULL,
  valor              DECIMAL(12,2) NOT NULL,
  vencimento         DATE NOT NULL,
  `status`           ENUM('ABERTA','RECEBIDA','CANCELADA') NOT NULL DEFAULT 'ABERTA',
  data_recebimento   DATE DEFAULT NULL,
  valor_baixado      DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  data_inclusao      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  data_alteracao     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_venda, numero_parcela),
  INDEX idx_status (`status`, vencimento),
  INDEX idx_forma (id_forma_pagamento),
  INDEX idx_nfe (id_nfe),
  CONSTRAINT fk_cr_venda FOREIGN KEY (id_venda) REFERENCES vendas (id_venda) ON DELETE CASCADE,
  CONSTRAINT fk_cr_nfe FOREIGN KEY (id_nfe) REFERENCES nfe (id_nfe) ON DELETE SET NULL,
  CONSTRAINT fk_cr_forma FOREIGN KEY (id_forma_pagamento) REFERENCES formas_pagamento (id_forma_pagamento),
  CONSTRAINT chk_cr_valor CHECK (valor > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cada pagamento/recebimento de uma parcela (total ou parcial), com os encargos.
--   valor_principal: quanto abate do saldo da parcela (inclui a parte perdoada por desconto);
--   valor_pago:      dinheiro que efetivamente entrou/saiu = principal + juros + multa - desconto.
-- Baixa não é apagada: o estorno marca estornada = TRUE (com motivo) e devolve o saldo.
CREATE TABLE baixas_titulo (
  id_baixa           INT NOT NULL AUTO_INCREMENT,
  tipo               ENUM('PAGAR','RECEBER') NOT NULL,
  id_ref             INT NOT NULL,                 -- id_compra (PAGAR) ou id_venda (RECEBER)
  numero_parcela     INT NOT NULL,
  data_baixa         DATE NOT NULL,
  valor_principal    DECIMAL(12,2) NOT NULL,
  juros              DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  multa              DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  desconto           DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  valor_pago         DECIMAL(12,2) AS (valor_principal + juros + multa - desconto) STORED,
  id_forma_pagamento INT DEFAULT NULL,
  id_usuario         INT DEFAULT NULL,
  estornada          BOOLEAN NOT NULL DEFAULT FALSE,
  data_estorno       DATETIME DEFAULT NULL,
  motivo_estorno     VARCHAR(255) DEFAULT NULL,
  data_inclusao      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_baixa),
  INDEX idx_baixa_titulo (tipo, id_ref, numero_parcela),
  INDEX idx_baixa_data (data_baixa),
  CONSTRAINT fk_baixa_forma FOREIGN KEY (id_forma_pagamento) REFERENCES formas_pagamento (id_forma_pagamento) ON DELETE RESTRICT,
  CONSTRAINT fk_baixa_user  FOREIGN KEY (id_usuario) REFERENCES usuarios (id_usuario) ON DELETE SET NULL,
  CONSTRAINT chk_baixa_valores CHECK (valor_principal > 0 AND juros >= 0 AND multa >= 0
                                      AND desconto >= 0 AND desconto <= valor_principal)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Devolução (total ou parcial) de mercadoria vendida — separada do cancelamento.
--   valor_abatido:   descontado das parcelas ainda em aberto;
--   valor_reembolso: parte já paga pelo cliente, que precisa ser devolvida a ele.
CREATE TABLE devolucoes_venda (
  id_devolucao    INT NOT NULL AUTO_INCREMENT,
  id_venda        INT NOT NULL,
  data_devolucao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  valor_total     DECIMAL(12,2) NOT NULL,
  valor_abatido   DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  valor_reembolso DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  motivo          VARCHAR(255) NOT NULL,
  id_usuario      INT DEFAULT NULL,
  PRIMARY KEY (id_devolucao),
  INDEX idx_dev_venda (id_venda),
  INDEX idx_dev_data (data_devolucao),
  CONSTRAINT fk_dev_venda FOREIGN KEY (id_venda) REFERENCES vendas (id_venda) ON DELETE CASCADE,
  CONSTRAINT fk_dev_user  FOREIGN KEY (id_usuario) REFERENCES usuarios (id_usuario) ON DELETE SET NULL,
  CONSTRAINT chk_dev_valores CHECK (valor_total > 0 AND valor_abatido >= 0 AND valor_reembolso >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE itens_devolucao_venda (
  id_devolucao   INT NOT NULL,
  num_item       INT NOT NULL,                    -- item da venda (itens_venda.num_item)
  id_produto     INT NOT NULL,
  quantidade     DECIMAL(12,3) NOT NULL,
  valor          DECIMAL(12,2) NOT NULL,          -- valor líquido proporcional do item
  custo_unitario DECIMAL(12,4) DEFAULT NULL,      -- custo da venda original (volta ao estoque por ele)
  PRIMARY KEY (id_devolucao, num_item),
  INDEX idx_itdev_prod (id_produto),
  CONSTRAINT fk_itdev_dev  FOREIGN KEY (id_devolucao) REFERENCES devolucoes_venda (id_devolucao) ON DELETE CASCADE,
  CONSTRAINT fk_itdev_prod FOREIGN KEY (id_produto) REFERENCES Produtos (codProd),
  CONSTRAINT chk_itdev_qtd CHECK (quantidade > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   ESTOQUE (KARDEX)
--   Tabela: movimentacao_estoque

CREATE TABLE movimentacao_estoque (
  id_movimento   BIGINT NOT NULL AUTO_INCREMENT,
  id_produto     INT NOT NULL,
  tipo_movimento ENUM('ENTRADA','SAIDA','AJUSTE') NOT NULL,
  origem         ENUM('COMPRA','VENDA','DEVOLUCAO','AJUSTE','INVENTARIO') NOT NULL,
  quantidade     DECIMAL(12,3) NOT NULL,
  custo_unitario DECIMAL(12,4) DEFAULT NULL,
  saldo_apos     DECIMAL(12,3) DEFAULT NULL,
  id_nfe         INT DEFAULT NULL,
  id_venda       INT DEFAULT NULL,
  id_compra      INT DEFAULT NULL,
  id_usuario     INT DEFAULT NULL,
  data_inclusao  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Ajuste manual: motivo obrigatório (PERDA, QUEBRA, VENCIMENTO, USO_INTERNO, INVENTARIO, OUTRO).
  motivo         VARCHAR(30)  DEFAULT NULL,
  observacao     VARCHAR(255) DEFAULT NULL,
  PRIMARY KEY (id_movimento),
  INDEX idx_prod_data (id_produto, data_inclusao),
  INDEX idx_origem (origem),
  INDEX idx_mov_compra (id_compra),
  CONSTRAINT fk_mov_prod FOREIGN KEY (id_produto) REFERENCES Produtos (codProd),
  CONSTRAINT fk_mov_nfe FOREIGN KEY (id_nfe) REFERENCES nfe (id_nfe) ON DELETE SET NULL,
  CONSTRAINT fk_mov_venda FOREIGN KEY (id_venda) REFERENCES vendas (id_venda) ON DELETE SET NULL,
  CONSTRAINT fk_mov_compra FOREIGN KEY (id_compra) REFERENCES Compras (idCompra) ON DELETE SET NULL,
  CONSTRAINT fk_mov_user FOREIGN KEY (id_usuario) REFERENCES usuarios (id_usuario) ON DELETE SET NULL,
  -- A direção vem de tipo_movimento; quantidade negativa numa SAIDA viraria entrada disfarçada.
  CONSTRAINT chk_mov_quantidade CHECK (quantidade > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--   AUDITORIA / LOG
--   Tabela: logs

CREATE TABLE logs (
  id            INT NOT NULL AUTO_INCREMENT,
  tipo          ENUM('ACESSO','ERRO','AUTH','AVISO') NOT NULL DEFAULT 'ACESSO',
  nivel         ENUM('INFO','WARN','ERROR') NOT NULL DEFAULT 'INFO',
  metodo        VARCHAR(10) DEFAULT NULL,
  rota          VARCHAR(255) DEFAULT NULL,
  status_code   INT DEFAULT NULL,
  duracao_ms    INT DEFAULT NULL,
  usuario       VARCHAR(100) DEFAULT NULL,
  ip            VARCHAR(45) DEFAULT NULL,
  mensagem      TEXT DEFAULT NULL,
  data_inclusao DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_tipo (tipo, nivel, data_inclusao),
  INDEX idx_usuario (usuario, data_inclusao)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;

--   AUTOMAÇÕES (TRIGGERS)

DELIMITER //

CREATE TRIGGER `trg_mov_estoque_bi` BEFORE INSERT ON movimentacao_estoque
FOR EACH ROW
BEGIN
  DECLARE v_saldo DECIMAL(12,3);
  SELECT saldo_atual INTO v_saldo FROM ProdutosEstoque WHERE codProd = NEW.id_produto FOR UPDATE;

  IF NEW.tipo_movimento = 'SAIDA' AND (v_saldo - NEW.quantidade) < 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Estoque insuficiente para a saida';
  END IF;

  SET NEW.saldo_apos = v_saldo + (CASE NEW.tipo_movimento
        WHEN 'ENTRADA' THEN NEW.quantidade
        WHEN 'SAIDA'   THEN -NEW.quantidade
        ELSE NEW.quantidade END);
END//

CREATE TRIGGER `trg_mov_estoque_ai` AFTER INSERT ON movimentacao_estoque
FOR EACH ROW
BEGIN
  DECLARE v_saldo DECIMAL(12,3);
  DECLARE v_custo DECIMAL(12,4);
  SELECT saldo_atual, custo_medio INTO v_saldo, v_custo
    FROM ProdutosEstoque WHERE codProd = NEW.id_produto;

  IF NEW.tipo_movimento = 'ENTRADA' THEN
    UPDATE ProdutosEstoque
       SET custo_medio = CASE WHEN (v_saldo + NEW.quantidade) > 0
              THEN ((v_saldo * v_custo) + (NEW.quantidade * COALESCE(NEW.custo_unitario, v_custo))) / (v_saldo + NEW.quantidade)
              ELSE v_custo END,
           saldo_atual = v_saldo + NEW.quantidade
     WHERE codProd = NEW.id_produto;
  ELSEIF NEW.tipo_movimento = 'SAIDA' THEN
    UPDATE ProdutosEstoque SET saldo_atual = v_saldo - NEW.quantidade WHERE codProd = NEW.id_produto;
  ELSE
    UPDATE ProdutosEstoque SET saldo_atual = v_saldo + NEW.quantidade WHERE codProd = NEW.id_produto;
  END IF;
END//

DELIMITER ;

--   VISÕES DE GESTÃO (VIEWS)

-- Produto "completo" (cadastro + estoque) com os nomes de coluna usados pela API e pelo
-- frontend — toda leitura de produto passa por aqui; gravações vão para as tabelas.
CREATE OR REPLACE VIEW `vw_produtos` AS
SELECT p.codProd AS id_produto, p.descProd AS produto, p.ncmShProd AS ncm, p.undProd AS unidade,
       e.codigo_barras, e.id_marca, e.id_grupo, e.peso_bruto, e.peso_liquido,
       e.preco_venda, e.custo_medio, e.saldo_atual, e.estoque_minimo, e.`status`,
       e.data_inclusao, e.data_alteracao
FROM Produtos p
JOIN ProdutosEstoque e ON e.codProd = p.codProd;

CREATE OR REPLACE VIEW `vw_estoque_repor` AS
SELECT p.codProd AS id_produto, p.descProd AS produto, e.saldo_atual, e.estoque_minimo,
       (e.estoque_minimo - e.saldo_atual) AS faltam
FROM Produtos p
JOIN ProdutosEstoque e ON e.codProd = p.codProd
WHERE e.`status` = 'ATIVO' AND e.saldo_atual <= e.estoque_minimo;

CREATE OR REPLACE VIEW `vw_receber_abertas` AS
SELECT cr.id_venda, cr.numero_parcela, c.cliente, fp.forma_pagamento,
       cr.valor, cr.vencimento,
       DATEDIFF(CURDATE(), cr.vencimento) AS dias_atraso
FROM contas_receber cr
JOIN vendas v           ON v.id_venda = cr.id_venda
JOIN clientes c         ON c.id_cliente = v.id_cliente
JOIN formas_pagamento fp ON fp.id_forma_pagamento = cr.id_forma_pagamento
WHERE cr.`status` = 'ABERTA';

CREATE OR REPLACE VIEW `vw_pagar_abertas` AS
SELECT cp.id_compra, cp.numero_parcela, c.numNfe, c.serie, f.fornecedor, fp.forma_pagamento,
       cp.valor, cp.vencimento,
       DATEDIFF(cp.vencimento, CURDATE()) AS dias_para_vencer
FROM contas_pagar cp
JOIN Compras c           ON c.idCompra = cp.id_compra
JOIN fornecedores f      ON f.id_fornecedor = c.codForn
JOIN formas_pagamento fp ON fp.id_forma_pagamento = cp.id_forma_pagamento
WHERE cp.`status` = 'ABERTA';

--   MÓDULOS ADICIONAIS (Notificações, Metas, Tokens, Orçamentos, Pedidos de Compra, Caixa)

CREATE TABLE notificacoes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tipo ENUM('ESTOQUE','FINANCEIRO','SISTEMA','VENDA') NOT NULL DEFAULT 'SISTEMA',
  titulo VARCHAR(100) NOT NULL,
  mensagem TEXT,
  lida TINYINT(1) DEFAULT 0,
  id_usuario_destino INT NULL,
  criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_notif_usuario (id_usuario_destino),
  INDEX idx_notif_lida (lida),
  CONSTRAINT fk_notif_usuario FOREIGN KEY (id_usuario_destino) REFERENCES usuarios (id_usuario) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Leitura POR USUÁRIO das notificações gerais (id_usuario_destino NULL). Antes a coluna
-- notificacoes.lida era única: o primeiro usuário que lia um aviso geral o marcava como lido
-- para todos. Notificação direcionada continua usando notificacoes.lida.
CREATE TABLE notificacoes_lidas (
  id_notificacao INT NOT NULL,
  id_usuario     INT NOT NULL,
  lida_em        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_notificacao, id_usuario),
  INDEX idx_nl_usuario (id_usuario),
  CONSTRAINT fk_nl_notificacao FOREIGN KEY (id_notificacao) REFERENCES notificacoes (id) ON DELETE CASCADE,
  CONSTRAINT fk_nl_usuario     FOREIGN KEY (id_usuario) REFERENCES usuarios (id_usuario) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE metas (
  id_meta INT AUTO_INCREMENT PRIMARY KEY,
  titulo VARCHAR(100) NOT NULL,
  tipo ENUM('FATURAMENTO','VENDAS','CLIENTES_NOVOS','ESTOQUE') NOT NULL DEFAULT 'FATURAMENTO',
  valor_meta DECIMAL(15,2) NOT NULL,
  periodo_inicio DATE NOT NULL,
  periodo_fim DATE NOT NULL,
  ativo TINYINT(1) DEFAULT 1,
  criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- token guarda o HASH SHA-256 do token de API, nunca o valor em texto puro
-- (o valor real só é mostrado uma única vez, no momento da criação).
CREATE TABLE api_tokens (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(100) NOT NULL,
  token VARCHAR(64) NOT NULL UNIQUE,
  escopo ENUM('LEITURA','ESCRITA','TOTAL') DEFAULT 'LEITURA',
  id_usuario INT NULL,
  ativo TINYINT(1) DEFAULT 1,
  ultimo_uso DATETIME NULL,
  expira_em DATE NULL,
  criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_token (token),
  CONSTRAINT fk_token_usuario FOREIGN KEY (id_usuario) REFERENCES usuarios (id_usuario) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE orcamentos (
  id_orcamento INT AUTO_INCREMENT PRIMARY KEY,
  numero INT NOT NULL,
  id_cliente INT NOT NULL,
  id_funcionario INT NULL,
  validade DATE NULL,
  status ENUM('ABERTO','APROVADO','RECUSADO','CONVERTIDO','EXPIRADO') DEFAULT 'ABERTO',
  valor_bruto DECIMAL(15,2) DEFAULT 0,
  valor_desconto DECIMAL(15,2) DEFAULT 0,
  valor_total DECIMAL(15,2) DEFAULT 0,
  observacoes TEXT,
  id_venda INT NULL,
  criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_numero (numero),
  INDEX idx_orc_cliente (id_cliente),
  INDEX idx_orc_status (status),
  CONSTRAINT fk_orc_cliente FOREIGN KEY (id_cliente) REFERENCES clientes (id_cliente) ON DELETE RESTRICT,
  CONSTRAINT fk_orc_func    FOREIGN KEY (id_funcionario) REFERENCES funcionarios (id_funcionario) ON DELETE SET NULL,
  CONSTRAINT fk_orc_venda   FOREIGN KEY (id_venda) REFERENCES vendas (id_venda) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE itens_orcamento (
  id INT AUTO_INCREMENT PRIMARY KEY,
  id_orcamento INT NOT NULL,
  num_item INT NOT NULL,
  id_produto INT NOT NULL,
  quantidade DECIMAL(10,3) NOT NULL DEFAULT 1,
  preco_unitario DECIMAL(15,2) NOT NULL DEFAULT 0,
  valor_desconto DECIMAL(15,2) DEFAULT 0,
  valor_total DECIMAL(15,2) AS ((quantidade * preco_unitario) - COALESCE(valor_desconto, 0)) STORED,
  CONSTRAINT fk_io_orcamento FOREIGN KEY (id_orcamento) REFERENCES orcamentos (id_orcamento) ON DELETE CASCADE,
  CONSTRAINT fk_io_produto   FOREIGN KEY (id_produto) REFERENCES Produtos (codProd) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pedidos_compra (
  id_pedido INT AUTO_INCREMENT PRIMARY KEY,
  numero INT NOT NULL,
  id_fornecedor INT NOT NULL,
  id_funcionario INT NULL,
  id_condicao_pagamento INT NULL,
  data_prevista DATE NULL,
  status ENUM('RASCUNHO','ENVIADO','PARCIAL','RECEBIDO','CANCELADO') DEFAULT 'RASCUNHO',
  valor_total DECIMAL(15,2) DEFAULT 0,
  observacoes TEXT,
  criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_pc_numero (numero),
  INDEX idx_pc_fornecedor (id_fornecedor),
  INDEX idx_pc_status (status),
  CONSTRAINT fk_pc_fornecedor FOREIGN KEY (id_fornecedor) REFERENCES fornecedores (id_fornecedor) ON DELETE RESTRICT,
  CONSTRAINT fk_pc_func       FOREIGN KEY (id_funcionario) REFERENCES funcionarios (id_funcionario) ON DELETE SET NULL,
  CONSTRAINT fk_pc_cond       FOREIGN KEY (id_condicao_pagamento) REFERENCES condicoes_pagamento (id_condicao_pagamento) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE itens_pedido_compra (
  id INT AUTO_INCREMENT PRIMARY KEY,
  id_pedido INT NOT NULL,
  num_item INT NOT NULL,
  id_produto INT NOT NULL,
  quantidade DECIMAL(10,3) NOT NULL DEFAULT 1,
  preco_unitario DECIMAL(15,2) NOT NULL DEFAULT 0,
  qtd_recebida DECIMAL(10,3) DEFAULT 0,
  valor_total DECIMAL(15,2) AS (quantidade * preco_unitario) STORED,
  CONSTRAINT fk_ipc_pedido  FOREIGN KEY (id_pedido) REFERENCES pedidos_compra (id_pedido) ON DELETE CASCADE,
  CONSTRAINT fk_ipc_produto FOREIGN KEY (id_produto) REFERENCES Produtos (codProd) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- Contador atômico usado para gerar o próximo "numero" de orçamento/pedido de compra/
-- NF-e de saída dentro da transação (UPDATE trava a linha até o commit), evitando
-- que duas requisições concorrentes recebam o mesmo número.
CREATE TABLE contadores (
  nome VARCHAR(40) PRIMARY KEY,
  valor INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO contadores (nome, valor) VALUES
  ('orcamento', 0), ('pedido_compra', 0), ('nfe_saida', 0);

-- Auditoria campo-a-campo (valor antigo → novo) para entidades sensíveis (usuários, produtos).
-- Complementa `logs`, que só registra "método+rota+status" sem o que de fato mudou.
-- SEM FK de propósito: trilha de auditoria precisa sobreviver à exclusão do usuário/registro
-- (é justamente a exclusão que ela documenta) e manter o id original.
CREATE TABLE auditoria (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  entidade VARCHAR(40) NOT NULL,
  id_registro INT NOT NULL,
  campo VARCHAR(60) NOT NULL,
  valor_antigo TEXT NULL,
  valor_novo TEXT NULL,
  id_usuario INT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Justificativa exigida em estornos, cancelamentos, ajustes e baixas; e de onde partiu.
  motivo VARCHAR(255) NULL,
  ip VARCHAR(45) NULL,
  INDEX idx_aud_entidade (entidade, id_registro),
  INDEX idx_aud_data (criado_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DELIMITER //

-- Trilha de auditoria é só de inclusão: nem a aplicação nem um usuário com acesso ao banco
-- consegue alterar ou apagar um registro sem antes remover estas triggers (o que fica no log
-- do próprio MySQL).
-- Kardex imutável: saldo_atual é mantido só pelas triggers de INSERT; alterar ou apagar um
-- movimento descasaria o saldo do histórico sem ninguém perceber. Correção = novo movimento.
CREATE TRIGGER `trg_mov_estoque_bu` BEFORE UPDATE ON movimentacao_estoque
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Movimento de estoque nao pode ser alterado - lance um ajuste';
END//

CREATE TRIGGER `trg_mov_estoque_bd` BEFORE DELETE ON movimentacao_estoque
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Movimento de estoque nao pode ser apagado - lance um ajuste';
END//

CREATE TRIGGER `trg_auditoria_bu` BEFORE UPDATE ON auditoria
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A trilha de auditoria nao pode ser alterada';
END//

CREATE TRIGGER `trg_auditoria_bd` BEFORE DELETE ON auditoria
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A trilha de auditoria nao pode ser apagada';
END//

DELIMITER ;

--   CAIXA
--   Tabelas: caixas (sessões de caixa), caixa_movimentos (entradas/saídas da sessão)

CREATE TABLE caixas (
  id_caixa INT AUTO_INCREMENT PRIMARY KEY,
  id_usuario_abertura INT NULL,
  id_usuario_fechamento INT NULL,
  valor_inicial DECIMAL(15,2) NOT NULL DEFAULT 0,
  valor_atual DECIMAL(15,2) NOT NULL DEFAULT 0,
  -- Conferência do fechamento: valor contado fisicamente vs. valor_atual esperado
  -- pelo sistema — diferenca = valor_contado - valor_atual (sobra positiva, falta negativa).
  valor_contado DECIMAL(15,2) NULL,
  diferenca DECIMAL(15,2) NULL,
  status ENUM('ABERTO','FECHADO') NOT NULL DEFAULT 'ABERTO',
  observacoes TEXT NULL,
  data_abertura DATETIME DEFAULT CURRENT_TIMESTAMP,
  data_fechamento DATETIME NULL,
  INDEX idx_caixas_status (status),
  INDEX idx_caixas_data_abertura (data_abertura),
  CONSTRAINT fk_caixa_user_abertura   FOREIGN KEY (id_usuario_abertura) REFERENCES usuarios (id_usuario) ON DELETE SET NULL,
  CONSTRAINT fk_caixa_user_fechamento FOREIGN KEY (id_usuario_fechamento) REFERENCES usuarios (id_usuario) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE caixa_movimentos (
  id_movimento INT AUTO_INCREMENT PRIMARY KEY,
  id_caixa INT NOT NULL,
  tipo ENUM('ENTRADA','SAIDA') NOT NULL,
  descricao VARCHAR(255) NULL,
  valor DECIMAL(15,2) NOT NULL DEFAULT 0,
  id_forma_pagamento INT NULL,
  id_venda INT NULL,
  id_usuario INT NULL,
  criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_caixa_movimentos_caixa (id_caixa),
  INDEX idx_caixa_movimentos_data (criado_em),
  CONSTRAINT fk_cm_caixa FOREIGN KEY (id_caixa) REFERENCES caixas (id_caixa) ON DELETE CASCADE,
  CONSTRAINT fk_cm_forma FOREIGN KEY (id_forma_pagamento) REFERENCES formas_pagamento (id_forma_pagamento) ON DELETE SET NULL,
  CONSTRAINT fk_cm_venda FOREIGN KEY (id_venda) REFERENCES vendas (id_venda) ON DELETE SET NULL,
  CONSTRAINT fk_cm_user  FOREIGN KEY (id_usuario) REFERENCES usuarios (id_usuario) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ═══════════════════════════════════════════════════════════════════════════════
-- DADOS INICIAIS (SEED)
-- ═══════════════════════════════════════════════════════════════════════════════

-- País: Brasil
INSERT INTO paises (pais, sigla, ddi, moeda, nacionalidade, codigo_ibge) VALUES
  ('Brasil', 'BRA', '55', 'BRL', 'Brasileiro(a)', 76);

-- Estados brasileiros (27 estados + DF)
INSERT INTO estados (estado, uf, codigo_ibge, id_pais) VALUES
  ('Acre',                'AC', '12', 1),
  ('Alagoas',             'AL', '27', 1),
  ('Amapá',               'AP', '16', 1),
  ('Amazonas',            'AM', '13', 1),
  ('Bahia',               'BA', '29', 1),
  ('Ceará',               'CE', '23', 1),
  ('Distrito Federal',    'DF', '53', 1),
  ('Espírito Santo',      'ES', '32', 1),
  ('Goiás',               'GO', '52', 1),
  ('Maranhão',            'MA', '21', 1),
  ('Mato Grosso',         'MT', '51', 1),
  ('Mato Grosso do Sul',  'MS', '50', 1),
  ('Minas Gerais',        'MG', '31', 1),
  ('Pará',                'PA', '15', 1),
  ('Paraíba',             'PB', '25', 1),
  ('Paraná',              'PR', '41', 1),
  ('Pernambuco',          'PE', '26', 1),
  ('Piauí',               'PI', '22', 1),
  ('Rio de Janeiro',      'RJ', '33', 1),
  ('Rio Grande do Norte', 'RN', '24', 1),
  ('Rio Grande do Sul',   'RS', '43', 1),
  ('Rondônia',            'RO', '11', 1),
  ('Roraima',             'RR', '14', 1),
  ('Santa Catarina',      'SC', '42', 1),
  ('São Paulo',           'SP', '35', 1),
  ('Sergipe',             'SE', '28', 1),
  ('Tocantins',           'TO', '17', 1);

-- Capitais e principais cidades por estado
-- Acre (AC)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Rio Branco',   '1200401', '68', id_estado FROM estados WHERE uf = 'AC';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Cruzeiro do Sul', '1200203', '68', id_estado FROM estados WHERE uf = 'AC';

-- Alagoas (AL)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Maceió',       '2704302', '82', id_estado FROM estados WHERE uf = 'AL';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Arapiraca',    '2700300', '82', id_estado FROM estados WHERE uf = 'AL';

-- Amapá (AP)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Macapá',       '1600303', '96', id_estado FROM estados WHERE uf = 'AP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santana',      '1600600', '96', id_estado FROM estados WHERE uf = 'AP';

-- Amazonas (AM)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Manaus',       '1302603', '92', id_estado FROM estados WHERE uf = 'AM';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Parintins',    '1303403', '92', id_estado FROM estados WHERE uf = 'AM';

-- Bahia (BA)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Salvador',     '2927408', '71', id_estado FROM estados WHERE uf = 'BA';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Feira de Santana', '2910057', '75', id_estado FROM estados WHERE uf = 'BA';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Vitória da Conquista', '2933307', '77', id_estado FROM estados WHERE uf = 'BA';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Camaçari',     '2905701', '71', id_estado FROM estados WHERE uf = 'BA';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Itabuna',      '2914802', '73', id_estado FROM estados WHERE uf = 'BA';

-- Ceará (CE)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Fortaleza',    '2304400', '85', id_estado FROM estados WHERE uf = 'CE';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Caucaia',      '2303709', '85', id_estado FROM estados WHERE uf = 'CE';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Juazeiro do Norte', '2307304', '88', id_estado FROM estados WHERE uf = 'CE';

-- Distrito Federal (DF)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Brasília',     '5300108', '61', id_estado FROM estados WHERE uf = 'DF';

-- Espírito Santo (ES)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Vitória',      '3205309', '27', id_estado FROM estados WHERE uf = 'ES';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Serra',        '3205002', '27', id_estado FROM estados WHERE uf = 'ES';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Vila Velha',   '3205200', '27', id_estado FROM estados WHERE uf = 'ES';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Cariacica',    '3201308', '27', id_estado FROM estados WHERE uf = 'ES';

-- Goiás (GO)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Goiânia',      '5208707', '62', id_estado FROM estados WHERE uf = 'GO';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Aparecida de Goiânia', '5201405', '62', id_estado FROM estados WHERE uf = 'GO';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Anápolis',     '5201108', '62', id_estado FROM estados WHERE uf = 'GO';

-- Maranhão (MA)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Luís',     '2111300', '98', id_estado FROM estados WHERE uf = 'MA';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Imperatriz',   '2105302', '99', id_estado FROM estados WHERE uf = 'MA';

-- Mato Grosso (MT)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Cuiabá',       '5103403', '65', id_estado FROM estados WHERE uf = 'MT';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Várzea Grande','5108402', '65', id_estado FROM estados WHERE uf = 'MT';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Rondonópolis', '5107602', '66', id_estado FROM estados WHERE uf = 'MT';

-- Mato Grosso do Sul (MS)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Campo Grande', '5002704', '67', id_estado FROM estados WHERE uf = 'MS';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Dourados',     '5003702', '67', id_estado FROM estados WHERE uf = 'MS';

-- Minas Gerais (MG)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Belo Horizonte', '3106200', '31', id_estado FROM estados WHERE uf = 'MG';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Uberlândia',   '3170206', '34', id_estado FROM estados WHERE uf = 'MG';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Contagem',     '3118601', '31', id_estado FROM estados WHERE uf = 'MG';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Juiz de Fora', '3136702', '32', id_estado FROM estados WHERE uf = 'MG';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Betim',        '3106705', '31', id_estado FROM estados WHERE uf = 'MG';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Montes Claros','3143302', '38', id_estado FROM estados WHERE uf = 'MG';

-- Pará (PA)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Belém',        '1501402', '91', id_estado FROM estados WHERE uf = 'PA';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Ananindeua',   '1500800', '91', id_estado FROM estados WHERE uf = 'PA';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santarém',     '1506807', '93', id_estado FROM estados WHERE uf = 'PA';

-- Paraíba (PB)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'João Pessoa',  '2507507', '83', id_estado FROM estados WHERE uf = 'PB';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Campina Grande','2504009', '83', id_estado FROM estados WHERE uf = 'PB';

-- Paraná (PR)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Curitiba',     '4106902', '41', id_estado FROM estados WHERE uf = 'PR';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Londrina',     '4113700', '43', id_estado FROM estados WHERE uf = 'PR';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Maringá',      '4115200', '44', id_estado FROM estados WHERE uf = 'PR';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Ponta Grossa', '4119905', '42', id_estado FROM estados WHERE uf = 'PR';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Cascavel',     '4104808', '45', id_estado FROM estados WHERE uf = 'PR';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São José dos Pinhais', '4125506', '41', id_estado FROM estados WHERE uf = 'PR';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Foz do Iguaçu','4108304', '45', id_estado FROM estados WHERE uf = 'PR';

-- Pernambuco (PE)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Recife',       '2611606', '81', id_estado FROM estados WHERE uf = 'PE';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Caruaru',      '2604106', '81', id_estado FROM estados WHERE uf = 'PE';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Olinda',       '2609600', '81', id_estado FROM estados WHERE uf = 'PE';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Petrolina',    '2611101', '87', id_estado FROM estados WHERE uf = 'PE';

-- Piauí (PI)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Teresina',     '2211001', '86', id_estado FROM estados WHERE uf = 'PI';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Parnaíba',     '2207702', '86', id_estado FROM estados WHERE uf = 'PI';

-- Rio de Janeiro (RJ)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Rio de Janeiro','3304557', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Gonçalo',  '3304904', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Duque de Caxias', '3301702', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Nova Iguaçu',  '3303500', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Niterói',      '3303302', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Belford Roxo', '3300456', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Campos dos Goytacazes', '3301009', '22', id_estado FROM estados WHERE uf = 'RJ';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Petrópolis',   '3303906', '24', id_estado FROM estados WHERE uf = 'RJ';

-- Rio Grande do Norte (RN)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Natal',        '2408102', '84', id_estado FROM estados WHERE uf = 'RN';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Mossoró',      '2408003', '84', id_estado FROM estados WHERE uf = 'RN';

-- Rio Grande do Sul (RS)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Porto Alegre', '4314902', '51', id_estado FROM estados WHERE uf = 'RS';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Caxias do Sul','4305108', '54', id_estado FROM estados WHERE uf = 'RS';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Canoas',       '4304606', '51', id_estado FROM estados WHERE uf = 'RS';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Pelotas',      '4314407', '53', id_estado FROM estados WHERE uf = 'RS';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santa Maria',  '4316907', '55', id_estado FROM estados WHERE uf = 'RS';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Novo Hamburgo','4313300', '51', id_estado FROM estados WHERE uf = 'RS';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Leopoldo', '4318705', '51', id_estado FROM estados WHERE uf = 'RS';

-- Rondônia (RO)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Porto Velho',  '1100205', '69', id_estado FROM estados WHERE uf = 'RO';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Ji-Paraná',    '1100122', '69', id_estado FROM estados WHERE uf = 'RO';

-- Roraima (RR)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Boa Vista',    '1400100', '95', id_estado FROM estados WHERE uf = 'RR';

-- Santa Catarina (SC)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Florianópolis','4205407', '48', id_estado FROM estados WHERE uf = 'SC';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Joinville',    '4209102', '47', id_estado FROM estados WHERE uf = 'SC';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Blumenau',     '4202404', '47', id_estado FROM estados WHERE uf = 'SC';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São José',     '4216602', '48', id_estado FROM estados WHERE uf = 'SC';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Criciúma',     '4204608', '48', id_estado FROM estados WHERE uf = 'SC';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Chapecó',      '4204202', '49', id_estado FROM estados WHERE uf = 'SC';

-- São Paulo (SP)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Paulo',    '3550308', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Guarulhos',    '3518800', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Campinas',     '3509502', '19', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Bernardo do Campo', '3548807', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santo André',  '3547809', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Osasco',       '3534401', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Sorocaba',     '3552205', '15', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Ribeirão Preto','3543402', '16', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santos',       '3548500', '13', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Mauá',         '3529401', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São José dos Campos', '3549904', '12', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Mogi das Cruzes', '3530607', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Diadema',      '3513801', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Jundiaí',      '3525904', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Piracicaba',   '3538709', '19', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Barueri',      '3505708', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Franca',       '3516200', '16', id_estado FROM estados WHERE uf = 'SP';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Limeira',      '3526902', '19', id_estado FROM estados WHERE uf = 'SP';

-- Sergipe (SE)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Aracaju',      '2800308', '79', id_estado FROM estados WHERE uf = 'SE';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Nossa Senhora do Socorro', '2804805', '79', id_estado FROM estados WHERE uf = 'SE';

-- Tocantins (TO)
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Palmas',       '1721000', '63', id_estado FROM estados WHERE uf = 'TO';
INSERT INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Araguaína',    '1702109', '63', id_estado FROM estados WHERE uf = 'TO';

-- Cargos padrão
INSERT INTO cargos (cargo, descricao) VALUES
  ('Gerente Geral',          'Responsável pela gestão geral da empresa'),
  ('Supervisor',             'Supervisão de equipes e processos'),
  ('Vendedor',               'Atendimento ao cliente e realização de vendas'),
  ('Atendente',              'Atendimento ao público e suporte'),
  ('Estoquista',             'Controle e organização do estoque'),
  ('Auxiliar de Estoque',    'Apoio nas atividades de estoque'),
  ('Financeiro',             'Atividades do setor financeiro'),
  ('Auxiliar Financeiro',    'Apoio nas atividades financeiras'),
  ('Comprador',              'Setor de compras e negociação com fornecedores'),
  ('Assistente Administrativo', 'Suporte administrativo geral'),
  ('Operador de Caixa',      'Operação de caixa e recebimento'),
  ('Motorista',              'Transporte e logística'),
  ('Técnico',                'Atividades técnicas especializadas'),
  ('Analista',               'Análise e planejamento'),
  ('Coordenador',            'Coordenação de equipes e projetos'),
  ('Diretor',                'Direção e tomada de decisão estratégica');

-- Unidades de medida — Produtos.undProd tem FK para esta tabela, então sem estas linhas
-- nenhum produto pode ser cadastrado. O formulário de produto lista o que estiver aqui.
INSERT INTO unidades_medida (sigla, descricao) VALUES
  ('UN', 'Unidade'), ('PC', 'Peça'), ('CX', 'Caixa'), ('PCT', 'Pacote'), ('DZ', 'Dúzia'),
  ('KG', 'Quilograma'), ('G', 'Grama'), ('LT', 'Litro'), ('ML', 'Mililitro'),
  ('MT', 'Metro'), ('M2', 'Metro quadrado');

-- CFOPs mais usados em compras (entrada: 1xxx estadual, 2xxx interestadual) e vendas (saída)
INSERT INTO cfop (cfop, descricao, tipo) VALUES
  ('1101', 'Compra para industrialização ou produção rural', 'ENTRADA'),
  ('1102', 'Compra para comercialização', 'ENTRADA'),
  ('1403', 'Compra para comercialização em operação com mercadoria sujeita ao regime de substituição tributária', 'ENTRADA'),
  ('1556', 'Compra de material para uso ou consumo', 'ENTRADA'),
  ('2101', 'Compra para industrialização ou produção rural', 'ENTRADA'),
  ('2102', 'Compra para comercialização', 'ENTRADA'),
  ('2403', 'Compra para comercialização em operação com mercadoria sujeita ao regime de substituição tributária', 'ENTRADA'),
  ('2556', 'Compra de material para uso ou consumo', 'ENTRADA'),
  ('5101', 'Venda de produção do estabelecimento', 'SAIDA'),
  ('5102', 'Venda de mercadoria adquirida ou recebida de terceiros', 'SAIDA'),
  ('5405', 'Venda de mercadoria adquirida ou recebida de terceiros em operação com mercadoria sujeita ao regime de substituição tributária, na condição de contribuinte substituído', 'SAIDA'),
  ('6101', 'Venda de produção do estabelecimento', 'SAIDA'),
  ('6102', 'Venda de mercadoria adquirida ou recebida de terceiros', 'SAIDA');
