const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

// Venda à vista: NF-e de saída automática e cancelamento refletido na nota.
// (O módulo de caixa foi removido — antes este arquivo era caixa.test.js.)

beforeAll(async () => { await dbReady; });

describe('Venda e NF-e de saída', () => {
  let tokenAdmin;

  beforeAll(async () => {
    const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
    tokenAdmin = login.body.token;
  });

  test('módulo de caixa removido: as rotas não existem mais', async () => {
    const r = await request(app).get('/api/caixa/aberto').set('Authorization', `Bearer ${tokenAdmin}`);
    expect(r.status).toBe(404);
  });

  describe('Venda à vista gera NF-e de saída automaticamente', () => {
    let idUsuarioVendas, idCliente, idProduto, idFuncionario, idCargo, idFormaPagamento, tokenVendas;

    beforeAll(async () => {
      // vendas.id_usuario é NOT NULL e o admin do .env não tem linha real em usuarios —
      // precisa de um usuário de teste de verdade (mesmo padrão de estoque_venda.test.js).
      const usuarioVendas = await request(app).post('/api/usuarios').set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ login: 'teste_caixa_nfe_jest', senha: 'Teste1234', perfil: 'VENDAS' });
      idUsuarioVendas = usuarioVendas.body.id_usuario;
      const loginVendas = await request(app).post('/auth/login').send({ login: 'teste_caixa_nfe_jest', senha: 'Teste1234' });
      tokenVendas = loginVendas.body.token;

      const cliente = await request(app).post('/api/clientes').set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          cliente: 'Cliente Caixa Jest', tipo: 'FISICA', cpf_cnpj: '12345678909',
          email: 'cliente.caixa@jest.com', telefone: '11987654321',
          logradouro: 'Rua Jest', bairro: 'Bairro Jest', cep: '01310100',
        });
      idCliente = cliente.body.id_cliente;

      const pool = await mysql.createConnection({
        host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
      });
      await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");
      await pool.end();

      const produto = await request(app).post('/api/produtos').set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ produto: 'Produto Caixa Jest', unidade: 'UN', preco_venda: 10, custo_medio: 5, estoque_minimo: 5 });
      idProduto = produto.body.id_produto;
      // Produto nasce com saldo_atual=0 — dá entrada via Ajuste de Estoque.
      await request(app).post('/api/estoque/ajuste').set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ id_produto: idProduto, tipo_movimento: 'ENTRADA', quantidade: 50, motivo: 'INVENTARIO' });

      const cargo = await request(app).post('/api/cargos').set('Authorization', `Bearer ${tokenAdmin}`).send({ cargo: 'Cargo Caixa Jest' });
      idCargo = cargo.body.id_cargo;
      const func = await request(app).post('/api/funcionarios').set('Authorization', `Bearer ${tokenAdmin}`)
        .send({
          funcionario: 'Funcionario Caixa Jest', cpf_cnpj: '11144477735', id_cargo: idCargo,
          telefone: '11987654321', data_nascimento: '1990-01-01', data_contratado: '2020-01-01',
        });
      idFuncionario = func.body.id_funcionario;

      const forma = await request(app).post('/api/formas-pagamento').set('Authorization', `Bearer ${tokenAdmin}`)
        .send({ forma_pagamento: 'Dinheiro Caixa Jest' });
      idFormaPagamento = forma.body.id_forma_pagamento;
    });

    afterAll(async () => {
      await request(app).delete(`/api/produtos/${idProduto}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
      await request(app).delete(`/api/clientes/${idCliente}`).set('Authorization', `Bearer ${tokenAdmin}`);
      await request(app).delete(`/api/funcionarios/${idFuncionario}`).set('Authorization', `Bearer ${tokenAdmin}`);
      await request(app).delete(`/api/usuarios/${idUsuarioVendas}`).set('Authorization', `Bearer ${tokenAdmin}`).send({ senha: 'admin_teste_123' });
      await request(app).delete(`/api/formas-pagamento/${idFormaPagamento}`).set('Authorization', `Bearer ${tokenAdmin}`);
    });

    test('venda registrada, cancelada e reflete no status da NF-e', async () => {
      const id_forma_pagamento = idFormaPagamento;

      const venda = await request(app)
        .post('/api/vendas')
        .set('Authorization', `Bearer ${tokenVendas}`)
        .send({
          venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_forma_pagamento, valor_bruto: 10, valor_total: 10 },
          itens: [{ id_produto: idProduto, quantidade: 1, preco_unitario_aplicado: 10 }],
        });

      expect(venda.status).toBe(201);
      expect(venda.body).not.toHaveProperty('aviso_caixa');
      expect(venda.body.id_nfe).toBeTruthy();
      expect(venda.body.numero_nfe).toBeTruthy();

      const detalhe = await request(app)
        .get(`/api/vendas/${venda.body.id_venda}`)
        .set('Authorization', `Bearer ${tokenAdmin}`);
      expect(detalhe.body.numero_nfe).toBe(venda.body.numero_nfe);
      expect(detalhe.body.status_nfe).toBe('AUTORIZADA');

      const cancelar = await request(app)
        .post(`/api/vendas/${venda.body.id_venda}/cancelar`)
        .set('Authorization', `Bearer ${tokenAdmin}`).send({ motivo: 'Cancelamento de teste' });
      expect(cancelar.status).toBe(200);

      const detalheCancelado = await request(app)
        .get(`/api/vendas/${venda.body.id_venda}`)
        .set('Authorization', `Bearer ${tokenAdmin}`);
      expect(detalheCancelado.body.status_nfe).toBe('CANCELADA');
    });
  });
});
