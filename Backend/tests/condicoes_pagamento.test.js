const request = require('supertest');
const { app, dbReady } = require('../server');

let token, idFormaA, idFormaB;

beforeAll(async () => {
  await dbReady;
  const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
  token = login.body.token;

  const formaA = await request(app).post('/api/formas-pagamento').set('Authorization', `Bearer ${token}`)
    .send({ forma_pagamento: 'Boleto Jest' });
  idFormaA = formaA.body.id_forma_pagamento;
  const formaB = await request(app).post('/api/formas-pagamento').set('Authorization', `Bearer ${token}`)
    .send({ forma_pagamento: 'Cartão Jest' });
  idFormaB = formaB.body.id_forma_pagamento;
});

afterAll(async () => {
  await request(app).delete(`/api/formas-pagamento/${idFormaA}`).set('Authorization', `Bearer ${token}`);
  await request(app).delete(`/api/formas-pagamento/${idFormaB}`).set('Authorization', `Bearer ${token}`);
});

test('cria condição de pagamento com parcelas e soma de percentual correta', async () => {
  const res = await request(app).post('/api/condicoes-pagamento').set('Authorization', `Bearer ${token}`).send({
    condicao_pagamento: '30/60/90 Jest',
    juros: 1.5,
    parcelas: [
      { id_forma_pagamento: idFormaA, dias_vencimento: 30, percentual: 33.33 },
      { id_forma_pagamento: idFormaA, dias_vencimento: 60, percentual: 33.33 },
      { id_forma_pagamento: idFormaB, dias_vencimento: 90, percentual: 33.34 },
    ],
  });
  expect(res.status).toBe(201);
  const id = res.body.id_condicao_pagamento;

  const detalhe = await request(app).get(`/api/condicoes-pagamento/${id}`).set('Authorization', `Bearer ${token}`);
  expect(detalhe.status).toBe(200);
  expect(detalhe.body.quantidade_parcelas).toBe(3);
  expect(detalhe.body.parcelas).toHaveLength(3);
  expect(detalhe.body.parcelas[2].forma_pagamento).toBe('Cartão Jest');

  await request(app).delete(`/api/condicoes-pagamento/${id}`).set('Authorization', `Bearer ${token}`);
});

test('rejeita condição de pagamento cuja soma de percentuais não fecha em 100%', async () => {
  const res = await request(app).post('/api/condicoes-pagamento').set('Authorization', `Bearer ${token}`).send({
    condicao_pagamento: 'Condição Incompleta Jest',
    parcelas: [{ id_forma_pagamento: idFormaA, dias_vencimento: 0, percentual: 50 }],
  });
  expect(res.status).toBe(400);
});

test('rejeita parcela sem forma de pagamento', async () => {
  const res = await request(app).post('/api/condicoes-pagamento').set('Authorization', `Bearer ${token}`).send({
    condicao_pagamento: 'Condição Sem Forma Jest',
    parcelas: [{ dias_vencimento: 0, percentual: 100 }],
  });
  expect(res.status).toBe(400);
});

test('edita condição de pagamento substituindo as parcelas', async () => {
  const criar = await request(app).post('/api/condicoes-pagamento').set('Authorization', `Bearer ${token}`).send({
    condicao_pagamento: 'À vista Jest',
    parcelas: [{ id_forma_pagamento: idFormaA, dias_vencimento: 0, percentual: 100 }],
  });
  const id = criar.body.id_condicao_pagamento;

  const editar = await request(app).put(`/api/condicoes-pagamento/${id}`).set('Authorization', `Bearer ${token}`).send({
    condicao_pagamento: '2x Jest',
    parcelas: [
      { id_forma_pagamento: idFormaB, dias_vencimento: 0, percentual: 50 },
      { id_forma_pagamento: idFormaB, dias_vencimento: 30, percentual: 50 },
    ],
  });
  expect(editar.status).toBe(200);

  const detalhe = await request(app).get(`/api/condicoes-pagamento/${id}`).set('Authorization', `Bearer ${token}`);
  expect(detalhe.body.condicao_pagamento).toBe('2x Jest');
  expect(detalhe.body.quantidade_parcelas).toBe(2);
  expect(detalhe.body.parcelas).toHaveLength(2);

  await request(app).delete(`/api/condicoes-pagamento/${id}`).set('Authorization', `Bearer ${token}`);
});
