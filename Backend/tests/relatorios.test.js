const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

let token, idProduto, idCliente, idFuncionario, pool, idForma;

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
    .send({ produto: 'Produto Relatorio Jest', unidade: 'UN', preco_venda: 5000, custo_medio: 10, estoque_minimo: 5 });
  idProduto = produto.body.id_produto;
  // Produto nasce com saldo_atual=0 — dá entrada via Ajuste de Estoque.
  await request(app).post('/api/estoque/ajuste').set('Authorization', `Bearer ${token}`)
    .send({ id_produto: idProduto, tipo_movimento: 'ENTRADA', quantidade: 100, motivo: 'INVENTARIO' });

  const cliente = await request(app).post('/api/clientes').set('Authorization', `Bearer ${token}`)
    .send({
      cliente: 'Cliente Relatorio Jest', tipo: 'FISICA', cpf_cnpj: '39053344705',
      email: 'cliente.relatorio@jest.com', telefone: '11987654321',
      logradouro: 'Rua Jest', bairro: 'Bairro Jest', cep: '01310100',
    });
  idCliente = cliente.body.id_cliente;

  const cargo = await request(app).post('/api/cargos').set('Authorization', `Bearer ${token}`).send({ cargo: 'Cargo Relatorio Jest' });
  const func = await request(app).post('/api/funcionarios').set('Authorization', `Bearer ${token}`)
    .send({
      funcionario: 'Funcionario Relatorio Jest', cpf_cnpj: '13579246828', id_cargo: cargo.body.id_cargo,
      telefone: '11987654321', data_nascimento: '1990-01-01', data_contratado: '2020-01-01',
    });
  idFuncionario = func.body.id_funcionario;
  // Venda exige forma (à vista) ou condição (a prazo) de pagamento.
  const forma = await request(app).post('/api/formas-pagamento').set('Authorization', `Bearer ${token}`)
    .send({ forma_pagamento: 'Dinheiro relatorios Jest' });
  idForma = forma.body.id_forma_pagamento;

  const usuarioVendas = await request(app).post('/api/usuarios').set('Authorization', `Bearer ${token}`)
    .send({ login: 'teste_rel_jest', senha: 'Teste1234', perfil: 'VENDAS' });
  const loginVendas = await request(app).post('/auth/login').send({ login: 'teste_rel_jest', senha: 'Teste1234' });
  const tokenVendas = loginVendas.body.token;

  await request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenVendas}`).send({
    venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_forma_pagamento: idForma, status: 'CONFIRMADA', valor_bruto: 10000, valor_desconto: 0, valor_frete: 0, valor_total: 10000 },
    itens: [{ id_produto: idProduto, quantidade: 2, preco_unitario_aplicado: 5000, valor_desconto: 0 }],
  });

  await request(app).delete(`/api/usuarios/${usuarioVendas.body.id_usuario}`).set('Authorization', `Bearer ${token}`).send({ senha: 'admin_teste_123' });
});

afterAll(async () => {
  await request(app).delete(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${token}`).send({ senha: 'admin_teste_123' });
  await request(app).delete(`/api/clientes/${idCliente}`).set('Authorization', `Bearer ${token}`);
  await request(app).delete(`/api/funcionarios/${idFuncionario}`).set('Authorization', `Bearer ${token}`);
  await pool.end();
});

// Valor alto: o relatório traz só o top 10 do dia e outras suítes vendem no mesmo banco.
test('relatório de vendas agrega top produtos, clientes e vendedores no período', async () => {
  // Data local (não UTC) — a venda é gravada com CURRENT_TIMESTAMP no fuso do servidor MySQL,
  // então o filtro de data também precisa ser no fuso local para não desalinhar perto da meia-noite UTC.
  const agora = new Date();
  const hoje = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}-${String(agora.getDate()).padStart(2, '0')}`;
  const res = await request(app).get(`/api/relatorios/vendas?inicio=${hoje}&fim=${hoje}`).set('Authorization', `Bearer ${token}`);
  expect(res.status).toBe(200);
  expect(res.body.total_vendas).toBeGreaterThanOrEqual(1);

  const produto = res.body.top_produtos.find((p) => p.id_produto === idProduto);
  expect(produto).toBeTruthy();
  expect(parseFloat(produto.valor_total)).toBeCloseTo(10000, 2);

  const cliente = res.body.top_clientes.find((c) => c.id_cliente === idCliente);
  expect(cliente).toBeTruthy();
  expect(parseFloat(cliente.valor_total)).toBeCloseTo(10000, 2);

  const vendedor = res.body.vendas_por_vendedor.find((v) => v.id_funcionario === idFuncionario);
  expect(vendedor).toBeTruthy();
});
