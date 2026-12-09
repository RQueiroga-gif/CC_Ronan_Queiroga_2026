const request = require('supertest');
const { authenticator } = require('otplib');
const { app, dbReady } = require('../server');

let tokenAdmin, idUsuario2fa, tokenUsuario2fa;

beforeAll(async () => {
  await dbReady;
  const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
  tokenAdmin = login.body.token;

  const usr = await request(app).post('/api/usuarios').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ login: 'teste_2fa_jest', senha: 'Teste1234', perfil: 'VENDAS' });
  idUsuario2fa = usr.body.id_usuario;
  const loginUsr = await request(app).post('/auth/login').send({ login: 'teste_2fa_jest', senha: 'Teste1234' });
  tokenUsuario2fa = loginUsr.body.token;
});

afterAll(async () => {
  await request(app).delete(`/api/usuarios/${idUsuario2fa}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
});

test('fluxo completo: ativar 2FA, login passa a exigir código, código errado rejeita, código certo libera, desativar volta ao normal', async () => {
  // Antes de ativar: login direto, sem exigir código.
  const loginAntes = await request(app).post('/auth/login').send({ login: 'teste_2fa_jest', senha: 'Teste1234' });
  expect(loginAntes.body.requiresTwoFactor).toBeUndefined();
  expect(loginAntes.body.token).toBeTruthy();

  const setup = await request(app).post('/auth/2fa/setup').set('Authorization', `Bearer ${tokenUsuario2fa}`);
  expect(setup.status).toBe(200);
  expect(setup.body.secret).toBeTruthy();
  expect(setup.body.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);

  const confirmaErrado = await request(app).post('/auth/2fa/confirmar').set('Authorization', `Bearer ${tokenUsuario2fa}`)
    .send({ code: '000000' });
  expect(confirmaErrado.status).toBe(400);

  const confirmaCerto = await request(app).post('/auth/2fa/confirmar').set('Authorization', `Bearer ${tokenUsuario2fa}`)
    .send({ code: authenticator.generate(setup.body.secret) });
  expect(confirmaCerto.status).toBe(200);

  // Depois de ativado: login não devolve mais o token direto, exige o segundo passo.
  const loginDepois = await request(app).post('/auth/login').send({ login: 'teste_2fa_jest', senha: 'Teste1234' });
  expect(loginDepois.body.requiresTwoFactor).toBe(true);
  expect(loginDepois.body.tempToken).toBeTruthy();
  expect(loginDepois.body.token).toBeUndefined();

  const passo2Errado = await request(app).post('/auth/login/2fa')
    .send({ tempToken: loginDepois.body.tempToken, code: '000000' });
  expect(passo2Errado.status).toBe(401);

  const passo2Certo = await request(app).post('/auth/login/2fa')
    .send({ tempToken: loginDepois.body.tempToken, code: authenticator.generate(setup.body.secret) });
  expect(passo2Certo.status).toBe(200);
  expect(passo2Certo.body.token).toBeTruthy();

  // O token efêmero (tempToken) nunca deve funcionar como sessão de verdade numa rota protegida.
  const usoIndevido = await request(app).get('/api/me').set('Authorization', `Bearer ${loginDepois.body.tempToken}`);
  expect(usoIndevido.status).toBe(401);

  // Com 2FA ativo: reconfigurar é bloqueado e desativar exige a senha.
  expect((await request(app).post('/auth/2fa/setup').set('Authorization', `Bearer ${passo2Certo.body.token}`)).status).toBe(409);
  expect((await request(app).post('/auth/2fa/desativar').set('Authorization', `Bearer ${passo2Certo.body.token}`)).status).toBe(400);
  expect((await request(app).post('/auth/2fa/desativar').set('Authorization', `Bearer ${passo2Certo.body.token}`).send({ senha: 'errada123' })).status).toBe(401);
  const desativar = await request(app).post('/auth/2fa/desativar').set('Authorization', `Bearer ${passo2Certo.body.token}`).send({ senha: 'Teste1234' });
  expect(desativar.status).toBe(200);

  const loginFinal = await request(app).post('/auth/login').send({ login: 'teste_2fa_jest', senha: 'Teste1234' });
  expect(loginFinal.body.requiresTwoFactor).toBeUndefined();
  expect(loginFinal.body.token).toBeTruthy();
});

test('supervisor pode desativar o 2FA de outro usuário (recuperação de acesso)', async () => {
  // Token novo — o token do beforeAll já foi invalidado (token_version) pelo teste anterior.
  const loginFresco = await request(app).post('/auth/login').send({ login: 'teste_2fa_jest', senha: 'Teste1234' });
  const tokenFresco = loginFresco.body.token;

  const setup = await request(app).post('/auth/2fa/setup').set('Authorization', `Bearer ${tokenFresco}`);
  await request(app).post('/auth/2fa/confirmar').set('Authorization', `Bearer ${tokenFresco}`)
    .send({ code: authenticator.generate(setup.body.secret) });

  const loginComExigencia = await request(app).post('/auth/login').send({ login: 'teste_2fa_jest', senha: 'Teste1234' });
  expect(loginComExigencia.body.requiresTwoFactor).toBe(true);

  const desativarPorSupervisor = await request(app)
    .post(`/api/usuarios/${idUsuario2fa}/2fa/desativar`)
    .set('Authorization', `Bearer ${tokenAdmin}`);
  expect(desativarPorSupervisor.status).toBe(200);

  const loginSemExigencia = await request(app).post('/auth/login').send({ login: 'teste_2fa_jest', senha: 'Teste1234' });
  expect(loginSemExigencia.body.requiresTwoFactor).toBeUndefined();
  expect(loginSemExigencia.body.token).toBeTruthy();
});
