const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

let tokenAdmin, token, idProduto, idCliente, idFuncionario, idUsuarioVendas, pool, idForma;

beforeAll(async () => {
  await dbReady;
  const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
  tokenAdmin = login.body.token;

  // vendas.id_usuario é NOT NULL — o admin do .env não tem id_usuario real no banco,
  // então usamos um usuário de teste de verdade para as operações de venda.
  const usuarioVendas = await request(app).post('/api/usuarios').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ login: 'teste_vendas_jest', senha: 'Teste1234', perfil: 'VENDAS' });
  idUsuarioVendas = usuarioVendas.body.id_usuario;
  const loginVendas = await request(app).post('/auth/login').send({ login: 'teste_vendas_jest', senha: 'Teste1234' });
  token = loginVendas.body.token;

  pool = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
  });
  await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");

  const produto = await request(app).post('/api/produtos').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ produto: 'Produto Jest', unidade: 'UN', preco_venda: 10, custo_medio: 5, estoque_minimo: 5 });
  idProduto = produto.body.id_produto;
  // Produto nasce com saldo_atual=0 — dá entrada via Ajuste de Estoque (único jeito de
  // definir estoque hoje, tanto na criação quanto depois).
  await request(app).post('/api/estoque/ajuste').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_produto: idProduto, tipo_movimento: 'ENTRADA', quantidade: 100, motivo: 'INVENTARIO' });

  const cliente = await request(app).post('/api/clientes').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({
      cliente: 'Cliente Estoque Jest', tipo: 'FISICA', cpf_cnpj: '98765432100',
      email: 'cliente.estoque@jest.com', telefone: '11987654321',
      logradouro: 'Rua Jest', bairro: 'Bairro Jest', cep: '01310100',
    });
  idCliente = cliente.body.id_cliente;

  const cargo = await request(app).post('/api/cargos').set('Authorization', `Bearer ${tokenAdmin}`).send({ cargo: 'Cargo Jest Func' });
  const func = await request(app).post('/api/funcionarios').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({
      funcionario: 'Funcionario Jest', cpf_cnpj: '11144477735', id_cargo: cargo.body.id_cargo,
      telefone: '11987654321', data_nascimento: '1990-01-01', data_contratado: '2020-01-01',
    });
  idFuncionario = func.body.id_funcionario;
  // Venda exige forma (à vista) ou condição (a prazo) de pagamento.
  const forma = await request(app).post('/api/formas-pagamento').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ forma_pagamento: 'Dinheiro estoque_venda Jest' });
  idForma = forma.body.id_forma_pagamento;
});

afterAll(async () => {
  await request(app).delete(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await request(app).delete(`/api/clientes/${idCliente}`).set('Authorization', `Bearer ${tokenAdmin}`);
  await request(app).delete(`/api/funcionarios/${idFuncionario}`).set('Authorization', `Bearer ${tokenAdmin}`);
  await request(app).delete(`/api/usuarios/${idUsuarioVendas}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await pool.end();
});

describe('Ajuste de estoque', () => {
  test('entrada de estoque incrementa o saldo', async () => {
    const res = await request(app).post('/api/estoque/ajuste').set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ id_produto: idProduto, tipo_movimento: 'ENTRADA', quantidade: 10, motivo: 'INVENTARIO' });
    expect(res.status).toBe(200);
    const consulta = await request(app).get(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(parseFloat(consulta.body.saldo_atual)).toBe(110);
  });

  test('saída maior que o saldo é bloqueada (trigger do banco)', async () => {
    const res = await request(app).post('/api/estoque/ajuste').set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ id_produto: idProduto, tipo_movimento: 'SAIDA', quantidade: 99999, motivo: 'PERDA' });
    expect(res.status).toBe(400);
  });
});

describe('Venda: decremento e cancelamento (estorno) de estoque', () => {
  let idVenda;

  test('criar venda decrementa o estoque', async () => {
    const res = await request(app).post('/api/vendas').set('Authorization', `Bearer ${token}`).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_forma_pagamento: idForma, status: 'CONFIRMADA', valor_bruto: 50, valor_desconto: 0, valor_frete: 0, valor_total: 50 },
      itens: [{ id_produto: idProduto, quantidade: 5, preco_unitario_aplicado: 10, valor_desconto: 0 }],
    });
    expect(res.status).toBe(201);
    idVenda = res.body.id_venda;

    const consulta = await request(app).get(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(parseFloat(consulta.body.saldo_atual)).toBe(105);
  });

  test('cancelar a venda estorna o estoque de volta', async () => {
    const cancelar = await request(app).post(`/api/vendas/${idVenda}/cancelar`).set('Authorization', `Bearer ${tokenAdmin}`).send({ motivo: 'Cancelamento de teste' });
    expect(cancelar.status).toBe(200);

    const consulta = await request(app).get(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(parseFloat(consulta.body.saldo_atual)).toBe(110);
  });

  test('cancelar a mesma venda de novo é bloqueado', async () => {
    const res = await request(app).post(`/api/vendas/${idVenda}/cancelar`).set('Authorization', `Bearer ${tokenAdmin}`).send({ motivo: 'Cancelamento de teste' });
    expect(res.status).toBe(400);
  });

  test('PUT direto não deixa forçar status CANCELADA (bypass do estorno)', async () => {
    const res = await request(app).put(`/api/vendas/${idVenda}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ status: 'CANCELADA' });
    expect(res.status).toBe(400);
  });
});
