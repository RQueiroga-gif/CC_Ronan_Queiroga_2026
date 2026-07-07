const request = require('supertest');
const { app, dbReady } = require('../server');

// O lockout por conta (tentativas_login/bloqueado_ate) já existia no código, mas nenhum teste
// o cobria — uma regressão que o removesse passaria despercebida. O rate limiter fica desligado
// nos testes (RATE_LIMIT_DISABLED), então aqui só o lockout por CONTA está em jogo.

let tokenAdmin, idUsuario;

beforeAll(async () => {
  await dbReady;
  const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
  tokenAdmin = login.body.token;
  const criar = await request(app).post('/api/usuarios').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ login: 'teste_lockout_jest', senha: 'Senha1234', perfil: 'ATENDENTE' });
  idUsuario = criar.body.id_usuario;
});

afterAll(async () => {
  await request(app).delete(`/api/usuarios/${idUsuario}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
});

describe('Lockout por tentativas de login', () => {
  test('5 senhas erradas bloqueiam a conta (423), e a senha certa depois ainda é barrada', async () => {
    // 4 primeiras: 401 (credenciais inválidas), sem bloquear ainda.
    for (let i = 0; i < 4; i++) {
      const r = await request(app).post('/auth/login').send({ login: 'teste_lockout_jest', senha: 'errada' });
      expect(r.status).toBe(401);
    }
    // 5ª tentativa: dispara o bloqueio.
    const quinta = await request(app).post('/auth/login').send({ login: 'teste_lockout_jest', senha: 'errada' });
    expect(quinta.status).toBe(423);

    // Mesmo com a senha CORRETA, a conta continua bloqueada até o tempo expirar — não até acertar.
    const comSenhaCerta = await request(app).post('/auth/login').send({ login: 'teste_lockout_jest', senha: 'Senha1234' });
    expect(comSenhaCerta.status).toBe(423);
  });
});
