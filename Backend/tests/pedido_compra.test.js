const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

let token, idProduto, idFornecedor, idCondicao, pool;

beforeAll(async () => {
  await dbReady;
  const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
  token = login.body.token;

  pool = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
  });
  await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");

  const produto = await request(app).post('/api/produtos').set('Authorization', `Bearer ${token}`)
    .send({ produto: 'Produto PC Jest', unidade: 'UN', preco_venda: 10, custo_medio: 5, saldo_atual: 0, estoque_minimo: 5 });
  idProduto = produto.body.id_produto;

  const fornecedor = await request(app).post('/api/fornecedores').set('Authorization', `Bearer ${token}`)
    .send({
      fornecedor: 'Fornecedor Jest', cpf_cnpj: '11444777000161',
      email: 'fornecedor@jest.com', telefone: '11987654321',
      logradouro: 'Rua Jest', bairro: 'Bairro Jest', cep: '01310100',
    });
  idFornecedor = fornecedor.body.id_fornecedor;

  // Condição com 3 parcelas de 33.33% — testa se a última parcela absorve o arredondamento.
  const [rForma] = await pool.query("INSERT INTO formas_pagamento (forma_pagamento) VALUES ('Forma Jest')");
  const [rCond] = await pool.query("INSERT INTO condicoes_pagamento (condicao_pagamento, quantidade_parcelas) VALUES ('3x Jest', 3)");
  idCondicao = rCond.insertId;
  await pool.query(
    `INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual) VALUES
     (?,?,1,0,33.33), (?,?,2,30,33.33), (?,?,3,60,33.33)`,
    [idCondicao, rForma.insertId, idCondicao, rForma.insertId, idCondicao, rForma.insertId]
  );
});

afterAll(async () => {
  await pool.query('DELETE FROM condicao_pagamento_parcelas WHERE id_condicao_pagamento = ?', [idCondicao]);
  await pool.query('DELETE FROM condicoes_pagamento WHERE id_condicao_pagamento = ?', [idCondicao]);
  await pool.query("DELETE FROM formas_pagamento WHERE forma_pagamento = 'Forma Jest'");
  await request(app).delete(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${token}`).send({ senha: 'admin_teste_123' });
  await pool.end();
});

test('receber pedido de compra por completo gera NF-e + Contas a Pagar com parcelas corretas', async () => {
  const pedido = await request(app).post('/api/pedidos-compra').set('Authorization', `Bearer ${token}`).send({
    id_fornecedor: idFornecedor, id_condicao_pagamento: idCondicao,
    itens: [{ id_produto: idProduto, quantidade: 10, preco_unitario: 10 }],
  });
  expect(pedido.status).toBe(201);
  const idPedido = pedido.body.id_pedido;

  const [itens] = await pool.query('SELECT id FROM itens_pedido_compra WHERE id_pedido = ?', [idPedido]);
  const idItem = itens[0].id;

  // Tenta receber MUITO mais do que foi pedido — deve limitar em vez de inflar.
  const receber = await request(app).post(`/api/pedidos-compra/${idPedido}/receber`).set('Authorization', `Bearer ${token}`)
    .send({ recebimentos: [{ id_item: idItem, qtd_recebida: 999 }] });
  expect(receber.status).toBe(200);
  expect(receber.body.status).toBe('RECEBIDO');
  expect(receber.body.id_nfe).toBeTruthy();

  const consultaProduto = await request(app).get(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${token}`);
  expect(parseFloat(consultaProduto.body.saldo_atual)).toBe(10); // não 999 — capado no que faltava

  const [parcelas] = await pool.query(
    'SELECT valor FROM contas_pagar WHERE id_nfe = ? ORDER BY numero_parcela', [receber.body.id_nfe]
  );
  expect(parcelas).toHaveLength(3);
  const soma = parcelas.reduce((s, p) => s + parseFloat(p.valor), 0);
  expect(soma).toBeCloseTo(100, 2); // 10 unid. x R$10 = R$100 — sem perder centavo no arredondamento

  // Receber de novo um pedido já RECEBIDO deve ser bloqueado.
  const segundaTentativa = await request(app).post(`/api/pedidos-compra/${idPedido}/receber`).set('Authorization', `Bearer ${token}`)
    .send({ recebimentos: [{ id_item: idItem, qtd_recebida: 1 }] });
  expect(segundaTentativa.status).toBe(400);

  await pool.query('DELETE FROM contas_pagar WHERE id_nfe = ?', [receber.body.id_nfe]);
  await pool.query('DELETE FROM itens_nfe WHERE id_nfe = ?', [receber.body.id_nfe]);
  await pool.query('DELETE FROM nfe WHERE id_nfe = ?', [receber.body.id_nfe]);
  await pool.query('DELETE FROM itens_pedido_compra WHERE id_pedido = ?', [idPedido]);
  await pool.query('DELETE FROM pedidos_compra WHERE id_pedido = ?', [idPedido]);
});
