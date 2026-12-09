-- ═══════════════════════════════════════════════════════════════════════════════
-- SEED: Dados iniciais para bd_kaneko_completo
-- Execute este arquivo se o banco já existe e as tabelas estiverem vazias.
-- Usa INSERT IGNORE — seguro para rodar em banco com dados existentes.
-- Compatível com MySQL 5.7+
-- ═══════════════════════════════════════════════════════════════════════════════

USE bd_kaneko_completo;
SET FOREIGN_KEY_CHECKS = 0;

-- País Brasil
INSERT IGNORE INTO paises (pais, sigla, ddi, moeda, nacionalidade, codigo_ibge) VALUES
  ('Brasil', 'BRA', '55', 'BRL', 'Brasileiro(a)', 76);

-- Estados brasileiros
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Acre',                'AC', '12', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Alagoas',             'AL', '27', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Amapá',               'AP', '16', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Amazonas',            'AM', '13', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Bahia',               'BA', '29', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Ceará',               'CE', '23', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Distrito Federal',    'DF', '53', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Espírito Santo',      'ES', '32', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Goiás',               'GO', '52', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Maranhão',            'MA', '21', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Mato Grosso',         'MT', '51', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Mato Grosso do Sul',  'MS', '50', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Minas Gerais',        'MG', '31', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Pará',                'PA', '15', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Paraíba',             'PB', '25', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Paraná',              'PR', '41', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Pernambuco',          'PE', '26', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Piauí',               'PI', '22', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Rio de Janeiro',      'RJ', '33', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Rio Grande do Norte', 'RN', '24', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Rio Grande do Sul',   'RS', '43', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Rondônia',            'RO', '11', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Roraima',             'RR', '14', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Santa Catarina',      'SC', '42', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'São Paulo',           'SP', '35', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Sergipe',             'SE', '28', id_pais FROM paises WHERE sigla = 'BRA';
INSERT IGNORE INTO estados (estado, uf, codigo_ibge, id_pais) SELECT 'Tocantins',           'TO', '17', id_pais FROM paises WHERE sigla = 'BRA';

-- Cidades por estado (capitais + principais)
-- AC
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Rio Branco',            '1200401', '68', id_estado FROM estados WHERE uf = 'AC';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Cruzeiro do Sul',       '1200203', '68', id_estado FROM estados WHERE uf = 'AC';
-- AL
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Maceió',                '2704302', '82', id_estado FROM estados WHERE uf = 'AL';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Arapiraca',             '2700300', '82', id_estado FROM estados WHERE uf = 'AL';
-- AP
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Macapá',                '1600303', '96', id_estado FROM estados WHERE uf = 'AP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santana',               '1600600', '96', id_estado FROM estados WHERE uf = 'AP';
-- AM
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Manaus',                '1302603', '92', id_estado FROM estados WHERE uf = 'AM';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Parintins',             '1303403', '92', id_estado FROM estados WHERE uf = 'AM';
-- BA
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Salvador',              '2927408', '71', id_estado FROM estados WHERE uf = 'BA';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Feira de Santana',      '2910057', '75', id_estado FROM estados WHERE uf = 'BA';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Vitória da Conquista',  '2933307', '77', id_estado FROM estados WHERE uf = 'BA';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Camaçari',              '2905701', '71', id_estado FROM estados WHERE uf = 'BA';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Itabuna',               '2914802', '73', id_estado FROM estados WHERE uf = 'BA';
-- CE
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Fortaleza',             '2304400', '85', id_estado FROM estados WHERE uf = 'CE';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Caucaia',               '2303709', '85', id_estado FROM estados WHERE uf = 'CE';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Juazeiro do Norte',     '2307304', '88', id_estado FROM estados WHERE uf = 'CE';
-- DF
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Brasília',              '5300108', '61', id_estado FROM estados WHERE uf = 'DF';
-- ES
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Vitória',               '3205309', '27', id_estado FROM estados WHERE uf = 'ES';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Serra',                 '3205002', '27', id_estado FROM estados WHERE uf = 'ES';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Vila Velha',            '3205200', '27', id_estado FROM estados WHERE uf = 'ES';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Cariacica',             '3201308', '27', id_estado FROM estados WHERE uf = 'ES';
-- GO
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Goiânia',               '5208707', '62', id_estado FROM estados WHERE uf = 'GO';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Aparecida de Goiânia',  '5201405', '62', id_estado FROM estados WHERE uf = 'GO';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Anápolis',              '5201108', '62', id_estado FROM estados WHERE uf = 'GO';
-- MA
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Luís',              '2111300', '98', id_estado FROM estados WHERE uf = 'MA';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Imperatriz',            '2105302', '99', id_estado FROM estados WHERE uf = 'MA';
-- MT
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Cuiabá',                '5103403', '65', id_estado FROM estados WHERE uf = 'MT';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Várzea Grande',         '5108402', '65', id_estado FROM estados WHERE uf = 'MT';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Rondonópolis',          '5107602', '66', id_estado FROM estados WHERE uf = 'MT';
-- MS
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Campo Grande',          '5002704', '67', id_estado FROM estados WHERE uf = 'MS';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Dourados',              '5003702', '67', id_estado FROM estados WHERE uf = 'MS';
-- MG
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Belo Horizonte',        '3106200', '31', id_estado FROM estados WHERE uf = 'MG';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Uberlândia',            '3170206', '34', id_estado FROM estados WHERE uf = 'MG';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Contagem',              '3118601', '31', id_estado FROM estados WHERE uf = 'MG';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Juiz de Fora',          '3136702', '32', id_estado FROM estados WHERE uf = 'MG';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Betim',                 '3106705', '31', id_estado FROM estados WHERE uf = 'MG';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Montes Claros',         '3143302', '38', id_estado FROM estados WHERE uf = 'MG';
-- PA
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Belém',                 '1501402', '91', id_estado FROM estados WHERE uf = 'PA';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Ananindeua',            '1500800', '91', id_estado FROM estados WHERE uf = 'PA';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santarém',              '1506807', '93', id_estado FROM estados WHERE uf = 'PA';
-- PB
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'João Pessoa',           '2507507', '83', id_estado FROM estados WHERE uf = 'PB';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Campina Grande',        '2504009', '83', id_estado FROM estados WHERE uf = 'PB';
-- PR
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Curitiba',              '4106902', '41', id_estado FROM estados WHERE uf = 'PR';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Londrina',              '4113700', '43', id_estado FROM estados WHERE uf = 'PR';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Maringá',               '4115200', '44', id_estado FROM estados WHERE uf = 'PR';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Ponta Grossa',          '4119905', '42', id_estado FROM estados WHERE uf = 'PR';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Cascavel',              '4104808', '45', id_estado FROM estados WHERE uf = 'PR';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São José dos Pinhais',  '4125506', '41', id_estado FROM estados WHERE uf = 'PR';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Foz do Iguaçu',         '4108304', '45', id_estado FROM estados WHERE uf = 'PR';
-- PE
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Recife',                '2611606', '81', id_estado FROM estados WHERE uf = 'PE';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Caruaru',               '2604106', '81', id_estado FROM estados WHERE uf = 'PE';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Olinda',                '2609600', '81', id_estado FROM estados WHERE uf = 'PE';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Petrolina',             '2611101', '87', id_estado FROM estados WHERE uf = 'PE';
-- PI
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Teresina',              '2211001', '86', id_estado FROM estados WHERE uf = 'PI';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Parnaíba',              '2207702', '86', id_estado FROM estados WHERE uf = 'PI';
-- RJ
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Rio de Janeiro',        '3304557', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Gonçalo',           '3304904', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Duque de Caxias',       '3301702', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Nova Iguaçu',           '3303500', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Niterói',               '3303302', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Belford Roxo',          '3300456', '21', id_estado FROM estados WHERE uf = 'RJ';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Campos dos Goytacazes', '3301009', '22', id_estado FROM estados WHERE uf = 'RJ';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Petrópolis',            '3303906', '24', id_estado FROM estados WHERE uf = 'RJ';
-- RN
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Natal',                 '2408102', '84', id_estado FROM estados WHERE uf = 'RN';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Mossoró',               '2408003', '84', id_estado FROM estados WHERE uf = 'RN';
-- RS
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Porto Alegre',          '4314902', '51', id_estado FROM estados WHERE uf = 'RS';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Caxias do Sul',         '4305108', '54', id_estado FROM estados WHERE uf = 'RS';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Canoas',                '4304606', '51', id_estado FROM estados WHERE uf = 'RS';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Pelotas',               '4314407', '53', id_estado FROM estados WHERE uf = 'RS';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santa Maria',           '4316907', '55', id_estado FROM estados WHERE uf = 'RS';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Novo Hamburgo',         '4313300', '51', id_estado FROM estados WHERE uf = 'RS';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Leopoldo',          '4318705', '51', id_estado FROM estados WHERE uf = 'RS';
-- RO
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Porto Velho',           '1100205', '69', id_estado FROM estados WHERE uf = 'RO';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Ji-Paraná',             '1100122', '69', id_estado FROM estados WHERE uf = 'RO';
-- RR
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Boa Vista',             '1400100', '95', id_estado FROM estados WHERE uf = 'RR';
-- SC
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Florianópolis',         '4205407', '48', id_estado FROM estados WHERE uf = 'SC';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Joinville',             '4209102', '47', id_estado FROM estados WHERE uf = 'SC';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Blumenau',              '4202404', '47', id_estado FROM estados WHERE uf = 'SC';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São José',              '4216602', '48', id_estado FROM estados WHERE uf = 'SC';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Criciúma',              '4204608', '48', id_estado FROM estados WHERE uf = 'SC';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Chapecó',               '4204202', '49', id_estado FROM estados WHERE uf = 'SC';
-- SP
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Paulo',             '3550308', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Guarulhos',             '3518800', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Campinas',              '3509502', '19', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São Bernardo do Campo', '3548807', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santo André',           '3547809', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Osasco',                '3534401', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Sorocaba',              '3552205', '15', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Ribeirão Preto',        '3543402', '16', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Santos',                '3548500', '13', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Mauá',                  '3529401', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'São José dos Campos',   '3549904', '12', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Mogi das Cruzes',       '3530607', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Diadema',               '3513801', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Jundiaí',               '3525904', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Piracicaba',            '3538709', '19', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Barueri',               '3505708', '11', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Franca',                '3516200', '16', id_estado FROM estados WHERE uf = 'SP';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Limeira',               '3526902', '19', id_estado FROM estados WHERE uf = 'SP';
-- SE
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Aracaju',               '2800308', '79', id_estado FROM estados WHERE uf = 'SE';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Nossa Senhora do Socorro', '2804805', '79', id_estado FROM estados WHERE uf = 'SE';
-- TO
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Palmas',                '1721000', '63', id_estado FROM estados WHERE uf = 'TO';
INSERT IGNORE INTO cidades (cidade, codigo_ibge, ddd, id_estado) SELECT 'Araguaína',             '1702109', '63', id_estado FROM estados WHERE uf = 'TO';

-- Cargos padrão
INSERT IGNORE INTO cargos (cargo, descricao) VALUES
  ('Gerente Geral',             'Responsável pela gestão geral da empresa'),
  ('Supervisor',                'Supervisão de equipes e processos'),
  ('Vendedor',                  'Atendimento ao cliente e realização de vendas'),
  ('Atendente',                 'Atendimento ao público e suporte'),
  ('Estoquista',                'Controle e organização do estoque'),
  ('Auxiliar de Estoque',       'Apoio nas atividades de estoque'),
  ('Financeiro',                'Atividades do setor financeiro'),
  ('Auxiliar Financeiro',       'Apoio nas atividades financeiras'),
  ('Comprador',                 'Setor de compras e negociação com fornecedores'),
  ('Assistente Administrativo', 'Suporte administrativo geral'),
  ('Operador de Caixa',         'Operação de caixa e recebimento'),
  ('Motorista',                 'Transporte e logística'),
  ('Técnico',                   'Atividades técnicas especializadas'),
  ('Analista',                  'Análise e planejamento'),
  ('Coordenador',               'Coordenação de equipes e projetos'),
  ('Diretor',                   'Direção e tomada de decisão estratégica');

-- Unidades de medida — Produtos.undProd tem FK para esta tabela, então sem estas linhas
-- nenhum produto pode ser cadastrado. O formulário de produto lista o que estiver aqui.
INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES
  ('UN', 'Unidade'), ('PC', 'Peça'), ('CX', 'Caixa'), ('PCT', 'Pacote'), ('DZ', 'Dúzia'),
  ('KG', 'Quilograma'), ('G', 'Grama'), ('LT', 'Litro'), ('ML', 'Mililitro'),
  ('MT', 'Metro'), ('M2', 'Metro quadrado');

-- CFOPs mais usados em compras (entrada: 1xxx estadual, 2xxx interestadual) e vendas (saída)
INSERT IGNORE INTO cfop (cfop, descricao, tipo) VALUES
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

SET FOREIGN_KEY_CHECKS = 1;

SELECT 'Seed concluído!' AS status,
       (SELECT COUNT(*) FROM paises)   AS paises,
       (SELECT COUNT(*) FROM estados)  AS estados,
       (SELECT COUNT(*) FROM cidades)  AS cidades,
       (SELECT COUNT(*) FROM cargos)   AS cargos;
