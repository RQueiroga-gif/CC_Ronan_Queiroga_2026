const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

// Preço oficial do produto no banco — a fonte de verdade. Os testes forjam valores diferentes
// no corpo da requisição e conferem que o servidor os ignora.
const PRECO_BANCO = 10;

let tokenAdmin, tokenVendas, tokenSupervisor, idUsuarioSupervisor, idUsuarioVendas, idCliente, idFuncionario, idProduto, idProdutoConc, pool, idForma;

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

  // Gestor nominal (o admin do .env não lança venda).
  const sup = await request(app).post('/api/usuarios').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ login: 'teste_integr_sup', senha: 'Teste1234', perfil: 'SUPERVISOR' });
  idUsuarioSupervisor = sup.body.id_usuario;
  tokenSupervisor = (await request(app).post('/auth/login').send({ login: 'teste_integr_sup', senha: 'Teste1234' })).body.token;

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
  // Venda exige forma (à vista) ou condição (a prazo) de pagamento.
  const forma = await request(app).post('/api/formas-pagamento').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ forma_pagamento: 'Dinheiro venda_integridade Jest' });
  idForma = forma.body.id_forma_pagamento;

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
    .send({ id_produto: idProduto, tipo_movimento: 'ENTRADA', quantidade: 100, motivo: 'INVENTARIO' });

  // Produto para o teste de concorrência: estoque justo de 5 unidades.
  await request(app).post('/api/produtos').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ produto: 'Produto Concorrencia', unidade: 'UN', preco_venda: PRECO_BANCO, custo_medio: 5, estoque_minimo: 1 })
    .then((p) => { idProdutoConc = p.body.id_produto; });
  await request(app).post('/api/estoque/ajuste').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_produto: idProdutoConc, tipo_movimento: 'ENTRADA', quantidade: 5, motivo: 'INVENTARIO' });
});

afterAll(async () => {
  await request(app).delete(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await request(app).delete(`/api/produtos/${idProdutoConc}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await request(app).delete(`/api/clientes/${idCliente}`).set('Authorization', `Bearer ${tokenAdmin}`);
  await request(app).delete(`/api/funcionarios/${idFuncionario}`).set('Authorization', `Bearer ${tokenAdmin}`);
  await request(app).delete(`/api/usuarios/${idUsuarioVendas}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await request(app).delete(`/api/usuarios/${idUsuarioSupervisor}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await pool.end();
});

describe('Integridade de preço (valores recalculados no servidor)', () => {
  test('ignora valor_total e preço forjados pelo cliente e usa o preco_venda do banco', async () => {
    const res = await request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenVendas}`).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_forma_pagamento: idForma, status: 'CONFIRMADA',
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

    await request(app).post(`/api/vendas/${res.body.id_venda}/cancelar`).set('Authorization', `Bearer ${tokenAdmin}`).send({ motivo: 'Cancelamento de teste' });
  });

  test('desconto acima da alçada do vendedor é recusado; o do gestor é limitado ao valor do item', async () => {
    const corpo = {
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_forma_pagamento: idForma, status: 'CONFIRMADA' },
      itens: [{ id_produto: idProduto, quantidade: 1, valor_desconto: 999999 }],
    };
    const vendedor = await request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenVendas}`).send(corpo);
    expect(vendedor.status).toBe(403);
    expect(vendedor.body.error).toMatch(/alçada/);
    // Dentro da alçada (10%): R$ 1 de desconto num item de R$ 10 passa.
    const ok = await request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenVendas}`)
      .send({ ...corpo, itens: [{ id_produto: idProduto, quantidade: 1, valor_desconto: 1 }] });
    expect(ok.status).toBe(201);
    await request(app).post(`/api/vendas/${ok.body.id_venda}/cancelar`).set('Authorization', `Bearer ${tokenAdmin}`).send({ motivo: 'Cancelamento de teste' });

    // Admin do .env não lança venda (sem usuário nominal); o supervisor tem alçada ilimitada.
    expect((await request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenAdmin}`).send(corpo)).status).toBe(403);
    const res = await request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenSupervisor}`).send(corpo);
    expect(res.status).toBe(201);
    expect(Number(res.body.valor_total)).toBeGreaterThanOrEqual(0);
    expect(Number(res.body.valor_total)).toBeCloseTo(0, 2); // desconto travado no valor do item
    await request(app).post(`/api/vendas/${res.body.id_venda}/cancelar`).set('Authorization', `Bearer ${tokenAdmin}`).send({ motivo: 'Cancelamento de teste' });
  });
});

describe('Concorrência de estoque (FOR UPDATE)', () => {
  test('duas vendas paralelas das últimas 5 unidades: exatamente uma passa', async () => {
    const fazerVenda = () => request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenVendas}`).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_forma_pagamento: idForma, status: 'CONFIRMADA' },
      itens: [{ id_produto: idProdutoConc, quantidade: 5 }],
    });
    const [a, b] = await Promise.all([fazerVenda(), fazerVenda()]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 400]); // uma criada, uma barrada por estoque insuficiente

    const consulta = await request(app).get(`/api/produtos/${idProdutoConc}`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(parseFloat(consulta.body.saldo_atual)).toBe(0); // nunca negativo
  });
});
