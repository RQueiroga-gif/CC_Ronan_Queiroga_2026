const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

// Preço oficial do produto no banco — a fonte de verdade. Os testes forjam valores diferentes
// no corpo da requisição e conferem que o servidor os ignora.
const PRECO_BANCO = 10;

let tokenAdmin, tokenVendas, idUsuarioVendas, idCliente, idFuncionario, idProduto, idProdutoConc, pool;

beforeAll(async () => {
  await dbReady;
  const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
  tokenAdmin = login.body.token;

  // produtos tem FK para unidades_medida — garante que a unidade 'UN' exista no banco de teste.
  pool = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
  });
  await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");

  const usuarioVendas = await request(app).post('/api/usuarios').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ login: 'teste_integr_vendas', senha: 'Teste1234', perfil: 'VENDAS' });
  idUsuarioVendas = usuarioVendas.body.id_usuario;
  const loginVendas = await request(app).post('/auth/login').send({ login: 'teste_integr_vendas', senha: 'Teste1234' });
  tokenVendas = loginVendas.body.token;

  await request(app).post('/api/cargos').set('Authorization', `Bearer ${tokenAdmin}`).send({ cargo: 'Cargo Integr' })
    .then((c) => request(app).post('/api/funcionarios').set('Authorization', `Bearer ${tokenAdmin}`).send({
      funcionario: 'Func Integr', cpf_cnpj: '80060040050', id_cargo: c.body.id_cargo,
      telefone: '11987654321', data_nascimento: '1990-01-01', data_contratado: '2020-01-01',
    })).then((f) => { idFuncionario = f.body.id_funcionario; });

  const cliente = await request(app).post('/api/clientes').set('Authorization', `Bearer ${tokenAdmin}`).send({
    cliente: 'Cliente Integr', tipo: 'FISICA', cpf_cnpj: '70050030043',
    email: 'cliente.integr@jest.com', telefone: '11987654321',
    logradouro: 'Rua Jest', bairro: 'Bairro Jest', cep: '01310100',
  });
  idCliente = cliente.body.id_cliente;

  await request(app).post('/api/produtos').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ produto: 'Produto Integr', unidade: 'UN', preco_venda: PRECO_BANCO, custo_medio: 5, estoque_minimo: 1 })
    .then((p) => { idProduto = p.body.id_produto; });
  await request(app).post('/api/estoque/ajuste').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_produto: idProduto, tipo_movimento: 'ENTRADA', quantidade: 100 });

  // Produto para o teste de concorrência: estoque justo de 5 unidades.
  await request(app).post('/api/produtos').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ produto: 'Produto Concorrencia', unidade: 'UN', preco_venda: PRECO_BANCO, custo_medio: 5, estoque_minimo: 1 })
    .then((p) => { idProdutoConc = p.body.id_produto; });
  await request(app).post('/api/estoque/ajuste').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_produto: idProdutoConc, tipo_movimento: 'ENTRADA', quantidade: 5 });
});

afterAll(async () => {
  await request(app).delete(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await request(app).delete(`/api/produtos/${idProdutoConc}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await request(app).delete(`/api/clientes/${idCliente}`).set('Authorization', `Bearer ${tokenAdmin}`);
  await request(app).delete(`/api/funcionarios/${idFuncionario}`).set('Authorization', `Bearer ${tokenAdmin}`);
  await request(app).delete(`/api/usuarios/${idUsuarioVendas}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await pool.end();
});

describe('Integridade de preço (valores recalculados no servidor)', () => {
  test('ignora valor_total e preço forjados pelo cliente e usa o preco_venda do banco', async () => {
    const res = await request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenVendas}`).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, status: 'CONFIRMADA',
               valor_bruto: 0.01, valor_desconto: 0, valor_frete: 0, valor_total: 0.01 },
      itens: [{ id_produto: idProduto, quantidade: 2, preco_unitario_aplicado: 0.01, valor_desconto: 0 }],
    });
    expect(res.status).toBe(201);
    // Servidor recalculou: 2 × R$10 = R$20, não os R$0,01 enviados.
    expect(Number(res.body.valor_total)).toBeCloseTo(2 * PRECO_BANCO, 2);

    const venda = await request(app).get(`/api/vendas/${res.body.id_venda}`).set('Authorization', `Bearer ${tokenVendas}`);
    expect(Number(venda.body.valor_total)).toBeCloseTo(2 * PRECO_BANCO, 2);
    const item = venda.body.itens.find((i) => i.id_produto === idProduto);
    expect(Number(item.preco_unitario_aplicado)).toBeCloseTo(PRECO_BANCO, 2);

    await request(app).post(`/api/vendas/${res.body.id_venda}/cancelar`).set('Authorization', `Bearer ${tokenAdmin}`);
  });

  test('desconto maior que o valor do item é limitado (nunca gera total negativo)', async () => {
    const res = await request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenVendas}`).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, status: 'CONFIRMADA' },
      itens: [{ id_produto: idProduto, quantidade: 1, valor_desconto: 999999 }],
    });
    expect(res.status).toBe(201);
    expect(Number(res.body.valor_total)).toBeGreaterThanOrEqual(0);
    expect(Number(res.body.valor_total)).toBeCloseTo(0, 2); // desconto travado no valor do item
    await request(app).post(`/api/vendas/${res.body.id_venda}/cancelar`).set('Authorization', `Bearer ${tokenAdmin}`);
  });
});

describe('Concorrência de estoque (FOR UPDATE)', () => {
  test('duas vendas paralelas das últimas 5 unidades: exatamente uma passa', async () => {
    const fazerVenda = () => request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenVendas}`).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, status: 'CONFIRMADA' },
      itens: [{ id_produto: idProdutoConc, quantidade: 5 }],
    });
    const [a, b] = await Promise.all([fazerVenda(), fazerVenda()]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 400]); // uma criada, uma barrada por estoque insuficiente

    const consulta = await request(app).get(`/api/produtos/${idProdutoConc}`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(parseFloat(consulta.body.saldo_atual)).toBe(0); // nunca negativo
  });
});
