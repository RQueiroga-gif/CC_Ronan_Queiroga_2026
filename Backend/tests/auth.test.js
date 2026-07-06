const request = require('supertest');
const mysql = require('mysql2/promise');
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
    await request(app).delete(`/api/usuarios/${idUsuarioTeste}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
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
    await request(app).delete(`/api/usuarios/${idSupervisor}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  });

  test('supervisor não tem acesso a /api/usuarios (gestão de usuários é exclusiva do ADMIN)', async () => {
    const res = await request(app).put(`/api/usuarios/${idSupervisor}`)
      .set('Authorization', `Bearer ${tokenSupervisor}`)
      .send({ perfil: 'ADMIN' });
    expect(res.status).toBe(403);
  });

  test('perfil inválido é rejeitado (ADMIN)', async () => {
    const res = await request(app).put(`/api/usuarios/${idSupervisor}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ perfil: 'HACKERMAN' });
    expect(res.status).toBe(400);
  });
});

describe('Confirmação de senha para excluir usuário/produto', () => {
  let tokenAdmin, idUsuarioTeste;

  beforeAll(async () => {
    const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
    tokenAdmin = login.body.token;

    const criar = await request(app).post('/api/usuarios')
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ login: 'teste_del_senha_jest', senha: 'Teste1234', perfil: 'FINANCEIRO' });
    idUsuarioTeste = criar.body.id_usuario;
  });

  test('excluir usuário sem informar senha retorna 400', async () => {
    const res = await request(app).delete(`/api/usuarios/${idUsuarioTeste}`)
      .set('Authorization', `Bearer ${tokenAdmin}`);
    expect(res.status).toBe(400);
  });

  test('excluir usuário com senha errada retorna 401 e não remove', async () => {
    const res = await request(app).delete(`/api/usuarios/${idUsuarioTeste}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ senha: 'senha_errada' });
    expect(res.status).toBe(401);

    const consulta = await request(app).get('/api/usuarios').set('Authorization', `Bearer ${tokenAdmin}`);
    expect(consulta.body.some((u) => u.id_usuario === idUsuarioTeste)).toBe(true);
  });

  test('excluir usuário com senha correta funciona', async () => {
    const res = await request(app).delete(`/api/usuarios/${idUsuarioTeste}`)
      .set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ senha: 'admin_teste_123' });
    expect(res.status).toBe(200);

    const consulta = await request(app).get('/api/usuarios').set('Authorization', `Bearer ${tokenAdmin}`);
    expect(consulta.body.some((u) => u.id_usuario === idUsuarioTeste)).toBe(false);
  });
});

describe('Dar baixa / reativar produto', () => {
  let tokenAdmin, idProduto;

  beforeAll(async () => {
    const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
    tokenAdmin = login.body.token;

    const pool = await mysql.createConnection({
      host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
    });
    await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");
    await pool.end();

    const produto = await request(app).post('/api/produtos').set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ produto: 'Produto Baixa Jest', unidade: 'UN', preco_venda: 10, estoque_minimo: 1 });
    idProduto = produto.body.id_produto;
  });

  afterAll(async () => {
    await request(app).delete(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  });

  test('dar baixa sem senha retorna 400 e não inativa', async () => {
    const res = await request(app).post(`/api/produtos/${idProduto}/baixa`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(res.status).toBe(400);
    const consulta = await request(app).get(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(consulta.body.status).toBe('ATIVO');
  });

  test('dar baixa com senha errada retorna 401 e não inativa', async () => {
    const res = await request(app).post(`/api/produtos/${idProduto}/baixa`).set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ senha: 'senha_errada' });
    expect(res.status).toBe(401);
    const consulta = await request(app).get(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(consulta.body.status).toBe('ATIVO');
  });

  test('dar baixa com senha correta inativa o produto', async () => {
    const res = await request(app).post(`/api/produtos/${idProduto}/baixa`).set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ senha: 'admin_teste_123' });
    expect(res.status).toBe(200);
    const consulta = await request(app).get(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(consulta.body.status).toBe('INATIVO');
  });

  test('dar baixa de novo (já inativo) é rejeitado', async () => {
    const res = await request(app).post(`/api/produtos/${idProduto}/baixa`).set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ senha: 'admin_teste_123' });
    expect(res.status).toBe(400);
  });

  test('reativar não exige senha e volta o produto a ATIVO', async () => {
    const res = await request(app).post(`/api/produtos/${idProduto}/reativar`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(res.status).toBe(200);
    const consulta = await request(app).get(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`);
    expect(consulta.body.status).toBe('ATIVO');
  });
});
