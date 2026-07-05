const request = require('supertest');
const { app, dbReady } = require('../server');

beforeAll(async () => { await dbReady; });

describe('Autenticação', () => {
  test('login com credenciais corretas retorna token', async () => {
    const res = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.perfil).toBe('ADMIN');
  });

  test('login com senha errada retorna 401', async () => {
    const res = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'senha_errada' });
    expect(res.status).toBe(401);
  });

  test('rota protegida sem token retorna 401', async () => {
    const res = await request(app).get('/api/clientes');
    expect(res.status).toBe(401);
  });

  test('rota protegida com token inválido retorna 401', async () => {
    const res = await request(app).get('/api/clientes').set('Authorization', 'Bearer token-invalido');
    expect(res.status).toBe(401);
  });
});

describe('Revogação de sessão (token_version)', () => {
  let tokenAdmin, idUsuarioTeste, tokenUsuarioTeste;

  beforeAll(async () => {
    const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
    tokenAdmin = login.body.token;

    const criar = await request(app).post('/api/usuarios')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ login: 'teste_tv_jest', senha: 'Teste1234', perfil: 'FINANCEIRO' });
    idUsuarioTeste = criar.body.id_usuario;

    const loginTeste = await request(app).post('/auth/login').send({ login: 'teste_tv_jest', senha: 'Teste1234' });
    tokenUsuarioTeste = loginTeste.body.token;
  });

  afterAll(async () => {
    await request(app).delete(`/api/usuarios/${idUsuarioTeste}`).set('Authorization', `Bearer ${tokenAdmin}`);
  });

  test('token funciona antes de qualquer mudança', async () => {
    const res = await request(app).get('/api/me').set('Authorization', `Bearer ${tokenUsuarioTeste}`);
    expect(res.status).toBe(200);
  });

  test('mudar o status do usuário invalida o token antigo imediatamente', async () => {
    const upd = await request(app).put(`/api/usuarios/${idUsuarioTeste}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ status: 'INATIVO' });
    expect(upd.status).toBe(200);

    const res = await request(app).get('/api/me').set('Authorization', `Bearer ${tokenUsuarioTeste}`);
    expect(res.status).toBe(401);
  });
});

describe('Escalonamento de privilégio (PUT /api/usuarios/:id)', () => {
  let tokenAdmin, idSupervisor, tokenSupervisor;

  beforeAll(async () => {
    const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
    tokenAdmin = login.body.token;

    const criar = await request(app).post('/api/usuarios')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ login: 'teste_supervisor_jest', senha: 'Teste1234', perfil: 'SUPERVISOR' });
    idSupervisor = criar.body.id_usuario;

    const loginSup = await request(app).post('/auth/login').send({ login: 'teste_supervisor_jest', senha: 'Teste1234' });
    tokenSupervisor = loginSup.body.token;
  });

  afterAll(async () => {
    await request(app).delete(`/api/usuarios/${idSupervisor}`).set('Authorization', `Bearer ${tokenAdmin}`);
  });

  test('supervisor não pode se auto-promover a ADMIN', async () => {
    const res = await request(app).put(`/api/usuarios/${idSupervisor}`)
      .set('Authorization', `Bearer ${tokenSupervisor}`)
      .send({ perfil: 'ADMIN' });
    expect(res.status).toBe(403);
  });

  test('perfil inválido é rejeitado', async () => {
    const res = await request(app).put(`/api/usuarios/${idSupervisor}`)
      .set('Authorization', `Bearer ${tokenSupervisor}`)
      .send({ perfil: 'HACKERMAN' });
    expect(res.status).toBe(400);
  });
});
