'use strict';

const path = require('path');
// Em teste, o Jest (tests/loadTestEnv.js) já carregou o .env.test antes de este arquivo
// ser importado — não sobrescrever com o .env real aqui, senão os testes acabam usando
// o banco de desenvolvimento em vez do banco de teste isolado.
if (process.env.NODE_ENV !== 'test') {
  require('dotenv').config({ override: true, path: path.resolve(__dirname, '.env') });
}
const express    = require('express');
const cors       = require('cors');
const mysql      = require('mysql2/promise');
const bcrypt     = require('bcryptjs');
const jwt        = require('jsonwebtoken');
const rateLimit  = require('express-rate-limit');
const Joi        = require('joi');
const crypto     = require('crypto');
const multer     = require('multer');
const nodemailer = require('nodemailer');
const { authenticator } = require('otplib');
const QRCode    = require('qrcode');
const { parse: parseCsv } = require('csv-parse/sync');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

const app         = express();
const PORT        = process.env.PORT       || 3000;
const NODE_ENV    = process.env.NODE_ENV   || 'development';
const FRONTEND_DIR = path.resolve(__dirname, '../Frontend');

// ─── CORS ──────────────────────────────────────────────────────────────────────
const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS ||
    'http://localhost:3000,http://localhost:5500,http://127.0.0.1:3000,http://127.0.0.1:5500')
    .split(',').map((s) => s.trim()).filter(Boolean)
);
app.use(cors({
  origin(origin, cb) {
    if (!origin || allowedOrigins.has(origin)) return cb(null, true);
    return cb(new Error('Origem não permitida pelo CORS'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// ─── HEADERS DE SEGURANÇA ──────────────────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data:; connect-src 'self' https://viacep.com.br"
  );
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use('/app', express.static(FRONTEND_DIR));

// ─── CONFIGURAÇÃO ──────────────────────────────────────────────────────────────
const DB_HOST        = process.env.DB_HOST        || 'localhost';
const DB_USER        = process.env.DB_USER        || 'root';
const DB_PASSWORD    = process.env.DB_PASSWORD    || '';
const DB_NAME        = process.env.DB_NAME        || 'bd_kaneko_completo';
const DB_PORT        = process.env.DB_PORT ? Number(process.env.DB_PORT) : 3306;
const JWT_SECRET_FALLBACK = 'kaneko-default-secret';
const JWT_SECRET     = process.env.JWT_SECRET     || JWT_SECRET_FALLBACK;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';
const ADMIN_LOGIN    = process.env.ADMIN_LOGIN    || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const FRONTEND_URL   = process.env.FRONTEND_URL   || `http://localhost:${process.env.PORT || 3000}/app`;

// ─── E-MAIL (recuperação de senha) ─────────────────────────────────────────────
// Sem SMTP configurado no .env, o "envio" só registra o link no console/log —
// suficiente para testar o fluxo em dev sem depender de um provedor real.
const SMTP_CONFIGURADO = !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
const mailer = SMTP_CONFIGURADO ? nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: process.env.SMTP_SECURE === 'true',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
}) : null;

async function enviarEmail({ to, subject, html }) {
  if (!mailer) {
    console.log(`✉ [e-mail não enviado — SMTP não configurado] Para: ${to} | Assunto: ${subject}\n${html.replace(/<[^>]+>/g, ' ')}`);
    return;
  }
  await mailer.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, html });
}

// ─── VALIDAÇÃO DE SEGREDOS ─────────────────────────────────────────────────────
// Em produção, nunca deixa o servidor subir com o segredo/senha padrão do repositório
// (qualquer um que leia o código-fonte poderia forjar tokens ou logar como admin).
if (NODE_ENV === 'production') {
  const problemas = [];
  if (JWT_SECRET === JWT_SECRET_FALLBACK) problemas.push('JWT_SECRET não definido (usando o valor padrão do código)');
  if (ADMIN_PASSWORD === 'admin123')      problemas.push('ADMIN_PASSWORD não definida (usando o valor padrão "admin123")');
  if (problemas.length) {
    console.error('❌ Configuração insegura para produção:\n - ' + problemas.join('\n - '));
    console.error('   Defina JWT_SECRET e ADMIN_PASSWORD no .env antes de subir em produção.');
    process.exit(1);
  }
} else if (JWT_SECRET === JWT_SECRET_FALLBACK) {
  console.warn('⚠ JWT_SECRET não definido no .env — usando um valor padrão inseguro (ok em dev, NUNCA em produção).');
}

let pool;
let ADMIN_HASH;

// ─── INICIALIZAÇÃO DO BANCO ────────────────────────────────────────────────────
async function initDatabase() {
  ADMIN_HASH = await bcrypt.hash(ADMIN_PASSWORD, 10);

  const tmp = await mysql.createConnection({
    host: DB_HOST, user: DB_USER, password: DB_PASSWORD, port: DB_PORT,
  });
  await tmp.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await tmp.end();

  pool = mysql.createPool({
    host: DB_HOST, user: DB_USER, password: DB_PASSWORD,
    database: DB_NAME, port: DB_PORT,
    waitForConnections: true, connectionLimit: 10, queueLimit: 0,
  });

  await pool.query('SELECT 1');

  // Cria tabelas novas se ainda não existirem
  await pool.query(`
    CREATE TABLE IF NOT EXISTS notificacoes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      tipo ENUM('ESTOQUE','FINANCEIRO','SISTEMA','VENDA') NOT NULL DEFAULT 'SISTEMA',
      titulo VARCHAR(100) NOT NULL,
      mensagem TEXT,
      lida TINYINT(1) DEFAULT 0,
      id_usuario_destino INT NULL,
      criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_notif_usuario (id_usuario_destino),
      INDEX idx_notif_lida (lida)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS metas (
      id_meta INT AUTO_INCREMENT PRIMARY KEY,
      titulo VARCHAR(100) NOT NULL,
      tipo ENUM('FATURAMENTO','VENDAS','CLIENTES_NOVOS','ESTOQUE') NOT NULL DEFAULT 'FATURAMENTO',
      valor_meta DECIMAL(15,2) NOT NULL,
      periodo_inicio DATE NOT NULL,
      periodo_fim DATE NOT NULL,
      ativo TINYINT(1) DEFAULT 1,
      criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS api_tokens (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nome VARCHAR(100) NOT NULL,
      token VARCHAR(64) NOT NULL UNIQUE,
      escopo ENUM('LEITURA','ESCRITA','TOTAL') DEFAULT 'LEITURA',
      id_usuario INT NULL,
      ativo TINYINT(1) DEFAULT 1,
      ultimo_uso TIMESTAMP NULL,
      expira_em DATE NULL,
      criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_token (token)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS orcamentos (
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
      criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_numero (numero),
      INDEX idx_orc_cliente (id_cliente),
      INDEX idx_orc_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS itens_orcamento (
      id INT AUTO_INCREMENT PRIMARY KEY,
      id_orcamento INT NOT NULL,
      num_item INT NOT NULL,
      id_produto INT NOT NULL,
      quantidade DECIMAL(10,3) NOT NULL DEFAULT 1,
      preco_unitario DECIMAL(15,2) NOT NULL DEFAULT 0,
      valor_desconto DECIMAL(15,2) DEFAULT 0,
      valor_total DECIMAL(15,2) DEFAULT 0,
      FOREIGN KEY (id_orcamento) REFERENCES orcamentos(id_orcamento) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS pedidos_compra (
      id_pedido INT AUTO_INCREMENT PRIMARY KEY,
      numero INT NOT NULL,
      id_fornecedor INT NOT NULL,
      id_funcionario INT NULL,
      id_condicao_pagamento INT NULL,
      data_prevista DATE NULL,
      status ENUM('RASCUNHO','ENVIADO','PARCIAL','RECEBIDO','CANCELADO') DEFAULT 'RASCUNHO',
      valor_total DECIMAL(15,2) DEFAULT 0,
      observacoes TEXT,
      criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_pc_numero (numero),
      INDEX idx_pc_fornecedor (id_fornecedor),
      INDEX idx_pc_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS contadores (
      nome VARCHAR(40) PRIMARY KEY,
      valor INT NOT NULL DEFAULT 0
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Semeia os contadores a partir do maior número já existente (importante ao atualizar
  // um banco que já tinha dados antes desta tabela existir).
  await pool.query(`
    INSERT IGNORE INTO contadores (nome, valor)
    VALUES ('orcamento', (SELECT COALESCE(MAX(numero),0) FROM orcamentos)),
           ('pedido_compra', (SELECT COALESCE(MAX(numero),0) FROM pedidos_compra))
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS auditoria (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      entidade VARCHAR(40) NOT NULL,
      id_registro INT NOT NULL,
      campo VARCHAR(60) NOT NULL,
      valor_antigo TEXT NULL,
      valor_novo TEXT NULL,
      id_usuario INT NULL,
      criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_aud_entidade (entidade, id_registro),
      INDEX idx_aud_data (criado_em)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS itens_pedido_compra (
      id INT AUTO_INCREMENT PRIMARY KEY,
      id_pedido INT NOT NULL,
      num_item INT NOT NULL,
      id_produto INT NOT NULL,
      quantidade DECIMAL(10,3) NOT NULL DEFAULT 1,
      preco_unitario DECIMAL(15,2) NOT NULL DEFAULT 0,
      qtd_recebida DECIMAL(10,3) DEFAULT 0,
      valor_total DECIMAL(15,2) DEFAULT 0,
      FOREIGN KEY (id_pedido) REFERENCES pedidos_compra(id_pedido) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  console.log(`Banco conectado: ${DB_NAME}`);
  // Em testes (Jest/Supertest), o app é usado diretamente sem precisar escutar uma porta real.
  if (NODE_ENV !== 'test') {
    app.listen(PORT, () => console.log(`Servidor em http://localhost:${PORT}`));
  }
}

const dbReady = initDatabase().catch((err) => {
  console.error('Erro ao inicializar:', err.message);
  if (NODE_ENV !== 'test') process.exit(1);
  throw err;
});

// ─── LOGGING DE REQUESTS ───────────────────────────────────────────────────────
const SKIP_LOG = new Set(['/api/logs', '/api/logs/atividades', '/health']);

app.use((req, res, next) => {
  if (SKIP_LOG.has(req.path)) return next();
  const t0 = Date.now();
  res.on('finish', () => {
    if (!pool) return;
    const sc     = res.statusCode;
    const tipo   = sc >= 500 ? 'ERRO' : sc >= 400 ? 'AVISO' : 'ACESSO';
    const nivel  = sc >= 500 ? 'ERROR' : sc >= 400 ? 'WARN' : 'INFO';
    const usuario = req.user?.login ?? null;
    const ip      = req.headers['x-forwarded-for']?.split(',')[0].trim() ?? req.ip ?? null;
    pool.query(
      'INSERT INTO logs (tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip) VALUES (?,?,?,?,?,?,?,?)',
      [tipo, nivel, req.method, req.path, sc, Date.now() - t0, usuario, ip]
    ).catch(() => {});
    if (Math.random() < 0.005) {
      pool.query(
        'DELETE FROM logs WHERE id NOT IN (SELECT id FROM (SELECT id FROM logs ORDER BY id DESC LIMIT 2000) AS _t)'
      ).catch(() => {});
    }
  });
  next();
});

// ─── UTILITÁRIOS ───────────────────────────────────────────────────────────────
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// "YYYY-MM-DD" a partir do horário LOCAL do servidor — nunca use Date#toISOString()
// para isso: ele converte para UTC antes de fatiar a data, o que em fusos negativos
// (ex.: Brasília, UTC-3) empurra a data para o dia anterior sempre que o horário local
// cair depois das 21h (21h local = 00h UTC do dia seguinte). Como as colunas DATETIME do
// MySQL usam o fuso do próprio servidor (não UTC), comparações de data precisam ficar
// no mesmo referencial local, senão "hoje" no filtro nunca bate com "hoje" no banco.
function dataLocalISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sendError(res, err, status = 500) {
  if (err.code === 'LIMIT_FILE_SIZE')
    return res.status(400).json({ error: 'Arquivo muito grande (máximo 2MB)' });
  if (err.code === 'ER_DUP_ENTRY') {
    const m = err.message || '';
    let campo = 'campo';
    if (/cpf_cnpj/i.test(m))     campo = 'CPF/CNPJ';
    if (/login/i.test(m))        campo = 'Login';
    if (/email/i.test(m))        campo = 'E-mail';
    if (/codigo_barras/i.test(m)) campo = 'Código de barras';
    if (/placa/i.test(m))        campo = 'Placa do veículo';
    return res.status(409).json({ error: `${campo} já cadastrado` });
  }
  if (err.code === 'ER_NO_REFERENCED_ROW_2')
    return res.status(400).json({ error: 'Referência inválida: registro relacionado não encontrado' });
  if (err.code === 'ER_ROW_IS_REFERENCED_2')
    return res.status(409).json({ error: 'Não é possível remover: registro em uso por outros dados' });
  if (err.sqlState === '45000')
    return res.status(400).json({ error: err.message });
  console.error(NODE_ENV === 'production' ? err.message : err);
  res.status(status).json({ error: NODE_ENV === 'production' ? 'Erro interno do servidor' : err.message });
}

function buildUpdate(body, allowed) {
  const entries = Object.entries(body).filter(([k]) => allowed.includes(k));
  if (!entries.length) return null;
  return { fields: entries.map(([k]) => k), values: entries.map(([, v]) => v) };
}

async function paginatedQuery(table, cols, searchFields, search, orderBy, page, limit, extraWhere = '', extraParams = []) {
  const offset = (page - 1) * limit;
  const conds  = [...(extraWhere ? [extraWhere] : [])];
  const params = [...extraParams];
  if (search) {
    const term = `%${String(search).trim().slice(0, 100)}%`;
    conds.push('(' + searchFields.map(() => '?? LIKE ?').join(' OR ') + ')');
    searchFields.forEach((f) => params.push(f, term));
  }
  const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM ${table}${where}`, params);
  const [rows]        = await pool.query(`SELECT ${cols} FROM ${table}${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  return { rows, total };
}

function logEvent(tipo, nivel, { metodo, rota, status_code, duracao_ms, usuario, ip, mensagem } = {}) {
  if (!pool) return;
  pool.query(
    'INSERT INTO logs (tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem) VALUES (?,?,?,?,?,?,?,?,?)',
    [tipo, nivel, metodo ?? null, rota ?? null, status_code ?? null, duracao_ms ?? null, usuario ?? null, ip ?? null, mensagem ?? null]
  ).catch(() => {});
}

// Compara `antes` (linha atual do banco) com `campos` (o que está sendo atualizado) e
// grava uma linha de auditoria para cada campo que realmente mudou de valor.
// Complementa `logs`, que só sabe "quem chamou qual rota", não "o que mudou".
function registrarAuditoria(entidade, id_registro, antes, campos, id_usuario) {
  if (!pool || !antes) return;
  for (const [campo, valorNovo] of Object.entries(campos)) {
    if (valorNovo === undefined) continue;
    const valorAntigo = antes[campo];
    const antigoStr = valorAntigo === null || valorAntigo === undefined ? null : String(valorAntigo);
    const novoStr    = valorNovo  === null ? null : String(valorNovo);
    if (antigoStr === novoStr) continue;
    pool.query(
      'INSERT INTO auditoria (entidade,id_registro,campo,valor_antigo,valor_novo,id_usuario) VALUES (?,?,?,?,?,?)',
      [entidade, id_registro, campo, antigoStr, novoStr, id_usuario ?? null]
    ).catch(() => {});
  }
}

// ─── VALIDAÇÕES Joi ────────────────────────────────────────────────────────────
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

function validate(schema) {
  return (req, res, next) => {
    const { error } = schema.validate(req.body, { abortEarly: false, allowUnknown: true });
    if (error) return res.status(400).json({ error: 'Dados inválidos: ' + error.details.map((d) => d.message).join('; ') });
    next();
  };
}

/* Validação de CPF e CNPJ com dígito verificador */
function validarCPF(cpf) {
  const n = cpf.replace(/\D/g, '');
  if (n.length !== 11 || /^(\d)\1+$/.test(n)) return false;
  let s = 0;
  for (let i = 0; i < 9; i++) s += +n[i] * (10 - i);
  let r = (s * 10) % 11; if (r === 10 || r === 11) r = 0;
  if (r !== +n[9]) return false;
  s = 0;
  for (let i = 0; i < 10; i++) s += +n[i] * (11 - i);
  r = (s * 10) % 11; if (r === 10 || r === 11) r = 0;
  return r === +n[10];
}

function validarCNPJ(cnpj) {
  const n = cnpj.replace(/\D/g, '');
  if (n.length !== 14 || /^(\d)\1+$/.test(n)) return false;
  const calc = (len) => {
    let s = 0, p = len - 7;
    for (let i = 0; i < len; i++) { s += +n[i] * p--; if (p < 2) p = 9; }
    const r = s % 11; return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === +n[12] && calc(13) === +n[13];
}

function validarCpfCnpjMiddleware(campo) {
  return (req, res, next) => {
    const val = req.body[campo];
    if (!val) return next();
    const digits = String(val).replace(/\D/g, '');
    const ok = digits.length === 11 ? validarCPF(digits) : digits.length === 14 ? validarCNPJ(digits) : false;
    if (!ok) return res.status(400).json({ error: `${campo === 'cpf_cnpj' ? 'CPF/CNPJ' : campo} inválido — verifique os dígitos` });
    next();
  };
}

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
  produto: [
    'produto','codigo_barras','id_marca','id_grupo','ncm','unidade',
    'peso_bruto','peso_liquido','preco_venda','custo_medio','saldo_atual',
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
    'data_venda','id_cliente','id_funcionario','id_condicao_pagamento',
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

// ─── AUTH ──────────────────────────────────────────────────────────────────────
function hashApiToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Escrita (POST/PUT/DELETE) exige token com escopo ESCRITA ou TOTAL; LEITURA só pode fazer GET.
const METODOS_ESCRITA = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

async function requireAuth(req, res, next) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return res.status(401).json({ error: 'Autenticação necessária' });
  const valor = h.split(' ')[1];
  try {
    const payload = jwt.verify(valor, JWT_SECRET);
    // Token efêmero emitido entre "senha ok" e "código 2FA confirmado" — nunca serve como
    // sessão de verdade, mesmo que alguém tente usá-lo direto num header Authorization.
    if (payload.pending2FA) return res.status(401).json({ error: 'Autenticação necessária' });
    // Usuários reais (não o admin do .env) carregam a versão do token no payload — se ela não
    // bater com a do banco, o token foi emitido antes de uma troca de perfil/senha/permissão
    // ou de uma desativação, e deve parar de funcionar imediatamente (sem esperar expirar).
    if (payload.id_usuario) {
      const [[u]] = await pool.query('SELECT token_version, status FROM usuarios WHERE id_usuario = ?', [payload.id_usuario]);
      if (!u || u.status !== 'ATIVO' || u.token_version !== payload.tv) {
        return res.status(401).json({ error: 'Sessão expirada — faça login novamente' });
      }
    }
    req.user = payload;
    return next();
  } catch { /* não é um JWT válido — tenta como token de API abaixo */ }

  try {
    const [[tok]] = await pool.query(
      `SELECT * FROM api_tokens WHERE token = ? AND ativo = 1
         AND (expira_em IS NULL OR expira_em >= CURDATE())`,
      [hashApiToken(valor)]
    );
    if (!tok) return res.status(401).json({ error: 'Token inválido ou expirado' });
    if (tok.escopo === 'LEITURA' && METODOS_ESCRITA.has(req.method)) {
      return res.status(403).json({ error: 'Este token é somente leitura' });
    }
    req.user = { id_usuario: tok.id_usuario, perfil: 'ADMIN', permissoesExtra: [], viaApiToken: true };
    pool.query('UPDATE api_tokens SET ultimo_uso = NOW() WHERE id = ?', [tok.id]).catch(() => {});
    return next();
  } catch {
    return res.status(401).json({ error: 'Token inválido ou expirado' });
  }
}

// Módulos que podem ser concedidos individualmente a um usuário, além do perfil dele.
// Formato "secao:subitem" — espelha os grupos do menu no frontend (permissions.js).
const MODULOS_EXTRA_VALIDOS = [
  'cadastros:clientes', 'cadastros:fornecedores', 'cadastros:produtos', 'cadastros:localidades',
  'operacoes:vendas', 'operacoes:estoque', 'operacoes:orcamentos', 'operacoes:pedidosCompra',
  'financeiro:contasPagar', 'financeiro:contasReceber', 'financeiro:condicoesPagamento',
  'sistema:colaboradores',
];

function validarPermissoesExtra(lista) {
  if (lista === null || lista === undefined) return [];
  if (!Array.isArray(lista)) throw new Error('permissoes_extra deve ser uma lista');
  const invalidos = lista.filter((m) => !MODULOS_EXTRA_VALIDOS.includes(m));
  if (invalidos.length) throw new Error(`Módulo(s) inválido(s): ${invalidos.join(', ')}`);
  return [...new Set(lista)];
}

// perfis: perfis que já têm acesso por padrão. moduloKey (opcional): "secao:subitem" que,
// se concedido individualmente ao usuário (permissoes_extra), libera a rota mesmo fora do perfil padrão.
function requirePerfil(perfis, moduloKey) {
  return (req, res, next) => {
    if (req.user.perfil === 'ADMIN') return next();
    if (perfis.includes(req.user.perfil)) return next();
    if (moduloKey && (req.user.permissoesExtra || []).includes(moduloKey)) return next();
    return res.status(403).json({ error: 'Acesso negado: perfil sem permissão para esta ação' });
  };
}

// ─── RATE LIMITERS ────────────────────────────────────────────────────────────
// Nos testes automatizados (Jest), cada arquivo faz várias chamadas de login/API em
// segundos — sem isso, os próprios rate limiters bloqueariam a suíte de testes.
const skipEmTeste = () => NODE_ENV === 'test';
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 5,
  message: { error: 'Muitas tentativas de login. Tente novamente mais tarde.' },
  standardHeaders: true, legacyHeaders: false,
  skip: skipEmTeste,
});
const apiLimiter = rateLimit({
  windowMs: 60 * 1000, max: 200,
  message: { error: 'Muitas requisições. Aguarde um momento.' },
  standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user?.id_usuario ?? 'anon'}`,
  skip: skipEmTeste,
});
const strictLimiter = rateLimit({
  windowMs: 60 * 1000, max: 20,
  message: { error: 'Limite de operações destrutivas atingido. Aguarde.' },
  standardHeaders: true, legacyHeaders: false,
  skip: skipEmTeste,
});
// Protege /auth/senha (tentativas de adivinhar a senha atual) e /auth/refresh contra abuso,
// já que ambas ficam fora do apiLimiter (que só cobre /api/*).
const authActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10,
  message: { error: 'Muitas tentativas. Aguarde alguns minutos.' },
  standardHeaders: true, legacyHeaders: false,
  skip: skipEmTeste,
  keyGenerator: (req) => `user:${req.user?.id_usuario ?? 'anon'}`,
});

// ─── ROTAS PÚBLICAS ────────────────────────────────────────────────────────────
app.get('/', (req, res) => res.json({
  mensagem: 'API Kaneko online', versao: '2.0', banco: DB_NAME,
  frontend: `http://localhost:${PORT}/app`,
  timestamp: new Date().toISOString(),
}));
app.get('/app',    (req, res) => res.sendFile(path.join(FRONTEND_DIR, 'Sistema_RQShop.html')));
app.get('/health', asyncHandler(async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok', banco: DB_NAME, timestamp: new Date().toISOString() });
}));

// ─── LOGIN ─────────────────────────────────────────────────────────────────────
app.post('/auth/login', loginLimiter, asyncHandler(async (req, res) => {
  const { login, senha } = req.body;
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() ?? req.ip ?? null;
  if (!login || !senha) return res.status(400).json({ error: 'Login e senha são obrigatórios' });

  // Super-admin (env)
  if (login === ADMIN_LOGIN) {
    const ok = await bcrypt.compare(senha, ADMIN_HASH);
    if (ok) {
      const token = jwt.sign({ login, perfil: 'ADMIN' }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
      logEvent('AUTH', 'INFO', { metodo: 'POST', rota: '/auth/login', status_code: 200, usuario: login, ip });
      return res.json({ token, user: { login, perfil: 'ADMIN' } });
    }
    logEvent('AUTH', 'WARN', { metodo: 'POST', rota: '/auth/login', status_code: 401, usuario: login, ip, mensagem: 'Senha incorreta (admin)' });
    return res.status(401).json({ error: 'Login ou senha inválidos' });
  }

  // Usuário normal — perfil é coluna direta na tabela usuarios
  const [rows] = await pool.query(`
    SELECT u.id_usuario, u.login, u.senha_hash, u.email_login, u.status,
           u.perfil, u.permissoes_extra, u.token_version, u.two_factor_enabled,
           f.funcionario AS nome
    FROM usuarios u
    LEFT JOIN funcionarios f ON f.id_funcionario = u.id_funcionario
    WHERE u.login = ? AND u.status = 'ATIVO'
  `, [login]);

  if (!rows.length) {
    logEvent('AUTH', 'WARN', { metodo: 'POST', rota: '/auth/login', status_code: 401, usuario: login, ip, mensagem: 'Usuário não encontrado' });
    return res.status(401).json({ error: 'Login ou senha inválidos' });
  }

  const u = rows[0];
  const ok = await bcrypt.compare(senha, u.senha_hash);
  if (!ok) {
    logEvent('AUTH', 'WARN', { metodo: 'POST', rota: '/auth/login', status_code: 401, usuario: login, ip, mensagem: 'Senha incorreta' });
    return res.status(401).json({ error: 'Login ou senha inválidos' });
  }

  await pool.query('UPDATE usuarios SET ultimo_acesso = NOW() WHERE id_usuario = ?', [u.id_usuario]);

  // Senha confirmada, mas se o usuário tem 2FA ativo ainda falta o código do app autenticador —
  // não emite o token de sessão real ainda, só um token efêmero (5min) que só serve pra trocar
  // pelo token de verdade em /auth/login/2fa depois do código confirmado.
  if (u.two_factor_enabled) {
    const tempToken = jwt.sign({ id_usuario: u.id_usuario, pending2FA: true }, JWT_SECRET, { expiresIn: '5m' });
    logEvent('AUTH', 'INFO', { metodo: 'POST', rota: '/auth/login', status_code: 200, usuario: login, ip, mensagem: 'Aguardando código 2FA' });
    return res.json({ requiresTwoFactor: true, tempToken });
  }

  logEvent('AUTH', 'INFO', { metodo: 'POST', rota: '/auth/login', status_code: 200, usuario: login, ip });
  res.json(montarRespostaLogin(u));
}));

// Monta o payload/token/resposta finais de uma sessão autenticada — usado tanto pelo login
// direto (sem 2FA) quanto por /auth/login/2fa (depois do código confirmado), pra não duplicar
// o formato da resposta em dois lugares.
function montarRespostaLogin(u) {
  const permissoesExtra = u.permissoes_extra || [];
  const payload = { id_usuario: u.id_usuario, login: u.login, perfil: u.perfil, permissoesExtra, tv: u.token_version };
  const token   = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
  return { token, user: { id_usuario: u.id_usuario, login: u.login, perfil: u.perfil, permissoesExtra, nome: u.nome } };
}

app.post('/auth/login/2fa', loginLimiter, asyncHandler(async (req, res) => {
  const { tempToken, code } = req.body;
  if (!tempToken || !code) return res.status(400).json({ error: 'tempToken e code são obrigatórios' });

  let payload;
  try {
    payload = jwt.verify(tempToken, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Sessão de login expirada — faça login novamente' });
  }
  if (!payload.pending2FA) return res.status(400).json({ error: 'Token inválido para esta operação' });

  const [rows] = await pool.query(`
    SELECT u.id_usuario, u.login, u.status, u.perfil, u.permissoes_extra, u.token_version,
           u.two_factor_enabled, u.two_factor_secret, f.funcionario AS nome
    FROM usuarios u
    LEFT JOIN funcionarios f ON f.id_funcionario = u.id_funcionario
    WHERE u.id_usuario = ?
  `, [payload.id_usuario]);
  const u = rows[0];
  if (!u || u.status !== 'ATIVO' || !u.two_factor_enabled) {
    return res.status(401).json({ error: 'Sessão de login expirada — faça login novamente' });
  }
  if (!authenticator.check(String(code), u.two_factor_secret)) {
    logEvent('AUTH', 'WARN', { metodo: 'POST', rota: '/auth/login/2fa', status_code: 401, usuario: u.login, mensagem: 'Código 2FA incorreto' });
    return res.status(401).json({ error: 'Código incorreto' });
  }

  await pool.query('UPDATE usuarios SET ultimo_acesso = NOW() WHERE id_usuario = ?', [u.id_usuario]);
  logEvent('AUTH', 'INFO', { metodo: 'POST', rota: '/auth/login/2fa', status_code: 200, usuario: u.login });
  res.json(montarRespostaLogin(u));
}));

app.get('/auth/profile', requireAuth, (req, res) => res.json({ user: req.user }));

app.put('/auth/senha', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  const { senha_atual, nova_senha } = req.body;
  if (!senha_atual || !nova_senha)
    return res.status(400).json({ error: 'Informe a senha atual e a nova senha' });
  if (nova_senha.length < 8)
    return res.status(400).json({ error: 'Nova senha deve ter ao menos 8 caracteres' });
  if (!/[A-Za-z]/.test(nova_senha) || !/[0-9]/.test(nova_senha))
    return res.status(400).json({ error: 'Nova senha deve conter letras e números' });
  if (req.user.login === ADMIN_LOGIN)
    return res.status(400).json({ error: 'Senha do admin deve ser alterada no arquivo .env' });
  const [rows] = await pool.query('SELECT senha_hash FROM usuarios WHERE id_usuario = ?', [req.user.id_usuario]);
  if (!rows.length) return res.status(404).json({ error: 'Usuário não encontrado' });
  const ok = await bcrypt.compare(senha_atual, rows[0].senha_hash);
  if (!ok) return res.status(401).json({ error: 'Senha atual incorreta' });
  const hash = await bcrypt.hash(nova_senha, 10);
  // Bump no token_version invalida o token atual — o cliente precisa logar de novo com a nova senha.
  await pool.query(
    'UPDATE usuarios SET senha_hash = ?, token_version = token_version + 1 WHERE id_usuario = ?',
    [hash, req.user.id_usuario]
  );
  res.json({ mensagem: 'Senha alterada com sucesso', reautenticar: true });
}));

app.post('/auth/esqueci-senha', loginLimiter, asyncHandler(async (req, res) => {
  const { login } = req.body;
  const respostaGenerica = { mensagem: 'Se o login existir, enviamos um e-mail com instruções para redefinir a senha.' };
  if (!login) return res.status(400).json({ error: 'Informe o login' });

  const [[u]] = await pool.query(
    "SELECT id_usuario, email_login FROM usuarios WHERE login = ? AND status = 'ATIVO'", [login]
  );
  // Não revela se o login existe ou não (evita enumeração de contas) — sempre responde igual.
  if (!u || !u.email_login) return res.json(respostaGenerica);

  const tokenBruto = crypto.randomBytes(32).toString('hex');
  const expira = new Date(Date.now() + 60 * 60 * 1000); // 1 hora
  await pool.query(
    'UPDATE usuarios SET reset_token = ?, reset_token_expira = ? WHERE id_usuario = ?',
    [hashApiToken(tokenBruto), expira, u.id_usuario]
  );
  const link = `${FRONTEND_URL}/Sistema_RQShop.html?resetToken=${tokenBruto}`;
  await enviarEmail({
    to: u.email_login,
    subject: 'RQShop — Redefinição de senha',
    html: `<p>Clique no link abaixo para definir uma nova senha (válido por 1 hora):</p><p><a href="${link}">${link}</a></p><p>Se você não pediu isso, ignore este e-mail.</p>`,
  });
  res.json(respostaGenerica);
}));

app.post('/auth/resetar-senha', loginLimiter, asyncHandler(async (req, res) => {
  const { token, nova_senha } = req.body;
  if (!token || !nova_senha) return res.status(400).json({ error: 'Token e nova senha são obrigatórios' });
  if (nova_senha.length < 8) return res.status(400).json({ error: 'Nova senha deve ter ao menos 8 caracteres' });
  if (!/[A-Za-z]/.test(nova_senha) || !/[0-9]/.test(nova_senha))
    return res.status(400).json({ error: 'Nova senha deve conter letras e números' });

  const [[u]] = await pool.query(
    'SELECT id_usuario FROM usuarios WHERE reset_token = ? AND reset_token_expira >= NOW()',
    [hashApiToken(token)]
  );
  if (!u) return res.status(400).json({ error: 'Link inválido ou expirado — solicite a redefinição novamente' });

  const hash = await bcrypt.hash(nova_senha, 10);
  await pool.query(
    `UPDATE usuarios SET senha_hash = ?, token_version = token_version + 1,
       reset_token = NULL, reset_token_expira = NULL WHERE id_usuario = ?`,
    [hash, u.id_usuario]
  );
  res.json({ mensagem: 'Senha redefinida com sucesso. Faça login com a nova senha.' });
}));

app.post('/auth/refresh', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  const { id_usuario, login, perfil, permissoesExtra, tv } = req.user;
  const token = jwt.sign({ id_usuario, login, perfil, permissoesExtra, tv }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
  res.json({ token });
}));

// ─── 2FA (TOTP) — opt-in por usuário, não se aplica ao super-admin do .env ────
// Fluxo: setup gera o secret (ainda desativado) + QR code; confirmar valida o primeiro
// código digitado e só então liga two_factor_enabled; a partir daí o login passa a exigir
// o código a cada vez (ver /auth/login e /auth/login/2fa acima).
app.post('/auth/2fa/setup', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  if (!req.user.id_usuario) return res.status(400).json({ error: '2FA não se aplica ao usuário administrador do .env' });
  const secret = authenticator.generateSecret();
  await pool.query('UPDATE usuarios SET two_factor_secret = ? WHERE id_usuario = ?', [secret, req.user.id_usuario]);
  const otpauth = authenticator.keyuri(req.user.login, 'RQShop', secret);
  const qrCodeDataUrl = await QRCode.toDataURL(otpauth);
  res.json({ secret, qrCodeDataUrl });
}));

app.post('/auth/2fa/confirmar', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  if (!req.user.id_usuario) return res.status(400).json({ error: '2FA não se aplica ao usuário administrador do .env' });
  const { code } = req.body;
  const [[u]] = await pool.query('SELECT two_factor_secret FROM usuarios WHERE id_usuario = ?', [req.user.id_usuario]);
  if (!u?.two_factor_secret) return res.status(400).json({ error: 'Inicie a ativação em /auth/2fa/setup antes de confirmar' });
  if (!code || !authenticator.check(String(code), u.two_factor_secret)) {
    return res.status(400).json({ error: 'Código incorreto' });
  }
  await pool.query(
    'UPDATE usuarios SET two_factor_enabled = TRUE, token_version = token_version + 1 WHERE id_usuario = ?',
    [req.user.id_usuario]
  );
  res.json({ mensagem: '2FA ativado com sucesso — você vai precisar do código a partir do próximo login' });
}));

app.post('/auth/2fa/desativar', requireAuth, authActionLimiter, asyncHandler(async (req, res) => {
  if (!req.user.id_usuario) return res.status(400).json({ error: '2FA não se aplica ao usuário administrador do .env' });
  await pool.query(
    'UPDATE usuarios SET two_factor_enabled = FALSE, two_factor_secret = NULL, token_version = token_version + 1 WHERE id_usuario = ?',
    [req.user.id_usuario]
  );
  res.json({ mensagem: '2FA desativado' });
}));

// Todas as rotas /api exigem auth + rate limit
app.use('/api', requireAuth, apiLimiter);

// ─── PERFIL DO USUÁRIO LOGADO ─────────────────────────────────────────────────

app.get('/api/me', asyncHandler(async (req, res) => {
  if (!req.user.id_usuario) {
    return res.json({
      login: req.user.login, perfil: req.user.perfil,
      nome: req.user.login, email: null, ultimo_acesso: null,
    });
  }
  const [rows] = await pool.query(
    `SELECT u.id_usuario, u.login, u.email_login AS email, u.perfil, u.ultimo_acesso,
            u.two_factor_enabled, COALESCE(f.funcionario, u.login) AS nome
     FROM usuarios u
     LEFT JOIN funcionarios f ON f.id_funcionario = u.id_funcionario
     WHERE u.id_usuario = ?`,
    [req.user.id_usuario]
  );
  if (!rows.length) return res.status(404).json({ error: 'Usuário não encontrado' });
  res.json(rows[0]);
}));

app.put('/api/me', asyncHandler(async (req, res) => {
  const { nome, email } = req.body;
  if (!req.user.id_usuario) return res.status(400).json({ error: 'Usuário sem registro no banco' });
  if (email !== undefined) {
    await pool.query('UPDATE usuarios SET email_login = ? WHERE id_usuario = ?',
      [email || null, req.user.id_usuario]);
  }
  if (nome) {
    const [u] = await pool.query(
      'SELECT id_funcionario FROM usuarios WHERE id_usuario = ?', [req.user.id_usuario]);
    if (u.length && u[0].id_funcionario) {
      await pool.query('UPDATE funcionarios SET funcionario = ? WHERE id_funcionario = ?',
        [nome, u[0].id_funcionario]);
    }
  }
  res.json({ mensagem: 'Dados atualizados com sucesso' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// LOGS
// ═══════════════════════════════════════════════════════════════════════════════

app.get('/api/logs', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const limit  = Math.min(500, Math.max(1, parseInt(req.query.limit  || '100', 10)));
  const offset = Math.max(0,              parseInt(req.query.offset  || '0',   10));
  const { tipo, nivel, search } = req.query;

  const conds = []; const params = [];
  if (tipo  && tipo  !== 'TODOS') { conds.push('tipo = ?');  params.push(tipo);  }
  if (nivel && nivel !== 'TODOS') { conds.push('nivel = ?'); params.push(nivel); }
  if (search) {
    conds.push('(rota LIKE ? OR usuario LIKE ? OR mensagem LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM logs ${where}`, params);
  const [rows] = await pool.query(
    `SELECT id,tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem,data_inclusao
     FROM logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json({ data: rows, total, limit, offset });
}));

app.get('/api/logs/atividades', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const limit  = Math.min(200, Math.max(1, parseInt(req.query.limit  || '30', 10)));
  const offset = Math.max(0,              parseInt(req.query.offset  || '0',  10));
  const where  = `WHERE (tipo='AUTH' OR tipo='ERRO' OR (tipo='ACESSO' AND metodo IN ('POST','PUT','DELETE')))`;
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM logs ${where}`);
  const [rows] = await pool.query(
    `SELECT id,tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem,data_inclusao
     FROM logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  res.json({ data: rows, total, limit, offset });
}));

app.get('/api/auditoria', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const limit  = Math.min(200, Math.max(1, parseInt(req.query.limit  || '50', 10)));
  const offset = Math.max(0,              parseInt(req.query.offset || '0', 10));
  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM auditoria');
  const [rows] = await pool.query(
    `SELECT a.*, u.login AS usuario_login
     FROM auditoria a
     LEFT JOIN usuarios u ON u.id_usuario = a.id_usuario
     ORDER BY a.id DESC LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  res.json({ data: rows, total, limit, offset });
}));

app.delete('/api/logs', strictLimiter, requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM logs');
  res.json({ mensagem: 'Logs apagados com sucesso' });
}));

app.get('/api/logs/export.csv', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    'SELECT id,tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem,data_inclusao FROM logs ORDER BY id DESC LIMIT 10000'
  );
  const header = 'id,tipo,nivel,metodo,rota,status_code,duracao_ms,usuario,ip,mensagem,data_inclusao\n';
  const csv = rows.map((r) => Object.values(r).map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="logs.csv"');
  res.send(header + csv);
}));

// ═══════════════════════════════════════════════════════════════════════════════
// AUXILIARES
// ═══════════════════════════════════════════════════════════════════════════════

app.get('/api/paises',         asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM paises ORDER BY pais');            res.json(r); }));
app.post('/api/paises', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), validate(schemas.pais), asyncHandler(async (req, res) => {
  const { pais, sigla, ddi, moeda, nacionalidade, codigo_ibge } = req.body;
  const [r] = await pool.query(
    'INSERT INTO paises (pais,sigla,ddi,moeda,nacionalidade,codigo_ibge) VALUES (?,?,?,?,?,?)',
    [pais, sigla, ddi || null, moeda || null, nacionalidade || null, codigo_ibge || null]
  );
  res.status(201).json({ id_pais: r.insertId, mensagem: 'País cadastrado' });
}));
app.put('/api/paises/:id', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.pais);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE paises SET ${set} WHERE id_pais = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'País atualizado' });
}));
app.delete('/api/paises/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM paises WHERE id_pais=?', [req.params.id]);
  res.json({ mensagem: 'País removido' });
}));

app.get('/api/estados',        asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM estados ORDER BY estado');           res.json(r); }));
app.post('/api/estados', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), validate(schemas.estado), asyncHandler(async (req, res) => {
  const { estado, uf, codigo_ibge, id_pais } = req.body;
  const [r] = await pool.query(
    'INSERT INTO estados (estado,uf,codigo_ibge,id_pais) VALUES (?,?,?,?)',
    [estado, uf, codigo_ibge || null, id_pais]
  );
  res.status(201).json({ id_estado: r.insertId, mensagem: 'Estado cadastrado' });
}));
app.put('/api/estados/:id', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.estado);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE estados SET ${set} WHERE id_estado = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Estado atualizado' });
}));
app.delete('/api/estados/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM estados WHERE id_estado=?', [req.params.id]);
  res.json({ mensagem: 'Estado removido' });
}));

app.get('/api/cidades',        asyncHandler(async (req, res) => {
  const { id_estado } = req.query;
  if (id_estado) {
    const [r] = await pool.query('SELECT * FROM cidades WHERE id_estado = ? ORDER BY cidade', [id_estado]);
    return res.json(r);
  }
  const [r] = await pool.query('SELECT * FROM cidades ORDER BY cidade');
  res.json(r);
}));
app.post('/api/cidades', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), validate(schemas.cidade), asyncHandler(async (req, res) => {
  const { cidade, codigo_ibge, ddd, id_estado } = req.body;
  const [r] = await pool.query(
    'INSERT INTO cidades (cidade,codigo_ibge,ddd,id_estado) VALUES (?,?,?,?)',
    [cidade, codigo_ibge || null, ddd || null, id_estado]
  );
  res.status(201).json({ id_cidade: r.insertId, mensagem: 'Cidade cadastrada' });
}));
app.put('/api/cidades/:id', requirePerfil(['SUPERVISOR'], 'cadastros:localidades'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.cidade);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE cidades SET ${set} WHERE id_cidade = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Cidade atualizada' });
}));
app.delete('/api/cidades/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM cidades WHERE id_cidade=?', [req.params.id]);
  res.json({ mensagem: 'Cidade removida' });
}));
app.get('/api/ncm',            asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM ncm ORDER BY ncm LIMIT 500');       res.json(r); }));
app.get('/api/cfop',           asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM cfop ORDER BY cfop');               res.json(r); }));
app.get('/api/unidades-medida',asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM unidades_medida ORDER BY sigla');   res.json(r); }));
app.get('/api/transportadores',asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM transportadores ORDER BY transportador'); res.json(r); }));
app.post('/api/transportadores', requirePerfil(['SUPERVISOR','COMPRAS']), validate(schemas.transportador), asyncHandler(async (req, res) => {
  const { transportador, tipo, cpf_cnpj, registro_geral, email, telefone, logradouro, numero, complemento, bairro, cep, id_cidade } = req.body;
  if (!transportador) return res.status(400).json({ error: 'Nome do transportador é obrigatório' });
  const [r] = await pool.query(
    'INSERT INTO transportadores (transportador,tipo,cpf_cnpj,registro_geral,email,telefone,logradouro,numero,complemento,bairro,cep,id_cidade) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [transportador, tipo||'FISICA', cpf_cnpj||null, registro_geral||null, email||null, telefone||null, logradouro||null, numero||null, complemento||null, bairro||null, cep||null, id_cidade||null]
  );
  res.status(201).json({ id_transportador: r.insertId, mensagem: 'Transportador criado' });
}));
app.put('/api/transportadores/:id', requirePerfil(['SUPERVISOR','COMPRAS']), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.transportador);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE transportadores SET ${set} WHERE id_transportador = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Transportador atualizado' });
}));
app.delete('/api/transportadores/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM transportadores WHERE id_transportador=?', [req.params.id]);
  res.json({ mensagem: 'Transportador removido' });
}));

app.get('/api/veiculos',       requireAuth, asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM veiculos ORDER BY placa');          res.json(r); }));

app.get('/api/grupos',         requireAuth, asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM grupos ORDER BY grupo');            res.json(r); }));
app.post('/api/grupos', requirePerfil(['SUPERVISOR','ESTOQUE','COMPRAS']), validate(schemas.grupo), asyncHandler(async (req, res) => {
  const { grupo } = req.body;
  if (!grupo) return res.status(400).json({ error: 'Nome do grupo é obrigatório' });
  const [r] = await pool.query('INSERT INTO grupos (grupo) VALUES (?)', [grupo]);
  res.status(201).json({ id_grupo: r.insertId, mensagem: 'Grupo criado' });
}));
app.put('/api/grupos/:id', requirePerfil(['SUPERVISOR','ESTOQUE','COMPRAS']), asyncHandler(async (req, res) => {
  const { grupo } = req.body;
  await pool.query('UPDATE grupos SET grupo=? WHERE id_grupo=?', [grupo, req.params.id]);
  res.json({ mensagem: 'Grupo atualizado' });
}));
app.delete('/api/grupos/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM grupos WHERE id_grupo=?', [req.params.id]);
  res.json({ mensagem: 'Grupo removido' });
}));

app.get('/api/marcas',         requireAuth, asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM marcas ORDER BY marca');            res.json(r); }));
app.post('/api/marcas', requirePerfil(['SUPERVISOR','ESTOQUE','COMPRAS']), validate(schemas.marca), asyncHandler(async (req, res) => {
  const { marca } = req.body;
  if (!marca) return res.status(400).json({ error: 'Nome da marca é obrigatório' });
  const [r] = await pool.query('INSERT INTO marcas (marca) VALUES (?)', [marca]);
  res.status(201).json({ id_marca: r.insertId, mensagem: 'Marca criada' });
}));
app.put('/api/marcas/:id', requirePerfil(['SUPERVISOR','ESTOQUE','COMPRAS']), asyncHandler(async (req, res) => {
  const { marca } = req.body;
  await pool.query('UPDATE marcas SET marca=? WHERE id_marca=?', [marca, req.params.id]);
  res.json({ mensagem: 'Marca atualizada' });
}));
app.delete('/api/marcas/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM marcas WHERE id_marca=?', [req.params.id]);
  res.json({ mensagem: 'Marca removida' });
}));
app.get('/api/perfis', requireAuth, asyncHandler(async (req, res) => {
  // perfis_acesso não é tabela — perfil é ENUM na tabela usuarios
  res.json([
    { id_perfil: 1, nome_perfil: 'ADMIN' },
    { id_perfil: 2, nome_perfil: 'SUPERVISOR' },
    { id_perfil: 3, nome_perfil: 'FINANCEIRO' },
    { id_perfil: 4, nome_perfil: 'ESTOQUE' },
    { id_perfil: 5, nome_perfil: 'COMPRAS' },
    { id_perfil: 6, nome_perfil: 'VENDAS' },
    { id_perfil: 7, nome_perfil: 'ATENDENTE' },
  ]);
}));
app.get('/api/formas-pagamento',    requireAuth, asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM formas_pagamento ORDER BY forma_pagamento'); res.json(r); }));
app.post('/api/formas-pagamento', requirePerfil(['SUPERVISOR','FINANCEIRO'], 'financeiro:condicoesPagamento'), validate(schemas.forma_pagamento), asyncHandler(async (req, res) => {
  const { forma_pagamento, ativo } = req.body;
  if (!forma_pagamento) return res.status(400).json({ error: 'Nome da forma de pagamento é obrigatório' });
  const [r] = await pool.query('INSERT INTO formas_pagamento (forma_pagamento,ativo) VALUES (?,?)', [forma_pagamento, ativo !== false]);
  res.status(201).json({ id_forma_pagamento: r.insertId, mensagem: 'Forma de pagamento criada' });
}));
app.put('/api/formas-pagamento/:id', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.forma_pagamento);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE formas_pagamento SET ${set} WHERE id_forma_pagamento = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Forma de pagamento atualizada' });
}));
app.delete('/api/formas-pagamento/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM formas_pagamento WHERE id_forma_pagamento=?', [req.params.id]);
  res.json({ mensagem: 'Forma de pagamento removida' });
}));

// Valida a lista de parcelas de uma condição de pagamento: cada uma precisa de
// forma de pagamento, e a soma dos percentuais tem que fechar em 100% (com folga
// de arredondamento) — senão gerarParcelas() geraria contas que não batem com o total.
function validarParcelasCondicao(parcelas) {
  if (!Array.isArray(parcelas) || !parcelas.length) return 'Informe ao menos uma parcela';
  for (const p of parcelas) {
    if (!p.id_forma_pagamento) return 'Toda parcela precisa de uma forma de pagamento';
    if (p.percentual === undefined || p.percentual === null || isNaN(parseFloat(p.percentual)))
      return 'Toda parcela precisa de um percentual';
  }
  const soma = parcelas.reduce((s, p) => s + parseFloat(p.percentual || 0), 0);
  if (Math.abs(soma - 100) > 0.05) return `A soma dos percentuais das parcelas precisa ser 100% (está em ${soma.toFixed(2)}%)`;
  return null;
}

app.get('/api/condicoes-pagamento', requireAuth, asyncHandler(async (req, res) => { const [r] = await pool.query('SELECT * FROM condicoes_pagamento ORDER BY condicao_pagamento'); res.json(r); }));
app.get('/api/condicoes-pagamento/:id', requireAuth, asyncHandler(async (req, res) => {
  const [[condicao]] = await pool.query('SELECT * FROM condicoes_pagamento WHERE id_condicao_pagamento = ?', [req.params.id]);
  if (!condicao) return res.status(404).json({ error: 'Condição de pagamento não encontrada' });
  const [parcelas] = await pool.query(
    `SELECT cpp.*, fp.forma_pagamento FROM condicao_pagamento_parcelas cpp
     JOIN formas_pagamento fp ON fp.id_forma_pagamento = cpp.id_forma_pagamento
     WHERE cpp.id_condicao_pagamento = ? ORDER BY cpp.numero_parcela`,
    [req.params.id]
  );
  res.json({ ...condicao, parcelas });
}));
app.post('/api/condicoes-pagamento', requirePerfil(['SUPERVISOR','FINANCEIRO'], 'financeiro:condicoesPagamento'), validate(schemas.condicao_pagamento), asyncHandler(async (req, res) => {
  const { condicao_pagamento, juros, multa, desconto, ativo, parcelas } = req.body;
  if (!condicao_pagamento) return res.status(400).json({ error: 'Nome da condição de pagamento é obrigatório' });
  const erroParcelas = validarParcelasCondicao(parcelas);
  if (erroParcelas) return res.status(400).json({ error: erroParcelas });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(
      'INSERT INTO condicoes_pagamento (condicao_pagamento,quantidade_parcelas,juros,multa,desconto,ativo) VALUES (?,?,?,?,?,?)',
      [condicao_pagamento, parcelas.length, juros||0, multa||0, desconto||0, ativo !== false]
    );
    const id_condicao_pagamento = r.insertId;
    for (let i = 0; i < parcelas.length; i++) {
      const p = parcelas[i];
      await conn.query(
        'INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual) VALUES (?,?,?,?,?)',
        [id_condicao_pagamento, p.id_forma_pagamento, i + 1, p.dias_vencimento || 0, p.percentual]
      );
    }
    await conn.commit();
    res.status(201).json({ id_condicao_pagamento, mensagem: 'Condição de pagamento criada' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));
app.put('/api/condicoes-pagamento/:id', requirePerfil(['SUPERVISOR','FINANCEIRO'], 'financeiro:condicoesPagamento'), asyncHandler(async (req, res) => {
  const { parcelas } = req.body;
  if (parcelas !== undefined) {
    const erroParcelas = validarParcelasCondicao(parcelas);
    if (erroParcelas) return res.status(400).json({ error: erroParcelas });
  }
  const upd = buildUpdate(req.body, FIELDS.condicao_pagamento);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    if (upd) {
      const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
      await conn.query(`UPDATE condicoes_pagamento SET ${set} WHERE id_condicao_pagamento = ?`, [...upd.values, req.params.id]);
    }
    if (parcelas !== undefined) {
      await conn.query('DELETE FROM condicao_pagamento_parcelas WHERE id_condicao_pagamento = ?', [req.params.id]);
      for (let i = 0; i < parcelas.length; i++) {
        const p = parcelas[i];
        await conn.query(
          'INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual) VALUES (?,?,?,?,?)',
          [req.params.id, p.id_forma_pagamento, i + 1, p.dias_vencimento || 0, p.percentual]
        );
      }
      await conn.query('UPDATE condicoes_pagamento SET quantidade_parcelas = ? WHERE id_condicao_pagamento = ?', [parcelas.length, req.params.id]);
    }
    await conn.commit();
    res.json({ mensagem: 'Condição de pagamento atualizada' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));
app.delete('/api/condicoes-pagamento/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM condicoes_pagamento WHERE id_condicao_pagamento=?', [req.params.id]);
  res.json({ mensagem: 'Condição de pagamento removida' });
}));

// ─── CARGOS ────────────────────────────────────────────────────────────────────
app.get('/api/cargos', requireAuth, asyncHandler(async (req, res) => {
  const [r] = await pool.query('SELECT * FROM cargos ORDER BY cargo');
  res.json(r);
}));

app.post('/api/cargos', requirePerfil(['SUPERVISOR']), validate(schemas.cargo), asyncHandler(async (req, res) => {
  const { cargo, descricao } = req.body;
  const [result] = await pool.query('INSERT INTO cargos (cargo,descricao) VALUES (?,?)', [cargo, descricao || null]);
  res.status(201).json({ id_cargo: result.insertId, mensagem: 'Cargo criado' });
}));

app.put('/api/cargos/:id', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.cargo);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE cargos SET ${set} WHERE id_cargo = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Cargo atualizado' });
}));

app.delete('/api/cargos/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM cargos WHERE id_cargo=?', [req.params.id]);
  res.json({ mensagem: 'Cargo removido' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// FUNCIONÁRIOS (era: colaboradores)
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/funcionarios', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    'funcionarios f LEFT JOIN cargos c ON c.id_cargo = f.id_cargo',
    'f.*, c.cargo AS nome_cargo',
    ['f.funcionario', 'f.cpf_cnpj', 'c.cargo'],
    search, 'f.id_funcionario DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

app.get('/api/funcionarios/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    'SELECT f.*, c.cargo AS nome_cargo FROM funcionarios f LEFT JOIN cargos c ON c.id_cargo = f.id_cargo WHERE f.id_funcionario = ?',
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Funcionário não encontrado' });
  res.json(rows[0]);
}));

// CNH não é obrigatória em geral, mas passa a ser quando o cargo do funcionário é Motorista
// (casamento por nome do cargo, já que não há um campo "tipo" em cargos).
async function cargoExigeCnh(id_cargo) {
  if (!id_cargo) return false;
  const [[cargo]] = await pool.query('SELECT cargo FROM cargos WHERE id_cargo = ?', [id_cargo]);
  return !!(cargo && /motorista/i.test(cargo.cargo));
}

app.post('/api/funcionarios', requirePerfil(['SUPERVISOR'], 'sistema:colaboradores'), validate(schemas.funcionario), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const { funcionario, apelido, cpf_cnpj, registro_geral, cnh, data_nascimento, sexo,
    email, telefone, id_cargo, salario, logradouro, numero, complemento, bairro, cep,
    id_cidade, data_contratado, data_demitido, status } = req.body;
  if (!cnh && await cargoExigeCnh(id_cargo)) {
    return res.status(400).json({ error: 'CNH é obrigatória para o cargo de Motorista' });
  }
  const [r] = await pool.query(
    `INSERT INTO funcionarios
       (funcionario,apelido,cpf_cnpj,registro_geral,cnh,data_nascimento,sexo,email,telefone,
        id_cargo,salario,logradouro,numero,complemento,bairro,cep,id_cidade,data_contratado,data_demitido,status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [funcionario, apelido||null, cpf_cnpj, registro_geral||null, cnh||null, data_nascimento||null,
     sexo||null, email||null, telefone||null, id_cargo, salario||null,
     logradouro||null, numero||null, complemento||null, bairro||null, cep||null, id_cidade||null,
     data_contratado||null, data_demitido||null, status||'ATIVO']
  );
  res.status(201).json({ id_funcionario: r.insertId, mensagem: 'Funcionário cadastrado' });
}));

app.put('/api/funcionarios/:id', requirePerfil(['SUPERVISOR'], 'sistema:colaboradores'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.funcionario);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const [[atual]] = await pool.query('SELECT id_cargo, cnh FROM funcionarios WHERE id_funcionario = ?', [req.params.id]);
  if (!atual) return res.status(404).json({ error: 'Funcionário não encontrado' });
  const id_cargo_final = req.body.id_cargo !== undefined ? req.body.id_cargo : atual.id_cargo;
  const cnh_final      = req.body.cnh      !== undefined ? req.body.cnh      : atual.cnh;
  if (!cnh_final && await cargoExigeCnh(id_cargo_final)) {
    return res.status(400).json({ error: 'CNH é obrigatória para o cargo de Motorista' });
  }
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE funcionarios SET ${set} WHERE id_funcionario = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Funcionário atualizado' });
}));

app.delete('/api/funcionarios/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM funcionarios WHERE id_funcionario = ?', [req.params.id]);
  res.json({ mensagem: 'Funcionário removido' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// USUÁRIOS
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/usuarios', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT u.id_usuario, u.login, u.email_login, u.status, u.ultimo_acesso,
           u.perfil, u.permissoes_extra, u.two_factor_enabled,
           f.funcionario AS nome_funcionario, f.id_cargo
    FROM usuarios u
    LEFT JOIN funcionarios f ON f.id_funcionario = u.id_funcionario
    ORDER BY u.id_usuario DESC
  `);
  res.json(rows);
}));

app.post('/api/usuarios', requirePerfil(['SUPERVISOR']), validate(schemas.usuario), asyncHandler(async (req, res) => {
  const { login, senha, perfil, email_login, id_funcionario, status } = req.body;
  let permissoesExtra;
  try { permissoesExtra = validarPermissoesExtra(req.body.permissoes_extra); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  const hash = await bcrypt.hash(senha, 10);
  const [r] = await pool.query(
    'INSERT INTO usuarios (login,senha_hash,perfil,email_login,id_funcionario,status,permissoes_extra) VALUES (?,?,?,?,?,?,?)',
    [login, hash, perfil, email_login||null, id_funcionario||null, status||'ATIVO', JSON.stringify(permissoesExtra)]
  );
  res.status(201).json({ id_usuario: r.insertId, mensagem: 'Usuário criado' });
}));

app.put('/api/usuarios/:id', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const { login, senha, perfil, email_login, id_funcionario, status } = req.body;
  if (perfil !== undefined) {
    const PERFIS_VALIDOS = ['ADMIN','SUPERVISOR','FINANCEIRO','ESTOQUE','COMPRAS','VENDAS','ATENDENTE'];
    if (!PERFIS_VALIDOS.includes(perfil)) return res.status(400).json({ error: 'Perfil inválido' });
    if (perfil === 'ADMIN' && req.user.perfil !== 'ADMIN') {
      return res.status(403).json({ error: 'Apenas o ADMIN pode conceder o perfil ADMIN a um usuário' });
    }
  }
  const updates = {};
  if (login)          updates.login           = login;
  if (perfil)         updates.perfil          = perfil;
  if (email_login !== undefined) updates.email_login = email_login || null;
  if (id_funcionario !== undefined) updates.id_funcionario = id_funcionario || null;
  if (status)         updates.status          = status;
  if (senha) {
    if (senha.length < 8) return res.status(400).json({ error: 'Senha deve ter ao menos 8 caracteres' });
    updates.senha_hash = await bcrypt.hash(senha, 10);
  }
  const upd = buildUpdate(updates, [...FIELDS.usuario, 'senha_hash']);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  // Perfil, status ou senha mudaram — invalida qualquer token já emitido para esse usuário
  // (sem isso, um usuário rebaixado ou desativado continuava com acesso até o token expirar).
  const revoga = perfil !== undefined || status !== undefined || senha;
  const setFinal = revoga ? `${set}, token_version = token_version + 1` : set;
  const [[antes]] = await pool.query('SELECT perfil, status FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  await pool.query(`UPDATE usuarios SET ${setFinal} WHERE id_usuario = ?`, [...upd.values, req.params.id]);
  registrarAuditoria('usuarios', req.params.id, antes, { perfil, status }, req.user.id_usuario);
  res.json({ mensagem: 'Usuário atualizado' });
}));

app.delete('/api/usuarios/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  res.json({ mensagem: 'Usuário removido' });
}));

// Concede/revoga módulos extras a um usuário específico, além do que o perfil dele já libera.
app.get('/api/usuarios/:id/permissoes', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT permissoes_extra FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Usuário não encontrado' });
  res.json({ permissoes_extra: rows[0].permissoes_extra || [], modulos_disponiveis: MODULOS_EXTRA_VALIDOS });
}));
app.put('/api/usuarios/:id/permissoes', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  let permissoesExtra;
  try { permissoesExtra = validarPermissoesExtra(req.body.permissoes_extra); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  const [[antes]] = await pool.query('SELECT permissoes_extra FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  await pool.query(
    'UPDATE usuarios SET permissoes_extra = ?, token_version = token_version + 1 WHERE id_usuario = ?',
    [JSON.stringify(permissoesExtra), req.params.id]
  );
  registrarAuditoria(
    'usuarios', req.params.id,
    { permissoes_extra: JSON.stringify(antes?.permissoes_extra || []) },
    { permissoes_extra: JSON.stringify(permissoesExtra) },
    req.user.id_usuario
  );
  res.json({ mensagem: 'Permissões atualizadas', permissoes_extra: permissoesExtra });
}));

// Caso de recuperação: usuário perdeu o dispositivo do autenticador e não consegue mais
// logar — um supervisor desliga o 2FA dele (o próprio usuário reativa depois, se quiser).
app.post('/api/usuarios/:id/2fa/desativar', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const [[antes]] = await pool.query('SELECT two_factor_enabled FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  if (!antes) return res.status(404).json({ error: 'Usuário não encontrado' });
  await pool.query(
    'UPDATE usuarios SET two_factor_enabled = FALSE, two_factor_secret = NULL, token_version = token_version + 1 WHERE id_usuario = ?',
    [req.params.id]
  );
  registrarAuditoria(
    'usuarios', req.params.id,
    { two_factor_enabled: String(antes.two_factor_enabled) },
    { two_factor_enabled: 'false' },
    req.user.id_usuario
  );
  res.json({ mensagem: '2FA desativado para este usuário' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// CLIENTES
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/clientes/export.csv', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM clientes ORDER BY id_cliente');
  const header = Object.keys(rows[0] || {}).join(',') + '\n';
  const csv = rows.map((r) => Object.values(r).map((v) => `"${String(v ?? '').replace(/"/g,'""')}"`).join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="clientes.csv"');
  res.send(header + csv);
}));

app.get('/api/clientes', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    'clientes c LEFT JOIN cidades ci ON ci.id_cidade = c.id_cidade LEFT JOIN estados e ON e.id_estado = ci.id_estado',
    'c.*, ci.cidade, e.uf',
    ['c.cliente', 'c.cpf_cnpj'],
    search, 'c.id_cliente DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

app.get('/api/clientes/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM clientes WHERE id_cliente = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Cliente não encontrado' });
  res.json(rows[0]);
}));

app.post('/api/clientes', requirePerfil(['ATENDENTE','SUPERVISOR','FINANCEIRO','VENDAS'], 'cadastros:clientes'), validate(schemas.cliente), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const { cliente, nome_fantasia, cpf_cnpj, tipo, rg_ins_est, data_nascimento, email, telefone,
    celular, site, logradouro, numero, complemento, bairro, cep, id_cidade,
    limite_credito, id_condicao_pagamento, status, observacoes } = req.body;
  if (!telefone && !celular) return res.status(400).json({ error: 'Informe telefone ou celular' });
  const [r] = await pool.query(
    `INSERT INTO clientes
       (cliente,nome_fantasia,cpf_cnpj,tipo,rg_ins_est,data_nascimento,email,telefone,
        celular,site,logradouro,numero,complemento,bairro,cep,id_cidade,
        limite_credito,id_condicao_pagamento,status,observacoes)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [cliente, nome_fantasia||null, cpf_cnpj, tipo||'FISICA', rg_ins_est||null, data_nascimento||null,
     email||null, telefone||null, celular||null, site||null, logradouro||null, numero||null, complemento||null,
     bairro||null, cep||null, id_cidade||null, limite_credito||0,
     id_condicao_pagamento||null, status||'ATIVO', observacoes||null]
  );
  res.status(201).json({ id_cliente: r.insertId, mensagem: 'Cliente cadastrado' });
}));

// Importação em massa via CSV. Colunas esperadas (cabeçalho na 1ª linha):
// cliente,tipo,cpf_cnpj,email,telefone,cep,logradouro,numero,bairro
// Linhas inválidas são reportadas individualmente — as válidas são importadas mesmo assim.
app.post('/api/clientes/importar-csv', requirePerfil(['ATENDENTE','SUPERVISOR','FINANCEIRO','VENDAS'], 'cadastros:clientes'), upload.single('arquivo'), asyncHandler(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Envie um arquivo CSV no campo "arquivo"' });
  let linhas;
  try {
    linhas = parseCsv(req.file.buffer, { columns: true, skip_empty_lines: true, trim: true, bom: true });
  } catch (e) {
    return res.status(400).json({ error: `CSV inválido: ${e.message}` });
  }
  if (!linhas.length) return res.status(400).json({ error: 'CSV vazio ou sem cabeçalho reconhecido' });

  const resultado = { importados: 0, erros: [] };
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    const numLinha = i + 2;
    const cliente = (linha.cliente || '').trim();
    const docDigitos = (linha.cpf_cnpj || '').replace(/\D/g, '');
    if (!cliente) { resultado.erros.push({ linha: numLinha, erro: 'Campo "cliente" é obrigatório' }); continue; }
    const docValido = docDigitos.length === 11 ? validarCPF(docDigitos) : docDigitos.length === 14 ? validarCNPJ(docDigitos) : false;
    if (!docValido) { resultado.erros.push({ linha: numLinha, erro: 'CPF/CNPJ ausente ou inválido' }); continue; }
    try {
      await pool.query(
        `INSERT INTO clientes (cliente,tipo,cpf_cnpj,email,telefone,cep,logradouro,numero,bairro,status)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [cliente, docDigitos.length === 14 ? 'JURIDICA' : 'FISICA', docDigitos,
         linha.email || null, linha.telefone || null, (linha.cep || '').replace(/\D/g, '') || null,
         linha.logradouro || null, linha.numero || null, linha.bairro || null, 'ATIVO']
      );
      resultado.importados++;
    } catch (err) {
      resultado.erros.push({ linha: numLinha, erro: err.sqlMessage || err.message });
    }
  }
  res.json(resultado);
}));

app.put('/api/clientes/:id', requirePerfil(['ATENDENTE','SUPERVISOR','FINANCEIRO','VENDAS'], 'cadastros:clientes'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.cliente);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE clientes SET ${set} WHERE id_cliente = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Cliente atualizado' });
}));

app.delete('/api/clientes/:id', strictLimiter, requirePerfil(['ATENDENTE','SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM clientes WHERE id_cliente = ?', [req.params.id]);
  res.json({ mensagem: 'Cliente removido' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// FORNECEDORES
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/fornecedores', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    'fornecedores f LEFT JOIN cidades ci ON ci.id_cidade = f.id_cidade',
    'f.*, ci.cidade',
    ['f.fornecedor', 'f.cpf_cnpj', 'f.nome_fantasia'],
    search, 'f.id_fornecedor DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

app.get('/api/fornecedores/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM fornecedores WHERE id_fornecedor = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Fornecedor não encontrado' });
  res.json(rows[0]);
}));

app.post('/api/fornecedores', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS'], 'cadastros:fornecedores'), validate(schemas.fornecedor), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const { fornecedor, tipo, nome_fantasia, cpf_cnpj, registro_geral, email, telefone,
    site, contato_responsavel, logradouro, numero, complemento, bairro, cep, id_cidade,
    id_condicao_pagamento, status, observacoes } = req.body;
  const [r] = await pool.query(
    `INSERT INTO fornecedores
       (fornecedor,tipo,nome_fantasia,cpf_cnpj,registro_geral,email,telefone,site,
        contato_responsavel,logradouro,numero,complemento,bairro,cep,id_cidade,
        id_condicao_pagamento,status,observacoes)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [fornecedor, tipo||'JURIDICA', nome_fantasia||null, cpf_cnpj, registro_geral||null,
     email||null, telefone||null, site||null, contato_responsavel||null,
     logradouro||null, numero||null, complemento||null, bairro||null, cep||null,
     id_cidade||null, id_condicao_pagamento||null, status||'ATIVO', observacoes||null]
  );
  res.status(201).json({ id_fornecedor: r.insertId, mensagem: 'Fornecedor cadastrado' });
}));

app.put('/api/fornecedores/:id', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS'], 'cadastros:fornecedores'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.fornecedor);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE fornecedores SET ${set} WHERE id_fornecedor = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Fornecedor atualizado' });
}));

app.delete('/api/fornecedores/:id', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM fornecedores WHERE id_fornecedor = ?', [req.params.id]);
  res.json({ mensagem: 'Fornecedor removido' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// PRODUTOS
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/produtos', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    'produtos p LEFT JOIN marcas m ON m.id_marca = p.id_marca LEFT JOIN grupos g ON g.id_grupo = p.id_grupo',
    'p.*, m.marca, g.grupo',
    ['p.produto', 'p.codigo_barras', 'p.ncm'],
    search, 'p.id_produto DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

app.get('/api/produtos/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM produtos WHERE id_produto = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Produto não encontrado' });
  res.json(rows[0]);
}));

app.post('/api/produtos', requirePerfil(['ESTOQUE','SUPERVISOR','COMPRAS'], 'cadastros:produtos'), validate(schemas.produto), asyncHandler(async (req, res) => {
  const { produto, codigo_barras, id_marca, id_grupo, ncm, unidade,
    peso_bruto, peso_liquido, preco_venda, custo_medio, saldo_atual, estoque_minimo, status } = req.body;
  const [r] = await pool.query(
    `INSERT INTO produtos
       (produto,codigo_barras,id_marca,id_grupo,ncm,unidade,peso_bruto,peso_liquido,
        preco_venda,custo_medio,saldo_atual,estoque_minimo,status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [produto, codigo_barras||null, id_marca||null, id_grupo||null, ncm||null,
     unidade||null, peso_bruto||null, peso_liquido||null, preco_venda||0,
     custo_medio||0, saldo_atual||0, estoque_minimo||0, status||'ATIVO']
  );
  res.status(201).json({ id_produto: r.insertId, mensagem: 'Produto cadastrado' });
}));

// Importação em massa via CSV. Colunas esperadas (cabeçalho na 1ª linha):
// produto,codigo_barras,unidade,preco_venda,custo_medio,saldo_atual,estoque_minimo
// Linhas inválidas são reportadas individualmente — as válidas são importadas mesmo assim.
app.post('/api/produtos/importar-csv', requirePerfil(['ESTOQUE','SUPERVISOR','COMPRAS'], 'cadastros:produtos'), upload.single('arquivo'), asyncHandler(async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Envie um arquivo CSV no campo "arquivo"' });
  let linhas;
  try {
    linhas = parseCsv(req.file.buffer, { columns: true, skip_empty_lines: true, trim: true, bom: true });
  } catch (e) {
    return res.status(400).json({ error: `CSV inválido: ${e.message}` });
  }
  if (!linhas.length) return res.status(400).json({ error: 'CSV vazio ou sem cabeçalho reconhecido' });

  const resultado = { importados: 0, erros: [] };
  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    const numLinha = i + 2;
    const produto = (linha.produto || '').trim();
    if (!produto) { resultado.erros.push({ linha: numLinha, erro: 'Campo "produto" é obrigatório' }); continue; }
    try {
      await pool.query(
        `INSERT INTO produtos (produto,codigo_barras,unidade,preco_venda,custo_medio,saldo_atual,estoque_minimo,status)
         VALUES (?,?,?,?,?,?,?,?)`,
        [produto, linha.codigo_barras || null, linha.unidade || null,
         parseFloat(linha.preco_venda) || 0, parseFloat(linha.custo_medio) || 0,
         parseFloat(linha.saldo_atual) || 0, parseFloat(linha.estoque_minimo) || 0, 'ATIVO']
      );
      resultado.importados++;
    } catch (err) {
      resultado.erros.push({ linha: numLinha, erro: err.sqlMessage || err.message });
    }
  }
  res.json(resultado);
}));

app.put('/api/produtos/:id', requirePerfil(['ESTOQUE','SUPERVISOR','COMPRAS'], 'cadastros:produtos'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.produto);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  const [[antes]] = await pool.query('SELECT preco_venda, custo_medio FROM produtos WHERE id_produto = ?', [req.params.id]);
  await pool.query(`UPDATE produtos SET ${set} WHERE id_produto = ?`, [...upd.values, req.params.id]);
  registrarAuditoria('produtos', req.params.id, antes,
    { preco_venda: req.body.preco_venda, custo_medio: req.body.custo_medio }, req.user.id_usuario);
  res.json({ mensagem: 'Produto atualizado' });
}));

app.delete('/api/produtos/:id', strictLimiter, requirePerfil(['ESTOQUE','SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM produtos WHERE id_produto = ?', [req.params.id]);
  res.json({ mensagem: 'Produto removido' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// NF-e
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/nfe', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    `nfe n
     LEFT JOIN fornecedores f ON f.id_fornecedor = n.id_fornecedor
     LEFT JOIN clientes c ON c.id_cliente = n.id_cliente`,
    'n.*, f.fornecedor, c.cliente',
    ['f.fornecedor', 'c.cliente', 'n.chave_acesso'],
    search, 'n.id_nfe DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

app.get('/api/nfe/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM nfe WHERE id_nfe = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'NF-e não encontrada' });
  res.json(rows[0]);
}));

app.post('/api/nfe', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS','VENDAS'], 'operacoes:vendas'), validate(schemas.nfe), asyncHandler(async (req, res) => {
  const { tipo_operacao, numero, serie, modelo, id_fornecedor, id_cliente,
    id_venda, natureza_operacao, chave_acesso, protocolo,
    data_emissao, data_entrada_saida, base_calc_icms, valor_icms, base_calc_icms_st,
    valor_icms_st, valor_ipi, valor_frete, valor_seguro, valor_desconto, outras_despesas,
    valor_produtos, valor_total, id_transportador, id_veiculo, modalidade_frete,
    status, info_complementar, id_condicao_pagamento } = req.body;

  if (!tipo_operacao || !numero || !serie || !modelo)
    return res.status(400).json({ error: 'Campos obrigatórios: tipo_operacao, numero, serie, modelo' });
  if (tipo_operacao === 'ENTRADA' && !id_fornecedor)
    return res.status(400).json({ error: 'NF-e de entrada exige id_fornecedor' });
  if (tipo_operacao === 'SAIDA' && !id_cliente)
    return res.status(400).json({ error: 'NF-e de saída exige id_cliente' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(
      `INSERT INTO nfe
         (tipo_operacao,numero,serie,modelo,id_fornecedor,id_cliente,id_venda,
          natureza_operacao,chave_acesso,protocolo,data_emissao,data_entrada_saida,
          base_calc_icms,valor_icms,base_calc_icms_st,valor_icms_st,valor_ipi,valor_frete,
          valor_seguro,valor_desconto,outras_despesas,valor_produtos,valor_total,
          id_transportador,id_veiculo,modalidade_frete,status,info_complementar,id_usuario)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [tipo_operacao, numero, serie, modelo, id_fornecedor||null, id_cliente||null,
       id_venda||null, natureza_operacao||'VENDA',
       chave_acesso||null, protocolo||null, data_emissao||null, data_entrada_saida||null,
       base_calc_icms||0, valor_icms||0, base_calc_icms_st||0, valor_icms_st||0,
       valor_ipi||0, valor_frete||0, valor_seguro||0, valor_desconto||0, outras_despesas||0,
       valor_produtos||0, valor_total||0, id_transportador||null, id_veiculo||null,
       modalidade_frete ?? 9, status||'DIGITACAO', info_complementar||null, req.user.id_usuario||null]
    );
    const id_nfe = r.insertId;

    // Gera parcelas em contas_pagar para NF-e de ENTRADA com condição de pagamento
    if (tipo_operacao === 'ENTRADA' && id_condicao_pagamento) {
      await gerarParcelas(conn, {
        tabela: 'contas_pagar', colunaRef: 'id_nfe', idRef: id_nfe,
        id_condicao_pagamento, valor_total: valor_total || 0,
      });
    }
    await conn.commit();
    res.status(201).json({ id_nfe, mensagem: 'NF-e cadastrada' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

app.put('/api/nfe/:id', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.nfe);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE nfe SET ${set} WHERE id_nfe = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'NF-e atualizada' });
}));

app.delete('/api/nfe/:id', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM nfe WHERE id_nfe = ?', [req.params.id]);
  res.json({ mensagem: 'NF-e removida' });
}));

// ─── ITENS DA NF-e ─────────────────────────────────────────────────────────────
app.get('/api/nfe/:id/itens', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT i.*, p.produto, p.unidade FROM itens_nfe i
     JOIN produtos p ON p.id_produto = i.id_produto
     WHERE i.id_nfe = ? ORDER BY i.id_produto`,
    [req.params.id]
  );
  res.json(rows);
}));

app.post('/api/nfe/:id/itens', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS','VENDAS'], 'operacoes:vendas'), validate(schemas.nfe_item), asyncHandler(async (req, res) => {
  const { id_produto, cfop, csosn, quantidade, valor_unitario, valor_desconto,
    aliquota_icms, valor_icms, base_calc_icms, aliquota_ipi, valor_ipi } = req.body;
  if (!id_produto || !quantidade) return res.status(400).json({ error: 'id_produto e quantidade são obrigatórios' });
  const [[{ proximo_num }]] = await pool.query(
    'SELECT COALESCE(MAX(num_item), 0) + 1 AS proximo_num FROM itens_nfe WHERE id_nfe = ?', [req.params.id]
  );
  await pool.query(
    `INSERT INTO itens_nfe
       (id_nfe,num_item,id_produto,cfop,csosn,quantidade,valor_unitario,valor_desconto,
        aliquota_icms,valor_icms,base_calc_icms,aliquota_ipi,valor_ipi)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [req.params.id, proximo_num, id_produto, cfop||null, csosn||null, quantidade, valor_unitario||0,
     valor_desconto||0, aliquota_icms||0, valor_icms||0, base_calc_icms||0, aliquota_ipi||0, valor_ipi||0]
  );
  res.status(201).json({ mensagem: 'Item adicionado à NF-e' });
}));

app.delete('/api/nfe/:id/itens/:numItem', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM itens_nfe WHERE id_nfe = ? AND num_item = ?', [req.params.id, req.params.numItem]);
  res.json({ mensagem: 'Item removido' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// VENDAS
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/vendas/export.csv', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    `SELECT v.*, c.cliente FROM vendas v JOIN clientes c ON c.id_cliente = v.id_cliente ORDER BY v.id_venda`
  );
  const header = Object.keys(rows[0] || {}).join(',') + '\n';
  const csv = rows.map((r) => Object.values(r).map((v) => `"${String(v ?? '').replace(/"/g,'""')}"`).join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="vendas.csv"');
  res.send(header + csv);
}));

app.get('/api/vendas', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    `vendas v
     JOIN clientes c ON c.id_cliente = v.id_cliente
     LEFT JOIN funcionarios f ON f.id_funcionario = v.id_funcionario`,
    'v.*, c.cliente, f.funcionario',
    ['c.cliente'],
    search, 'v.id_venda DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

app.get('/api/vendas/:id', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM vendas WHERE id_venda = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Venda não encontrada' });
  const [itens] = await pool.query(
    'SELECT i.*, p.produto FROM itens_venda i JOIN produtos p ON p.id_produto = i.id_produto WHERE i.id_venda = ?',
    [req.params.id]
  );
  res.json({ ...rows[0], itens });
}));

app.post('/api/vendas', requirePerfil(['ATENDENTE','SUPERVISOR','VENDAS','FINANCEIRO'], 'operacoes:vendas'), validate(schemas.venda), asyncHandler(async (req, res) => {
  const { venda: vendaData, itens } = req.body;
  if (!vendaData || !Array.isArray(itens) || !itens.length)
    return res.status(400).json({ error: 'Informe os dados da venda e ao menos um item' });
  if (!vendaData.id_cliente || !vendaData.id_funcionario)
    return res.status(400).json({ error: 'id_cliente e id_funcionario são obrigatórios' });

  const [[cliRow]] = await pool.query('SELECT id_cliente FROM clientes WHERE id_cliente = ?', [vendaData.id_cliente]);
  if (!cliRow) return res.status(400).json({ error: 'Cliente não encontrado' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Valida estoque e trava os produtos
    for (const it of itens) {
      const [prodRows] = await conn.query(
        'SELECT saldo_atual, produto FROM produtos WHERE id_produto = ? FOR UPDATE', [it.id_produto]
      );
      if (!prodRows.length) { await conn.rollback(); return res.status(404).json({ error: `Produto ${it.id_produto} não encontrado` }); }
      if (parseFloat(prodRows[0].saldo_atual) < parseFloat(it.quantidade)) {
        await conn.rollback();
        return res.status(400).json({ error: `Estoque insuficiente para "${prodRows[0].produto}". Disponível: ${prodRows[0].saldo_atual}` });
      }
    }

    const { id_cliente, id_funcionario, id_condicao_pagamento, status,
      valor_bruto, valor_desconto, valor_frete, valor_total, observacoes } = vendaData;

    const [rv] = await conn.query(
      `INSERT INTO vendas
         (id_cliente,id_funcionario,id_condicao_pagamento,id_usuario,status,
          valor_bruto,valor_desconto,valor_frete,valor_total,observacoes)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [id_cliente, id_funcionario, id_condicao_pagamento||null, req.user.id_usuario,
       status||'CONFIRMADA', valor_bruto||0, valor_desconto||0, valor_frete||0,
       valor_total||0, observacoes||null]
    );
    const id_venda = rv.insertId;

    for (let idx = 0; idx < itens.length; idx++) {
      const it = itens[idx];
      const { id_produto, quantidade, preco_unitario_aplicado, valor_desconto: desc } = it;
      await conn.query(
        'INSERT INTO itens_venda (id_venda,num_item,id_produto,quantidade,preco_unitario_aplicado,valor_desconto) VALUES (?,?,?,?,?,?)',
        [id_venda, idx + 1, id_produto, quantidade, preco_unitario_aplicado||0, desc||0]
      );
      // O trigger trg_mov_estoque_ai atualiza saldo_atual automaticamente
      await conn.query(
        `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_venda,id_usuario)
         VALUES (?,?,?,?,?,?)`,
        [id_produto, 'SAIDA', 'VENDA', quantidade, id_venda, req.user.id_usuario||null]
      );
    }

    // Gera parcelas em contas_receber com base na condição de pagamento
    if (id_condicao_pagamento) {
      await gerarParcelas(conn, {
        tabela: 'contas_receber', colunaRef: 'id_venda', idRef: id_venda,
        id_condicao_pagamento, valor_total: valor_total || 0,
      });
    }

    await conn.commit();
    res.status(201).json({ id_venda, mensagem: 'Venda registrada com sucesso' });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}));

app.put('/api/vendas/:id', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  if (req.body.status === 'CANCELADA') {
    return res.status(400).json({ error: 'Use POST /api/vendas/:id/cancelar para cancelar uma venda (estorna estoque e parcelas)' });
  }
  const upd = buildUpdate(req.body, FIELDS.venda);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await pool.query(`UPDATE vendas SET ${set} WHERE id_venda = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Venda atualizada' });
}));

// Cancela uma venda: estorna o estoque de cada item (ENTRADA compensatória) e
// cancela as parcelas de contas_receber ainda em aberto — sem isso, cancelar uma
// venda deixava o estoque "encolhido" para sempre e a parcela cobrando um valor já cancelado.
app.post('/api/vendas/:id/cancelar', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[venda]] = await conn.query('SELECT * FROM vendas WHERE id_venda = ? FOR UPDATE', [req.params.id]);
    if (!venda) { await conn.rollback(); return res.status(404).json({ error: 'Venda não encontrada' }); }
    if (venda.status === 'CANCELADA') { await conn.rollback(); return res.status(400).json({ error: 'Venda já está cancelada' }); }

    const [itens] = await conn.query('SELECT * FROM itens_venda WHERE id_venda = ?', [req.params.id]);
    for (const it of itens) {
      await conn.query(
        'INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_venda,id_usuario) VALUES (?,?,?,?,?,?)',
        [it.id_produto, 'ENTRADA', 'DEVOLUCAO', it.quantidade, req.params.id, req.user.id_usuario || null]
      );
    }
    await conn.query(
      "UPDATE contas_receber SET status='CANCELADA' WHERE id_venda=? AND status='ABERTA'",
      [req.params.id]
    );
    await conn.query("UPDATE vendas SET status='CANCELADA' WHERE id_venda=?", [req.params.id]);
    await conn.commit();
    res.json({ mensagem: 'Venda cancelada — estoque e parcelas estornados' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

// ═══════════════════════════════════════════════════════════════════════════════
// CONTAS A PAGAR
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/contas-pagar', requirePerfil(['FINANCEIRO','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT cp.*, n.numero AS numero_nfe, n.serie,
           f.fornecedor, fp.forma_pagamento
    FROM contas_pagar cp
    LEFT JOIN nfe n ON n.id_nfe = cp.id_nfe
    LEFT JOIN fornecedores f ON f.id_fornecedor = n.id_fornecedor
    LEFT JOIN formas_pagamento fp ON fp.id_forma_pagamento = cp.id_forma_pagamento
    ORDER BY cp.vencimento ASC
  `);
  res.json(rows);
}));

app.put('/api/contas-pagar/:idNfe/:numParcela', requirePerfil(['FINANCEIRO','SUPERVISOR'], 'financeiro:contasPagar'), asyncHandler(async (req, res) => {
  const { status, data_pagamento } = req.body;
  await pool.query(
    'UPDATE contas_pagar SET status=?, data_pagamento=? WHERE id_nfe=? AND numero_parcela=?',
    [status||'PAGA', data_pagamento||null, req.params.idNfe, req.params.numParcela]
  );
  res.json({ mensagem: 'Conta a pagar atualizada' });
}));
app.delete('/api/contas-pagar/:idNfe/:numParcela', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM contas_pagar WHERE id_nfe=? AND numero_parcela=?', [req.params.idNfe, req.params.numParcela]);
  res.json({ mensagem: 'Conta a pagar removida' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// CONTAS A RECEBER
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/contas-receber', requirePerfil(['FINANCEIRO','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT cr.*, c.cliente, fp.forma_pagamento
    FROM contas_receber cr
    JOIN vendas v ON v.id_venda = cr.id_venda
    JOIN clientes c ON c.id_cliente = v.id_cliente
    JOIN formas_pagamento fp ON fp.id_forma_pagamento = cr.id_forma_pagamento
    ORDER BY cr.vencimento ASC
  `);
  res.json(rows);
}));

app.put('/api/contas-receber/:idVenda/:numParcela', requirePerfil(['FINANCEIRO','SUPERVISOR'], 'financeiro:contasReceber'), asyncHandler(async (req, res) => {
  const { status, data_recebimento } = req.body;
  await pool.query(
    'UPDATE contas_receber SET status=?, data_recebimento=? WHERE id_venda=? AND numero_parcela=?',
    [status||'RECEBIDA', data_recebimento||null, req.params.idVenda, req.params.numParcela]
  );
  res.json({ mensagem: 'Conta a receber atualizada' });
}));
app.delete('/api/contas-receber/:idVenda/:numParcela', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM contas_receber WHERE id_venda=? AND numero_parcela=?', [req.params.idVenda, req.params.numParcela]);
  res.json({ mensagem: 'Conta a receber removida' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// ESTOQUE / MOVIMENTAÇÃO (KARDEX)
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/estoque', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT p.id_produto, p.produto, p.unidade, p.saldo_atual, p.estoque_minimo,
           p.preco_venda, p.custo_medio, p.status,
           m.marca, g.grupo
    FROM produtos p
    LEFT JOIN marcas m ON m.id_marca = p.id_marca
    LEFT JOIN grupos g ON g.id_grupo = p.id_grupo
    WHERE p.status = 'ATIVO'
    ORDER BY p.saldo_atual ASC
  `);
  res.json(rows);
}));

app.get('/api/estoque/:id/movimentos', asyncHandler(async (req, res) => {
  const [rows] = await pool.query(
    'SELECT * FROM movimentacao_estoque WHERE id_produto = ? ORDER BY data_inclusao DESC LIMIT 100',
    [req.params.id]
  );
  res.json(rows);
}));

app.post('/api/estoque/ajuste', requirePerfil(['ESTOQUE','SUPERVISOR'], 'operacoes:estoque'), validate(schemas.estoque_ajuste), asyncHandler(async (req, res) => {
  const { id_produto, quantidade, tipo_movimento, custo_unitario } = req.body;
  if (!id_produto || !quantidade || !tipo_movimento)
    return res.status(400).json({ error: 'id_produto, quantidade e tipo_movimento são obrigatórios' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [prodRows] = await conn.query('SELECT saldo_atual FROM produtos WHERE id_produto = ? FOR UPDATE', [id_produto]);
    if (!prodRows.length) { await conn.rollback(); return res.status(404).json({ error: 'Produto não encontrado' }); }

    const delta = tipo_movimento === 'SAIDA' ? -Math.abs(quantidade) : Math.abs(quantidade);
    const novoSaldo = parseFloat(prodRows[0].saldo_atual) + delta;
    if (novoSaldo < 0) { await conn.rollback(); return res.status(400).json({ error: 'Ajuste resultaria em estoque negativo' }); }

    // O trigger trg_mov_estoque_ai atualiza saldo_atual automaticamente
    await conn.query(
      `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,custo_unitario,id_usuario)
       VALUES (?,?,?,?,?,?)`,
      [id_produto, tipo_movimento, 'AJUSTE', Math.abs(quantidade), custo_unitario||null, req.user.id_usuario||null]
    );
    await conn.commit();
    res.json({ mensagem: 'Ajuste realizado', saldo_apos: novoSaldo });
  } catch (err) {
    await conn.rollback(); throw err;
  } finally {
    conn.release();
  }
}));

// ═══════════════════════════════════════════════════════════════════════════════
// DASHBOARD
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/dashboard/resumo', asyncHandler(async (req, res) => {
  const [[totais]] = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM produtos WHERE status = 'ATIVO')           AS total_produtos,
      (SELECT COUNT(*) FROM clientes WHERE status = 'ATIVO')           AS total_clientes,
      (SELECT COUNT(*) FROM fornecedores WHERE status = 'ATIVO')       AS total_fornecedores,
      (SELECT COUNT(*) FROM funcionarios WHERE status = 'ATIVO')       AS total_funcionarios,
      (SELECT COUNT(*) FROM vendas WHERE status != 'CANCELADA')        AS total_vendas,
      (SELECT COALESCE(SUM(valor_total),0) FROM vendas WHERE status = 'CONFIRMADA' OR status = 'FATURADA') AS faturamento_total,
      (SELECT COALESCE(SUM(saldo_atual),0) FROM produtos WHERE status = 'ATIVO')  AS total_estoque,
      (SELECT COUNT(*) FROM produtos WHERE saldo_atual <= estoque_minimo AND status = 'ATIVO') AS produtos_criticos
  `);

  const [ultimasVendas] = await pool.query(`
    SELECT v.id_venda, v.data_venda, v.valor_total, v.status, c.cliente
    FROM vendas v JOIN clientes c ON c.id_cliente = v.id_cliente
    ORDER BY v.id_venda DESC LIMIT 5
  `);

  const [produtosCriticos] = await pool.query(`
    SELECT id_produto, produto, saldo_atual, estoque_minimo
    FROM produtos WHERE saldo_atual <= estoque_minimo AND status = 'ATIVO'
    ORDER BY saldo_atual ASC LIMIT 10
  `);

  const [contasPendentes] = await pool.query(`
    SELECT COUNT(*) AS qtd, COALESCE(SUM(valor),0) AS total
    FROM contas_pagar WHERE status = 'ABERTA'
  `);

  const [contasReceber] = await pool.query(`
    SELECT COUNT(*) AS qtd, COALESCE(SUM(valor),0) AS total
    FROM contas_receber WHERE status = 'ABERTA'
  `);

  res.json({
    ...totais,
    ultimas_vendas: ultimasVendas,
    lista_produtos_criticos: produtosCriticos,
    contas_pagar_pendentes: contasPendentes[0],
    contas_receber_pendentes: contasReceber[0],
  });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// NOTIFICAÇÕES INTERNAS
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/notificacoes', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  const [rows] = await pool.query(
    `SELECT * FROM notificacoes
     WHERE (id_usuario_destino IS NULL OR id_usuario_destino = ?)
     ORDER BY criado_em DESC LIMIT 50`,
    [uid]
  );
  res.json(rows);
}));

app.get('/api/notificacoes/nao-lidas', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  const [[{ total }]] = await pool.query(
    `SELECT COUNT(*) AS total FROM notificacoes
     WHERE lida = 0 AND (id_usuario_destino IS NULL OR id_usuario_destino = ?)`,
    [uid]
  );
  res.json({ total });
}));

app.post('/api/notificacoes', requirePerfil(['ADMIN','SUPERVISOR']), validate(schemas.notificacao), asyncHandler(async (req, res) => {
  const { tipo, titulo, mensagem, id_usuario_destino } = req.body;
  if (!titulo) return res.status(400).json({ error: 'Título é obrigatório' });
  const [r] = await pool.query(
    'INSERT INTO notificacoes (tipo,titulo,mensagem,id_usuario_destino) VALUES (?,?,?,?)',
    [tipo || 'SISTEMA', titulo, mensagem || null, id_usuario_destino || null]
  );
  res.status(201).json({ id: r.insertId, mensagem: 'Notificação criada' });
}));

app.put('/api/notificacoes/:id/lida', asyncHandler(async (req, res) => {
  await pool.query('UPDATE notificacoes SET lida = 1 WHERE id = ?', [req.params.id]);
  res.json({ mensagem: 'Marcada como lida' });
}));

app.put('/api/notificacoes/lidas-todas', asyncHandler(async (req, res) => {
  const uid = req.user.id_usuario ?? null;
  await pool.query(
    'UPDATE notificacoes SET lida = 1 WHERE id_usuario_destino IS NULL OR id_usuario_destino = ?',
    [uid]
  );
  res.json({ mensagem: 'Todas marcadas como lidas' });
}));

app.delete('/api/notificacoes/:id', asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM notificacoes WHERE id = ?', [req.params.id]);
  res.json({ mensagem: 'Notificação removida' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// METAS / KPIs
// ═══════════════════════════════════════════════════════════════════════════════
async function _calcularProgresso(tipo, inicio, fim) {
  try {
    if (tipo === 'FATURAMENTO') {
      const [[r]] = await pool.query(
        `SELECT COALESCE(SUM(valor_total),0) AS valor FROM vendas
         WHERE status IN ('CONFIRMADA','FATURADA') AND DATE(data_venda) BETWEEN ? AND ?`,
        [inicio, fim]
      );
      return parseFloat(r.valor);
    }
    if (tipo === 'VENDAS') {
      const [[r]] = await pool.query(
        `SELECT COUNT(*) AS valor FROM vendas
         WHERE status != 'CANCELADA' AND DATE(data_venda) BETWEEN ? AND ?`,
        [inicio, fim]
      );
      return parseFloat(r.valor);
    }
    if (tipo === 'CLIENTES_NOVOS') {
      const [[r]] = await pool.query(
        `SELECT COUNT(*) AS valor FROM clientes
         WHERE DATE(data_inclusao) BETWEEN ? AND ?`,
        [inicio, fim]
      );
      return parseFloat(r.valor);
    }
    if (tipo === 'ESTOQUE') {
      const [[r]] = await pool.query(
        `SELECT COUNT(*) AS valor FROM produtos
         WHERE saldo_atual >= estoque_minimo AND status = 'ATIVO'`
      );
      return parseFloat(r.valor);
    }
  } catch { /* silencioso */ }
  return 0;
}

app.get('/api/metas', asyncHandler(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM metas ORDER BY criado_em DESC');
  const result = await Promise.all(rows.map(async (m) => {
    const valor_atual = await _calcularProgresso(m.tipo, m.periodo_inicio, m.periodo_fim);
    const pct = m.valor_meta > 0 ? Math.min(100, Math.round((valor_atual / m.valor_meta) * 100)) : 0;
    return { ...m, valor_atual, percentual: pct };
  }));
  res.json(result);
}));

app.post('/api/metas', requirePerfil(['ADMIN','SUPERVISOR']), validate(schemas.meta), asyncHandler(async (req, res) => {
  const { titulo, tipo, valor_meta, periodo_inicio, periodo_fim } = req.body;
  if (!titulo || !valor_meta || !periodo_inicio || !periodo_fim)
    return res.status(400).json({ error: 'Título, valor, início e fim são obrigatórios' });
  const [r] = await pool.query(
    'INSERT INTO metas (titulo,tipo,valor_meta,periodo_inicio,periodo_fim) VALUES (?,?,?,?,?)',
    [titulo, tipo || 'FATURAMENTO', valor_meta, periodo_inicio, periodo_fim]
  );
  res.status(201).json({ id_meta: r.insertId, mensagem: 'Meta criada' });
}));

app.put('/api/metas/:id', requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  const { titulo, tipo, valor_meta, periodo_inicio, periodo_fim, ativo } = req.body;
  await pool.query(
    'UPDATE metas SET titulo=?,tipo=?,valor_meta=?,periodo_inicio=?,periodo_fim=?,ativo=? WHERE id_meta=?',
    [titulo, tipo || 'FATURAMENTO', valor_meta, periodo_inicio, periodo_fim, ativo !== false ? 1 : 0, req.params.id]
  );
  res.json({ mensagem: 'Meta atualizada' });
}));

app.delete('/api/metas/:id', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM metas WHERE id_meta=?', [req.params.id]);
  res.json({ mensagem: 'Meta removida' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// TOKENS DE API
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/tokens', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT t.id, t.nome, t.escopo, t.id_usuario, t.ativo, t.ultimo_uso, t.expira_em, t.criado_em,
           u.login AS usuario_login
    FROM api_tokens t
    LEFT JOIN usuarios u ON u.id_usuario = t.id_usuario
    ORDER BY t.criado_em DESC
  `);
  // O valor do token nunca é retornado depois da criação — só o hash fica salvo, e não é reversível.
  res.json(rows);
}));

app.post('/api/tokens', requirePerfil(['ADMIN']), validate(schemas.api_token), asyncHandler(async (req, res) => {
  const { nome, escopo, expira_em } = req.body;
  if (!nome) return res.status(400).json({ error: 'Nome do token é obrigatório' });
  const token = crypto.randomBytes(32).toString('hex');
  // Só o hash SHA-256 é persistido — se o banco vazar, os tokens não são reutilizáveis
  // (o token em si já tem 256 bits de entropia, então SHA-256 simples é adequado aqui,
  // diferente de senha de usuário, que precisa de bcrypt por causa da baixa entropia humana).
  const tokenHash = hashApiToken(token);
  const [r] = await pool.query(
    'INSERT INTO api_tokens (nome,token,escopo,id_usuario,expira_em) VALUES (?,?,?,?,?)',
    [nome, tokenHash, escopo || 'LEITURA', req.user.id_usuario || null, expira_em || null]
  );
  // Retorna o token completo UMA VEZ — depois disso só o hash existe, e não é reversível.
  res.status(201).json({ id: r.insertId, token, mensagem: 'Token gerado. Guarde-o agora — não será exibido novamente.' });
}));

app.delete('/api/tokens/:id', requirePerfil(['ADMIN']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM api_tokens WHERE id=?', [req.params.id]);
  res.json({ mensagem: 'Token revogado' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// ORÇAMENTOS
// ═══════════════════════════════════════════════════════════════════════════════
// Incrementa e lê um contador atômico dentro da transação em curso (UPDATE trava a
// linha até o commit/rollback), evitando que duas requisições concorrentes recebam
// o mesmo próximo número (o que antes só falhava tarde, na UNIQUE KEY, com erro feio).
async function proximoNumero(conn, nome) {
  await conn.query('UPDATE contadores SET valor = valor + 1 WHERE nome = ?', [nome]);
  const [[row]] = await conn.query('SELECT valor FROM contadores WHERE nome = ?', [nome]);
  return row.valor;
}

// Gera as parcelas de uma condição de pagamento em contas_pagar/contas_receber.
// A última parcela recebe o valor restante exato (em vez de valor*percentual/100),
// absorvendo o arredondamento das demais — assim a soma das parcelas nunca fica
// alguns centavos abaixo do valor_total (ex.: 3x 33,33% de R$100 fechando em R$99,99).
async function gerarParcelas(conn, { tabela, colunaRef, idRef, id_condicao_pagamento, valor_total }) {
  const [parcelas] = await conn.query(
    'SELECT * FROM condicao_pagamento_parcelas WHERE id_condicao_pagamento = ? ORDER BY numero_parcela',
    [id_condicao_pagamento]
  );
  if (!parcelas.length) return;
  const total = parseFloat(valor_total || 0);
  let acumulado = 0;
  for (let i = 0; i < parcelas.length; i++) {
    const p = parcelas[i];
    const dtVenc = new Date();
    dtVenc.setDate(dtVenc.getDate() + (p.dias_vencimento || 0));
    const vencimento = dataLocalISO(dtVenc);
    const ehUltima = i === parcelas.length - 1;
    const valorParcela = ehUltima
      ? (total - acumulado).toFixed(2)
      : ((total * parseFloat(p.percentual || 100)) / 100).toFixed(2);
    if (!ehUltima) acumulado += parseFloat(valorParcela);
    await conn.query(
      `INSERT INTO ${tabela} (${colunaRef}, numero_parcela, id_forma_pagamento, valor, vencimento) VALUES (?,?,?,?,?)`,
      [idRef, p.numero_parcela, p.id_forma_pagamento, valorParcela, vencimento]
    );
  }
}

app.get('/api/orcamentos', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const offset = (page - 1) * limit;
  const conds = []; const params = [];
  if (search) {
    conds.push('(c.cliente LIKE ? OR o.numero LIKE ? OR o.status LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const [[{ total }]] = await pool.query(
    `SELECT COUNT(*) AS total FROM orcamentos o JOIN clientes c ON c.id_cliente = o.id_cliente ${where}`, params);
  const [rows] = await pool.query(
    `SELECT o.*, c.cliente, f.funcionario AS vendedor
     FROM orcamentos o
     JOIN clientes c ON c.id_cliente = o.id_cliente
     LEFT JOIN funcionarios f ON f.id_funcionario = o.id_funcionario
     ${where} ORDER BY o.id_orcamento DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json({ data: rows, total, page, limit });
}));

app.get('/api/orcamentos/:id', asyncHandler(async (req, res) => {
  const [[orc]] = await pool.query(
    `SELECT o.*, c.cliente FROM orcamentos o JOIN clientes c ON c.id_cliente = o.id_cliente WHERE o.id_orcamento = ?`,
    [req.params.id]
  );
  if (!orc) return res.status(404).json({ error: 'Orçamento não encontrado' });
  const [itens] = await pool.query(
    `SELECT io.*, p.produto, p.unidade FROM itens_orcamento io JOIN produtos p ON p.id_produto = io.id_produto WHERE io.id_orcamento = ? ORDER BY io.num_item`,
    [req.params.id]
  );
  res.json({ ...orc, itens });
}));

app.post('/api/orcamentos', requirePerfil(['ADMIN','SUPERVISOR','VENDAS','ATENDENTE'], 'operacoes:orcamentos'), validate(schemas.orcamento), asyncHandler(async (req, res) => {
  const { id_cliente, id_funcionario, validade, valor_bruto, valor_desconto, valor_total, observacoes, itens } = req.body;
  if (!id_cliente) return res.status(400).json({ error: 'Cliente é obrigatório' });
  if (!itens?.length) return res.status(400).json({ error: 'Orçamento deve ter ao menos um item' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const numero = await proximoNumero(conn, 'orcamento');
    const [r] = await conn.query(
      `INSERT INTO orcamentos (numero,id_cliente,id_funcionario,validade,valor_bruto,valor_desconto,valor_total,observacoes)
       VALUES (?,?,?,?,?,?,?,?)`,
      [numero, id_cliente, id_funcionario || null, validade || null,
       valor_bruto || 0, valor_desconto || 0, valor_total || 0, observacoes || null]
    );
    const id_orcamento = r.insertId;
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      await conn.query(
        `INSERT INTO itens_orcamento (id_orcamento,num_item,id_produto,quantidade,preco_unitario,valor_desconto,valor_total)
         VALUES (?,?,?,?,?,?,?)`,
        [id_orcamento, i + 1, it.id_produto, it.quantidade, it.preco_unitario, it.valor_desconto || 0,
         (parseFloat(it.quantidade) * parseFloat(it.preco_unitario) - parseFloat(it.valor_desconto || 0))]
      );
    }
    await conn.commit();
    res.status(201).json({ id_orcamento, numero, mensagem: 'Orçamento criado' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

app.put('/api/orcamentos/:id/status', requirePerfil(['ADMIN','SUPERVISOR','VENDAS'], 'operacoes:orcamentos'), asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!['ABERTO','APROVADO','RECUSADO','EXPIRADO'].includes(status))
    return res.status(400).json({ error: 'Status inválido' });
  await pool.query('UPDATE orcamentos SET status=? WHERE id_orcamento=?', [status, req.params.id]);
  res.json({ mensagem: 'Status atualizado' });
}));

app.post('/api/orcamentos/:id/converter', requirePerfil(['ADMIN','SUPERVISOR','VENDAS'], 'operacoes:orcamentos'), asyncHandler(async (req, res) => {
  const { id_condicao_pagamento } = req.body;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // Trava a linha do orçamento para impedir que duas conversões concorrentes do
    // mesmo orçamento passem ambas pela checagem de status antes de qualquer uma commitar.
    const [[orc]] = await conn.query('SELECT * FROM orcamentos WHERE id_orcamento = ? FOR UPDATE', [req.params.id]);
    if (!orc) { await conn.rollback(); return res.status(404).json({ error: 'Orçamento não encontrado' }); }
    if (orc.status === 'CONVERTIDO') { await conn.rollback(); return res.status(400).json({ error: 'Orçamento já foi convertido' }); }
    if (orc.status === 'RECUSADO')   { await conn.rollback(); return res.status(400).json({ error: 'Não é possível converter orçamento recusado' }); }

    const [itens] = await conn.query('SELECT * FROM itens_orcamento WHERE id_orcamento = ?', [req.params.id]);
    if (!itens.length) { await conn.rollback(); return res.status(400).json({ error: 'Orçamento sem itens' }); }

    // Valida estoque
    for (const it of itens) {
      const [[p]] = await conn.query('SELECT saldo_atual, produto FROM produtos WHERE id_produto = ? FOR UPDATE', [it.id_produto]);
      if (!p) { await conn.rollback(); return res.status(404).json({ error: `Produto ${it.id_produto} não encontrado` }); }
      if (parseFloat(p.saldo_atual) < parseFloat(it.quantidade)) {
        await conn.rollback();
        return res.status(400).json({ error: `Estoque insuficiente para "${p.produto}". Disponível: ${p.saldo_atual}` });
      }
    }
    const [rv] = await conn.query(
      `INSERT INTO vendas (id_cliente,id_funcionario,id_condicao_pagamento,id_usuario,status,valor_bruto,valor_desconto,valor_frete,valor_total,observacoes)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [orc.id_cliente, orc.id_funcionario, id_condicao_pagamento || null, req.user.id_usuario,
       'CONFIRMADA', orc.valor_bruto, orc.valor_desconto, 0, orc.valor_total, orc.observacoes]
    );
    const id_venda = rv.insertId;
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      await conn.query(
        'INSERT INTO itens_venda (id_venda,num_item,id_produto,quantidade,preco_unitario_aplicado,valor_desconto) VALUES (?,?,?,?,?,?)',
        [id_venda, i + 1, it.id_produto, it.quantidade, it.preco_unitario, it.valor_desconto || 0]
      );
      await conn.query(
        'INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_venda,id_usuario) VALUES (?,?,?,?,?,?)',
        [it.id_produto, 'SAIDA', 'VENDA', it.quantidade, id_venda, req.user.id_usuario || null]
      );
    }
    await conn.query('UPDATE orcamentos SET status=?,id_venda=? WHERE id_orcamento=?', ['CONVERTIDO', id_venda, req.params.id]);
    await conn.commit();
    res.json({ id_venda, mensagem: 'Orçamento convertido em venda com sucesso' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

app.delete('/api/orcamentos/:id', strictLimiter, requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM orcamentos WHERE id_orcamento=?', [req.params.id]);
  res.json({ mensagem: 'Orçamento removido' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// PEDIDOS DE COMPRA
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/pedidos-compra', asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const offset = (page - 1) * limit;
  const conds = []; const params = [];
  if (search) {
    conds.push('(f.fornecedor LIKE ? OR pc.numero LIKE ? OR pc.status LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const [[{ total }]] = await pool.query(
    `SELECT COUNT(*) AS total FROM pedidos_compra pc JOIN fornecedores f ON f.id_fornecedor = pc.id_fornecedor ${where}`, params);
  const [rows] = await pool.query(
    `SELECT pc.*, f.fornecedor
     FROM pedidos_compra pc
     JOIN fornecedores f ON f.id_fornecedor = pc.id_fornecedor
     ${where} ORDER BY pc.id_pedido DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json({ data: rows, total, page, limit });
}));

app.get('/api/pedidos-compra/:id', asyncHandler(async (req, res) => {
  const [[pc]] = await pool.query(
    `SELECT pc.*, f.fornecedor FROM pedidos_compra pc JOIN fornecedores f ON f.id_fornecedor = pc.id_fornecedor WHERE pc.id_pedido = ?`,
    [req.params.id]
  );
  if (!pc) return res.status(404).json({ error: 'Pedido não encontrado' });
  const [itens] = await pool.query(
    `SELECT ipc.*, p.produto, p.unidade FROM itens_pedido_compra ipc JOIN produtos p ON p.id_produto = ipc.id_produto WHERE ipc.id_pedido = ? ORDER BY ipc.num_item`,
    [req.params.id]
  );
  res.json({ ...pc, itens });
}));

app.post('/api/pedidos-compra', requirePerfil(['ADMIN','SUPERVISOR','COMPRAS'], 'operacoes:pedidosCompra'), validate(schemas.pedido_compra), asyncHandler(async (req, res) => {
  const { id_fornecedor, id_funcionario, id_condicao_pagamento, data_prevista, observacoes, itens } = req.body;
  if (!id_fornecedor) return res.status(400).json({ error: 'Fornecedor é obrigatório' });
  if (!itens?.length) return res.status(400).json({ error: 'Pedido deve ter ao menos um item' });

  const valor_total = itens.reduce((s, it) => s + (parseFloat(it.quantidade) * parseFloat(it.preco_unitario)), 0);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const numero = await proximoNumero(conn, 'pedido_compra');
    const [r] = await conn.query(
      'INSERT INTO pedidos_compra (numero,id_fornecedor,id_funcionario,id_condicao_pagamento,data_prevista,valor_total,observacoes) VALUES (?,?,?,?,?,?,?)',
      [numero, id_fornecedor, id_funcionario || null, id_condicao_pagamento || null, data_prevista || null, valor_total, observacoes || null]
    );
    const id_pedido = r.insertId;
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      await conn.query(
        'INSERT INTO itens_pedido_compra (id_pedido,num_item,id_produto,quantidade,preco_unitario,valor_total) VALUES (?,?,?,?,?,?)',
        [id_pedido, i + 1, it.id_produto, it.quantidade, it.preco_unitario,
         parseFloat(it.quantidade) * parseFloat(it.preco_unitario)]
      );
    }
    await conn.commit();
    res.status(201).json({ id_pedido, numero, mensagem: 'Pedido de compra criado' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

app.put('/api/pedidos-compra/:id/status', requirePerfil(['ADMIN','SUPERVISOR','COMPRAS'], 'operacoes:pedidosCompra'), asyncHandler(async (req, res) => {
  const { status } = req.body;
  if (!['RASCUNHO','ENVIADO','PARCIAL','RECEBIDO','CANCELADO'].includes(status))
    return res.status(400).json({ error: 'Status inválido' });
  await pool.query('UPDATE pedidos_compra SET status=? WHERE id_pedido=?', [status, req.params.id]);
  res.json({ mensagem: 'Status atualizado' });
}));

app.post('/api/pedidos-compra/:id/receber', requirePerfil(['ADMIN','SUPERVISOR','COMPRAS','ESTOQUE'], 'operacoes:pedidosCompra'), validate(schemas.pedido_compra_receber), asyncHandler(async (req, res) => {
  const { recebimentos } = req.body; // [{ id_item, qtd_recebida }]
  if (!recebimentos?.length) return res.status(400).json({ error: 'Informe os recebimentos' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // Trava a linha do pedido para evitar que duas chamadas concorrentes de /receber
    // passem ambas pela checagem de status antes de qualquer uma commitar.
    const [[pc]] = await conn.query('SELECT * FROM pedidos_compra WHERE id_pedido=? FOR UPDATE', [req.params.id]);
    if (!pc) { await conn.rollback(); return res.status(404).json({ error: 'Pedido não encontrado' }); }
    if (pc.status === 'RECEBIDO') { await conn.rollback(); return res.status(400).json({ error: 'Pedido já foi totalmente recebido' }); }
    if (pc.status === 'CANCELADO') { await conn.rollback(); return res.status(400).json({ error: 'Pedido cancelado não pode ser recebido' }); }

    for (const rec of recebimentos) {
      if (!rec.qtd_recebida || parseFloat(rec.qtd_recebida) <= 0) continue;
      // FOR UPDATE trava o item durante o cálculo de qtd_recebida, evitando "lost update"
      // quando dois recebimentos do mesmo pedido chegam quase ao mesmo tempo.
      const [[item]] = await conn.query('SELECT * FROM itens_pedido_compra WHERE id=? AND id_pedido=? FOR UPDATE', [rec.id_item, req.params.id]);
      if (!item) continue;
      const restante = parseFloat(item.quantidade) - parseFloat(item.qtd_recebida);
      if (restante <= 0) continue;
      // Nunca recebe mais do que o que ainda falta do item (evita estoque inflado além do pedido).
      const qtdRecebendo = Math.min(parseFloat(rec.qtd_recebida), restante);
      const novaQtdRec = parseFloat(item.qtd_recebida) + qtdRecebendo;
      await conn.query('UPDATE itens_pedido_compra SET qtd_recebida=? WHERE id=?', [novaQtdRec, item.id]);
      await conn.query(
        'INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,id_usuario) VALUES (?,?,?,?,?)',
        [item.id_produto, 'ENTRADA', 'COMPRA', qtdRecebendo, req.user.id_usuario || null]
      );
    }
    // Verifica se todos os itens foram totalmente recebidos
    const [itensPc] = await conn.query('SELECT * FROM itens_pedido_compra WHERE id_pedido=?', [req.params.id]);
    const todosRecebidos = itensPc.every(it => parseFloat(it.qtd_recebida) >= parseFloat(it.quantidade));
    const algumRecebido  = itensPc.some(it => parseFloat(it.qtd_recebida) > 0);
    const novoStatus = todosRecebidos ? 'RECEBIDO' : (algumRecebido ? 'PARCIAL' : pc.status);
    await conn.query('UPDATE pedidos_compra SET status=? WHERE id_pedido=?', [novoStatus, req.params.id]);

    let id_nfe = null;
    // Ao completar o recebimento, gera a NF-e de entrada correspondente e as parcelas
    // de Contas a Pagar — antes disso, Pedido de Compra e Contas a Pagar não tinham
    // nenhuma ligação, e a tela de Contas a Pagar nunca era populada no uso normal.
    if (novoStatus === 'RECEBIDO') {
      const [rNfe] = await conn.query(
        `INSERT INTO nfe (tipo_operacao,numero,serie,modelo,id_fornecedor,natureza_operacao,
           data_emissao,valor_produtos,valor_total,status,info_complementar,id_usuario)
         VALUES ('ENTRADA',?,1,55,?,?,CURDATE(),?,?,?,?,?)`,
        [pc.numero, pc.id_fornecedor, 'COMPRA', pc.valor_total, pc.valor_total,
         'AUTORIZADA', `Gerada automaticamente pelo recebimento do Pedido de Compra #${pc.numero}`,
         req.user.id_usuario || null]
      );
      id_nfe = rNfe.insertId;
      for (let i = 0; i < itensPc.length; i++) {
        const it = itensPc[i];
        await conn.query(
          'INSERT INTO itens_nfe (id_nfe,num_item,id_produto,quantidade,valor_unitario) VALUES (?,?,?,?,?)',
          [id_nfe, i + 1, it.id_produto, it.quantidade, it.preco_unitario]
        );
      }
      if (pc.id_condicao_pagamento) {
        await gerarParcelas(conn, {
          tabela: 'contas_pagar', colunaRef: 'id_nfe', idRef: id_nfe,
          id_condicao_pagamento: pc.id_condicao_pagamento, valor_total: pc.valor_total,
        });
      }
    }

    await conn.commit();
    res.json({ mensagem: 'Recebimento registrado', status: novoStatus, id_nfe });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

app.delete('/api/pedidos-compra/:id', strictLimiter, requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  await pool.query('DELETE FROM pedidos_compra WHERE id_pedido=?', [req.params.id]);
  res.json({ mensagem: 'Pedido removido' });
}));

// ═══════════════════════════════════════════════════════════════════════════════
// FLUXO DE CAIXA + DRE
// ═══════════════════════════════════════════════════════════════════════════════
app.get('/api/fluxo-caixa', requirePerfil(['ADMIN','SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const meses = Math.min(6, Math.max(1, parseInt(req.query.meses || '3', 10)));

  const [saidas] = await pool.query(`
    SELECT DATE_FORMAT(vencimento,'%Y-%m') AS mes,
           COALESCE(SUM(valor),0) AS total,
           SUM(CASE WHEN status='PAGA' THEN valor ELSE 0 END) AS pago,
           SUM(CASE WHEN status='ABERTA' THEN valor ELSE 0 END) AS pendente
    FROM contas_pagar
    WHERE vencimento >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
      AND vencimento <  DATE_ADD(CURDATE(), INTERVAL ? MONTH)
    GROUP BY mes ORDER BY mes`, [meses, meses]);

  const [entradas] = await pool.query(`
    SELECT DATE_FORMAT(vencimento,'%Y-%m') AS mes,
           COALESCE(SUM(valor),0) AS total,
           SUM(CASE WHEN status='RECEBIDA' THEN valor ELSE 0 END) AS recebido,
           SUM(CASE WHEN status='ABERTA' THEN valor ELSE 0 END) AS pendente
    FROM contas_receber
    WHERE vencimento >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)
      AND vencimento <  DATE_ADD(CURDATE(), INTERVAL ? MONTH)
    GROUP BY mes ORDER BY mes`, [meses, meses]);

  res.json({ entradas, saidas });
}));

app.get('/api/dre', requirePerfil(['ADMIN','SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const mes = req.query.mes ? parseInt(req.query.mes, 10) : new Date().getMonth() + 1;
  const ano = req.query.ano ? parseInt(req.query.ano, 10) : new Date().getFullYear();
  const inicio = `${ano}-${String(mes).padStart(2,'0')}-01`;
  const fim    = dataLocalISO(new Date(ano, mes, 0));

  const [[vendas]] = await pool.query(`
    SELECT COALESCE(SUM(valor_bruto),0)    AS receita_bruta,
           COALESCE(SUM(valor_desconto),0) AS descontos,
           COALESCE(SUM(valor_total),0)    AS receita_liquida,
           COUNT(*)                        AS qtd_vendas
    FROM vendas
    WHERE status IN ('CONFIRMADA','FATURADA') AND DATE(data_venda) BETWEEN ? AND ?`, [inicio, fim]);

  const [[cmv]] = await pool.query(`
    SELECT COALESCE(SUM(iv.quantidade * p.custo_medio),0) AS cmv
    FROM itens_venda iv
    JOIN vendas v ON v.id_venda = iv.id_venda
    JOIN produtos p ON p.id_produto = iv.id_produto
    WHERE v.status IN ('CONFIRMADA','FATURADA') AND DATE(v.data_venda) BETWEEN ? AND ?`, [inicio, fim]);

  const [[despesas]] = await pool.query(`
    SELECT COALESCE(SUM(valor),0) AS total
    FROM contas_pagar
    WHERE DATE(vencimento) BETWEEN ? AND ?`, [inicio, fim]);

  const receita_bruta  = parseFloat(vendas.receita_bruta);
  const descontos      = parseFloat(vendas.descontos);
  const receita_liq    = parseFloat(vendas.receita_liquida);
  const custo_mercad   = parseFloat(cmv.cmv);
  const margem_bruta   = receita_liq - custo_mercad;
  const desp_total     = parseFloat(despesas.total);
  const resultado_op   = margem_bruta - desp_total;

  res.json({
    periodo: { mes, ano, inicio, fim },
    receita_bruta,
    descontos,
    receita_liquida: receita_liq,
    cmv: custo_mercad,
    margem_bruta,
    margem_bruta_pct: receita_liq > 0 ? ((margem_bruta / receita_liq) * 100).toFixed(1) : '0.0',
    despesas_operacionais: desp_total,
    resultado_operacional: resultado_op,
    qtd_vendas: parseInt(vendas.qtd_vendas),
  });
}));

app.get('/api/relatorios/vendas', requirePerfil(['ADMIN','SUPERVISOR','VENDAS','FINANCEIRO']), asyncHandler(async (req, res) => {
  const hoje = dataLocalISO();
  const trintaDiasAtras = dataLocalISO(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000));
  const inicio = /^\d{4}-\d{2}-\d{2}$/.test(req.query.inicio || '') ? req.query.inicio : trintaDiasAtras;
  const fim    = /^\d{4}-\d{2}-\d{2}$/.test(req.query.fim || '')    ? req.query.fim    : hoje;

  const [[resumo]] = await pool.query(`
    SELECT COUNT(*) AS total_vendas, COALESCE(SUM(valor_total),0) AS faturamento_total
    FROM vendas WHERE status != 'CANCELADA' AND DATE(data_venda) BETWEEN ? AND ?`, [inicio, fim]);

  const [topProdutos] = await pool.query(`
    SELECT p.id_produto, p.produto, SUM(iv.quantidade) AS quantidade_total, SUM(iv.valor_total) AS valor_total
    FROM itens_venda iv
    JOIN vendas v ON v.id_venda = iv.id_venda
    JOIN produtos p ON p.id_produto = iv.id_produto
    WHERE v.status != 'CANCELADA' AND DATE(v.data_venda) BETWEEN ? AND ?
    GROUP BY p.id_produto, p.produto
    ORDER BY valor_total DESC LIMIT 10`, [inicio, fim]);

  const [topClientes] = await pool.query(`
    SELECT c.id_cliente, c.cliente, COUNT(*) AS qtd_vendas, SUM(v.valor_total) AS valor_total
    FROM vendas v JOIN clientes c ON c.id_cliente = v.id_cliente
    WHERE v.status != 'CANCELADA' AND DATE(v.data_venda) BETWEEN ? AND ?
    GROUP BY c.id_cliente, c.cliente
    ORDER BY valor_total DESC LIMIT 10`, [inicio, fim]);

  const [vendasPorVendedor] = await pool.query(`
    SELECT f.id_funcionario, f.funcionario, COUNT(*) AS qtd_vendas, SUM(v.valor_total) AS valor_total
    FROM vendas v JOIN funcionarios f ON f.id_funcionario = v.id_funcionario
    WHERE v.status != 'CANCELADA' AND DATE(v.data_venda) BETWEEN ? AND ?
    GROUP BY f.id_funcionario, f.funcionario
    ORDER BY valor_total DESC LIMIT 10`, [inicio, fim]);

  const totalVendas      = parseInt(resumo.total_vendas);
  const faturamentoTotal = parseFloat(resumo.faturamento_total);

  res.json({
    periodo: { inicio, fim },
    total_vendas: totalVendas,
    faturamento_total: faturamentoTotal,
    ticket_medio: totalVendas > 0 ? faturamentoTotal / totalVendas : 0,
    top_produtos: topProdutos,
    top_clientes: topClientes,
    vendas_por_vendedor: vendasPorVendedor,
  });
}));

// ─── ERRO HANDLER ──────────────────────────────────────────────────────────────
app.use((err, req, res, _next) => sendError(res, err));

// Exporta para os testes (Jest/Supertest); `node server.js` continua funcionando igual,
// já que o listen() já foi chamado dentro de initDatabase() acima.
module.exports = { app, dbReady };
