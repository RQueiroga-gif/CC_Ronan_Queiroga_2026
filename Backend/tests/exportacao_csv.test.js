'use strict';

const request = require('supertest');
const { app, dbReady } = require('../server');

let tokenAdmin;

beforeAll(async () => {
  await dbReady;
  tokenAdmin = (await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' })).body.token;
});

describe('exportação CSV', () => {
  test.each([
    ['/api/clientes/export.csv', 'id_cliente'],
    ['/api/vendas/export.csv', 'id_venda'],
    ['/api/logs/export.csv', 'id,tipo,nivel'],
  ])('%s vem com BOM UTF-8 e cabeçalho, mesmo sem linhas', async (url, coluna) => {
    const r = await request(app).get(url).set('Authorization', `Bearer ${tokenAdmin}`).buffer(true).parse((res, cb) => {
      let data = ''; res.setEncoding('utf8'); res.on('data', (c) => { data += c; }); res.on('end', () => cb(null, data));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/csv; charset=utf-8/);
    expect(r.body.charCodeAt(0)).toBe(0xFEFF);
    expect(r.body.split('\n')[0]).toContain(coluna);
  });
});
