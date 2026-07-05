const request = require('supertest');
const { app, dbReady } = require('../server');

let token;
beforeAll(async () => {
  await dbReady;
  const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
  token = login.body.token;
});

describe('Validação de CPF/CNPJ em Clientes', () => {
  test('CPF com dígito verificador inválido é rejeitado', async () => {
    const res = await request(app).post('/api/clientes')
      .set('Authorization', `Bearer ${token}`)
      .send({ cliente: 'Cliente CPF Ruim', tipo: 'FISICA', cpf_cnpj: '11111111111' });
    expect(res.status).toBe(400);
  });

  test('CPF válido é aceito', async () => {
    const res = await request(app).post('/api/clientes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cliente: 'Cliente CPF Bom Jest', tipo: 'FISICA', cpf_cnpj: '52998224725',
        email: 'cliente.cpfbom@jest.com', telefone: '11987654321',
        logradouro: 'Rua Jest', bairro: 'Bairro Jest', cep: '01310100',
      });
    expect(res.status).toBe(201);
    await request(app).delete(`/api/clientes/${res.body.id_cliente}`).set('Authorization', `Bearer ${token}`);
  });
});

describe('PUT parcial não zera campos não enviados (buildUpdate)', () => {
  let idCargo;

  afterAll(async () => {
    if (idCargo) await request(app).delete(`/api/cargos/${idCargo}`).set('Authorization', `Bearer ${token}`);
  });

  test('editar só a descrição do cargo preserva o nome do cargo', async () => {
    const criar = await request(app).post('/api/cargos')
      .set('Authorization', `Bearer ${token}`)
      .send({ cargo: 'Cargo Jest', descricao: 'Descrição original' });
    idCargo = criar.body.id_cargo;

    await request(app).put(`/api/cargos/${idCargo}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ descricao: 'Nova descrição' });

    const lista = await request(app).get('/api/cargos').set('Authorization', `Bearer ${token}`);
    const cargo = lista.body.find((c) => c.id_cargo === idCargo);
    expect(cargo.cargo).toBe('Cargo Jest');
    expect(cargo.descricao).toBe('Nova descrição');
  });
});
