'use strict';

const mysql  = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const env    = require('./env');

// Objeto mutável: `pool` só recebe valor dentro de initDatabase(), bem depois deste
// módulo terminar de carregar. Quem consumir precisa acessar `db.pool` como propriedade
// (nunca desestruturar `const { pool } = require(...)`), senão congela o `undefined` inicial.
const db = {
  pool: undefined,
  ADMIN_HASH: undefined,
  // Hash fixo comparado quando o login não existe, para o tempo de resposta ser igual ao
  // de um login existente (senão o timing denuncia quais logins são reais — enumeração).
  DUMMY_HASH: undefined,
};

async function initDatabase() {
  db.ADMIN_HASH = await bcrypt.hash(env.ADMIN_PASSWORD, env.BCRYPT_ROUNDS);
  db.DUMMY_HASH = await bcrypt.hash('senha-fantasma-para-equalizar-timing', env.BCRYPT_ROUNDS);

  const tmp = await mysql.createConnection({
    host: env.DB_HOST, user: env.DB_USER, password: env.DB_PASSWORD, port: env.DB_PORT,
  });
  await tmp.query(`CREATE DATABASE IF NOT EXISTS \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await tmp.end();

  db.pool = mysql.createPool({
    host: env.DB_HOST, user: env.DB_USER, password: env.DB_PASSWORD,
    database: env.DB_NAME, port: env.DB_PORT,
    waitForConnections: true, connectionLimit: 10, queueLimit: 0,
  });

  await db.pool.query('SELECT 1');

  // Cria tabelas novas se ainda não existirem
  await db.pool.query(`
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

  await db.pool.query(`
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

  await db.pool.query(`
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

  await db.pool.query(`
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

  await db.pool.query(`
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

  await db.pool.query(`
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
  await db.pool.query(`
    CREATE TABLE IF NOT EXISTS contadores (
      nome VARCHAR(40) PRIMARY KEY,
      valor INT NOT NULL DEFAULT 0
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Semeia os contadores a partir do maior número já existente (importante ao atualizar
  // um banco que já tinha dados antes desta tabela existir).
  await db.pool.query(`
    INSERT IGNORE INTO contadores (nome, valor)
    VALUES ('orcamento', (SELECT COALESCE(MAX(numero),0) FROM orcamentos)),
           ('pedido_compra', (SELECT COALESCE(MAX(numero),0) FROM pedidos_compra))
  `);
  // 'nfe' vem do schema principal (BD_completo_Kaneko.sql), não é criada aqui — só semeia
  // o contador de NF-e de saída se a tabela já existir (evita erro em banco novo/vazio).
  const [[{ existeNfe }]] = await db.pool.query(
    `SELECT COUNT(*) AS existeNfe FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'nfe'`,
    [env.DB_NAME]
  );
  const [[{ maxNfeSaida }]] = existeNfe
    ? await db.pool.query("SELECT COALESCE(MAX(numero),0) AS maxNfeSaida FROM nfe WHERE tipo_operacao = 'SAIDA'")
    : [[{ maxNfeSaida: 0 }]];
  await db.pool.query(
    'INSERT IGNORE INTO contadores (nome, valor) VALUES (?, ?)',
    ['nfe_saida', maxNfeSaida]
  );
  await db.pool.query(`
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

  await db.pool.query(`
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

  await db.pool.query(`
    CREATE TABLE IF NOT EXISTS caixas (
      id_caixa INT AUTO_INCREMENT PRIMARY KEY,
      id_usuario_abertura INT NULL,
      id_usuario_fechamento INT NULL,
      valor_inicial DECIMAL(15,2) NOT NULL DEFAULT 0,
      valor_atual DECIMAL(15,2) NOT NULL DEFAULT 0,
      status ENUM('ABERTO','FECHADO') NOT NULL DEFAULT 'ABERTO',
      observacoes TEXT NULL,
      data_abertura TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      data_fechamento TIMESTAMP NULL,
      INDEX idx_caixas_status (status),
      INDEX idx_caixas_data_abertura (data_abertura)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await db.pool.query(`
    CREATE TABLE IF NOT EXISTS caixa_movimentos (
      id_movimento INT AUTO_INCREMENT PRIMARY KEY,
      id_caixa INT NOT NULL,
      tipo ENUM('ENTRADA','SAIDA') NOT NULL,
      descricao VARCHAR(255) NULL,
      valor DECIMAL(15,2) NOT NULL DEFAULT 0,
      id_forma_pagamento INT NULL,
      id_venda INT NULL,
      id_usuario INT NULL,
      criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (id_caixa) REFERENCES caixas(id_caixa) ON DELETE CASCADE,
      INDEX idx_caixa_movimentos_caixa (id_caixa),
      INDEX idx_caixa_movimentos_data (criado_em)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // MySQL não suporta `ADD COLUMN IF NOT EXISTS` (isso é extensão do MariaDB), então
  // toda evolução de coluna em tabela já existente passa por aqui: checa o
  // information_schema e só altera o que realmente falta.
  await garantirColunas('usuarios', {
    // Lockout por conta após tentativas de login sucessivas erradas — complementa o
    // rate-limit por IP (loginLimiter), que sozinho não impede um atacante que rotaciona IPs.
    tentativas_login: 'INT NOT NULL DEFAULT 0',
    bloqueado_ate:    'DATETIME DEFAULT NULL',
  });
  await garantirColunas('vendas', {
    // Forma de pagamento da venda à vista (dinheiro/cartão/pix) — distinto de
    // id_condicao_pagamento, que é o parcelamento. É o que permite lançar a venda
    // automaticamente como entrada no caixa aberto no momento da confirmação.
    id_forma_pagamento: 'INT NULL',
  });
  await garantirColunas('caixa_movimentos', {
    id_forma_pagamento: 'INT NULL',
    id_venda:           'INT NULL',
  });
  await garantirColunas('caixas', {
    // Conferência do fechamento: valor contado fisicamente vs. valor_atual esperado
    // pelo sistema — diferenca = valor_contado - valor_atual (sobra positiva, falta negativa).
    valor_contado: 'DECIMAL(15,2) NULL',
    diferenca:     'DECIMAL(15,2) NULL',
  });

  console.log(`Banco conectado: ${env.DB_NAME}`);
}

async function garantirColunas(tabela, colunas) {
  const nomes = Object.keys(colunas);
  const [existentes] = await db.pool.query(
    `SELECT COLUMN_NAME FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME IN (?)`,
    [env.DB_NAME, tabela, nomes]
  );
  const jaExiste = new Set(existentes.map((c) => c.COLUMN_NAME));
  for (const nome of nomes) {
    if (jaExiste.has(nome)) continue;
    try {
      await db.pool.query(`ALTER TABLE ${tabela} ADD COLUMN ${nome} ${colunas[nome]}`);
    } catch (err) {
      // Corrida check-then-act: outro processo/container pode ter adicionado a mesma coluna
      // entre o SELECT acima e este ALTER. Duplicidade aqui é benigna — a coluna existe, que
      // é o objetivo. Qualquer outro erro é real e deve propagar.
      if (err.code !== 'ER_DUP_FIELDNAME') throw err;
    }
  }
}

db.initDatabase = initDatabase;

module.exports = db;
