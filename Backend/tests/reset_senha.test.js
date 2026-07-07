const request = require('supertest');
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

// O backend guarda apenas o SHA-256 do reset_token (o token bruto só vai no e-mail). Para testar
// o fluxo de redefinição de ponta a ponta, semeamos o hash diretamente no banco — exatamente como
// o /auth/esqueci-senha faria — e usamos o token bruto correspondente nas chamadas.
const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');

let tokenAdmin, idUsuario, tokenUsuario, pool;

beforeAll(async () => {
  await dbReady;
  const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
  tokenAdmin = login.body.token;

  const criar = await request(app).post('/api/usuarios').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ login: 'teste_reset_jest', senha: 'Senha1234', perfil: 'ATENDENTE', email_login: 'reset@jest.com' });
  idUsuario = criar.body.id_usuario;
  const loginUser = await request(app).post('/auth/login').send({ login: 'teste_reset_jest', senha: 'Senha1234' });
  tokenUsuario = loginUser.body.token;

  pool = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
  });
});

afterAll(async () => {
  await request(app).delete(`/api/usuarios/${idUsuario}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
  await pool.end();
});

describe('Redefinição de senha', () => {
  test('token inexistente retorna 400', async () => {
    const res = await request(app).post('/auth/resetar-senha').send({ token: 'nao-existe', nova_senha: 'NovaSenha1' });
    expect(res.status).toBe(400);
  });

  test('token expirado retorna 400', async () => {
    await pool.query(
      'UPDATE usuarios SET reset_token = ?, reset_token_expira = DATE_SUB(NOW(), INTERVAL 1 HOUR) WHERE id_usuario = ?',
      [sha256('token-expirado'), idUsuario]
    );
    const res = await request(app).post('/auth/resetar-senha').send({ token: 'token-expirado', nova_senha: 'NovaSenha1' });
    expect(res.status).toBe(400);
  });

  test('senha fraca é rejeitada mesmo com token válido', async () => {
    await pool.query(
      'UPDATE usuarios SET reset_token = ?, reset_token_expira = DATE_ADD(NOW(), INTERVAL 1 HOUR) WHERE id_usuario = ?',
      [sha256('token-valido'), idUsuario]
    );
    const res = await request(app).post('/auth/resetar-senha').send({ token: 'token-valido', nova_senha: '123' });
    expect(res.status).toBe(400);
  });

  test('token válido redefine a senha, invalida a sessão antiga e não pode ser reutilizado', async () => {
    // reset_token ainda válido do teste anterior (não foi consumido, pois a senha era fraca).
    const res = await request(app).post('/auth/resetar-senha').send({ token: 'token-valido', nova_senha: 'NovaSenha1' });
    expect(res.status).toBe(200);

    // token_version foi incrementado — a sessão emitida antes do reset deixa de valer.
    const sessaoAntiga = await request(app).get('/api/me').set('Authorization', `Bearer ${tokenUsuario}`);
    expect(sessaoAntiga.status).toBe(401);

    // Login com a nova senha funciona.
    const novoLogin = await request(app).post('/auth/login').send({ login: 'teste_reset_jest', senha: 'NovaSenha1' });
    expect(novoLogin.status).toBe(200);

    // O mesmo token de reset não serve duas vezes (foi limpo no banco).
    const reuso = await request(app).post('/auth/resetar-senha').send({ token: 'token-valido', nova_senha: 'OutraSenha1' });
    expect(reuso.status).toBe(400);
  });
});
