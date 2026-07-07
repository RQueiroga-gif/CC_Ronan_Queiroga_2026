const request = require('supertest');
const { app, dbReady } = require('../server');

// Nos testes o rate limiting fica desligado por padrão (senão a suíte se auto-bloqueia). Aqui
// reativamos pontualmente com RATE_LIMIT_DISABLED='0' para garantir que o loginLimiter realmente
// responde 429 — sem este teste, uma regressão que removesse o limiter passaria a suíte inteira.
// O Jest isola o registro de módulos por arquivo, então tripar o limiter aqui não afeta os demais
// testes; ainda assim restauramos a env no afterAll para não vazar via process.env (que é global).

beforeAll(async () => {
  await dbReady;
  process.env.RATE_LIMIT_DISABLED = '0';
});

afterAll(() => {
  delete process.env.RATE_LIMIT_DISABLED;
});

describe('Rate limiting de login', () => {
  test('a 6ª tentativa em janela curta retorna 429 (limite: 5)', async () => {
    // Login inexistente: cada tentativa cai em 401 sem mexer no lockout por conta de ninguém.
    const tentar = () => request(app).post('/auth/login').send({ login: 'inexistente_rate_jest', senha: 'x' });
    for (let i = 0; i < 5; i++) {
      const r = await tentar();
      expect([401, 429]).toContain(r.status); // as 5 primeiras devem passar pelo handler (401)
    }
    const sexta = await tentar();
    expect(sexta.status).toBe(429);
  });
});
