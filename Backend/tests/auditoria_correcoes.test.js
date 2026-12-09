// Correções da auditoria completa do ERP: cada teste reproduz um problema apontado e verifica
// que ele não acontece mais.
const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

let pool, tokenAdmin;
const tokens = {};
const ids = {};
let idCliente, idFuncionario, idForma, idCond30, idCond0, idCondVazia, idFornecedor;
let numNota = 880000;

const comoAdmin = (r) => r.set('Authorization', `Bearer ${tokenAdmin}`);
const como = (perfil, r) => r.set('Authorization', `Bearer ${tokens[perfil]}`);
const hoje = () => new Date().toLocaleDateString('sv-SE');

async function novoProduto(nome, extra = {}) {
  const r = await comoAdmin(request(app).post('/api/produtos'))
    .send({ produto: nome, unidade: 'UN', preco_venda: 50, custo_medio: 20, estoque_minimo: 0, ...extra });
  expect(r.status).toBe(201);
  const inv = await comoAdmin(request(app).post('/api/estoque/ajuste'))
    .send({ id_produto: r.body.id_produto, tipo_movimento: 'ENTRADA', quantidade: 100, motivo: 'INVENTARIO' });
  expect(inv.status).toBe(200);
  return r.body.id_produto;
}

const vender = (venda, itens) => como('VENDAS', request(app).post('/api/vendas')).send({
  venda: { id_cliente: idCliente, id_funcionario: idFuncionario, ...venda }, itens,
});

async function compraConfirmada(codProd, valorUnitario, idCondPagto, dataEmissaoNfe = hoje()) {
  const c = await comoAdmin(request(app).post('/api/compras')).send({
    nota: { numNfe: ++numNota, serie: 1, modelo: '55', codForn: idFornecedor, dataEmissaoNfe },
    idCondPagto, itens: [{ codProd, quantidadeComprada: 1, valorUnitario }],
  });
  expect(c.status).toBe(201);
  expect((await comoAdmin(request(app).post(`/api/compras/${c.body.idCompra}/confirmar`))).status).toBe(200);
  return c.body.idCompra;
}

beforeAll(async () => {
  await dbReady;
  tokenAdmin = (await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' })).body.token;
  pool = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
  });
  for (const perfil of ['VENDAS', 'SUPERVISOR', 'ESTOQUE', 'FINANCEIRO']) {
    const login = `aud_${perfil.toLowerCase()}_jest`;
    const u = await comoAdmin(request(app).post('/api/usuarios')).send({ login, senha: 'Teste1234', perfil });
    ids[perfil] = u.body.id_usuario;
    tokens[perfil] = (await request(app).post('/auth/login').send({ login, senha: 'Teste1234' })).body.token;
  }
  await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");
  const [c] = await pool.query("INSERT INTO cargos (cargo) VALUES ('Cargo Aud Jest')");
  idFuncionario = (await pool.query("INSERT INTO funcionarios (funcionario, cpf_cnpj, id_cargo) VALUES ('Func Aud Jest', '90000000201', ?)", [c.insertId]))[0].insertId;
  idCliente = (await pool.query("INSERT INTO clientes (cliente, cpf_cnpj) VALUES ('Cliente Aud Jest', '90000000202')"))[0].insertId;
  idFornecedor = (await pool.query("INSERT INTO fornecedores (fornecedor, cpf_cnpj) VALUES ('Fornecedor Aud Jest', '90000000000203')"))[0].insertId;
  idForma = (await pool.query("INSERT INTO formas_pagamento (forma_pagamento) VALUES ('Dinheiro Aud Jest')"))[0].insertId;

  const cond = async (nome, dias, comParcela = true) => {
    const [r] = await pool.query('INSERT INTO condicoes_pagamento (condicao_pagamento, quantidade_parcelas) VALUES (?, 1)', [nome]);
    if (comParcela) {
      await pool.query(
        `INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual)
         VALUES (?,?,1,?,100)`, [r.insertId, idForma, dias]);
    }
    return r.insertId;
  };
  idCond30 = await cond('30d Aud Jest', 30);
  idCond0 = await cond('0d Aud Jest', 0);
  idCondVazia = await cond('Vazia Aud Jest', 0, false);
});

afterAll(async () => {
  for (const id of Object.values(ids)) await comoAdmin(request(app).delete(`/api/usuarios/${id}`)).send({ senha: 'admin_teste_123' });
  await pool.end();
});

describe('DRE (crítico)', () => {
  test('compra de mercadoria não é subtraída como despesa e título cancelado não conta', async () => {
    const mes = new Date().getMonth() + 1, ano = new Date().getFullYear();
    const dre = async () => (await como('FINANCEIRO', request(app).get(`/api/dre?mes=${mes}&ano=${ano}`))).body;
    const antes = await dre();
    const p = await novoProduto('Produto DRE Aud Jest');
    await compraConfirmada(p, 100, idCond0);                       // vence hoje → entra no período
    const cancelada = await compraConfirmada(p, 50, idCond0);
    expect((await como('SUPERVISOR', request(app).put(`/api/contas-pagar/${cancelada}/1`))
      .send({ status: 'CANCELADA', motivo: 'Nota devolvida ao fornecedor' })).status).toBe(200);

    const depois = await dre();
    expect(depois.despesas_operacionais).toBe(0);
    expect(depois.resultado_operacional).toBeCloseTo(depois.margem_bruta, 2); // sem dupla contagem
    expect(depois.compras_mercadoria_periodo - antes.compras_mercadoria_periodo).toBeCloseTo(100, 2);
  });
});

describe('Importação CSV (crítico)', () => {
  const csv = (nome) => Buffer.from(`produto,unidade,preco_venda,custo_medio,saldo_atual,estoque_minimo\n${nome},UN,10,4,25,0\n`);
  const saldoDe = async (nome) => {
    const [[p]] = await pool.query('SELECT e.saldo_atual, e.codProd FROM ProdutosEstoque e JOIN Produtos p ON p.codProd = e.codProd WHERE p.descProd = ?', [nome]);
    return p;
  };

  test('operador: produto entra com saldo 0 e o saldo da planilha é ignorado com aviso', async () => {
    const r = await como('ESTOQUE', request(app).post('/api/produtos/importar-csv')).attach('arquivo', csv('CSV Operador Aud Jest'), 'p.csv');
    expect(r.status).toBe(200);
    expect(r.body.importados).toBe(1);
    expect(r.body.avisos).toHaveLength(1);
    expect(parseFloat((await saldoDe('CSV Operador Aud Jest')).saldo_atual)).toBe(0);
  });

  test('gestor: o saldo entra como INVENTARIO no kardex (com rastro)', async () => {
    const r = await como('SUPERVISOR', request(app).post('/api/produtos/importar-csv')).attach('arquivo', csv('CSV Gestor Aud Jest'), 'p.csv');
    expect(r.status).toBe(200);
    const p = await saldoDe('CSV Gestor Aud Jest');
    expect(parseFloat(p.saldo_atual)).toBe(25);
    const [[mov]] = await pool.query('SELECT origem, motivo, id_usuario FROM movimentacao_estoque WHERE id_produto = ?', [p.codProd]);
    expect(mov).toEqual({ origem: 'INVENTARIO', motivo: 'INVENTARIO', id_usuario: ids.SUPERVISOR });
  });
});

describe('Vendas e títulos (alto)', () => {
  test('cancelar venda com parcela já recebida exige estornar a baixa antes', async () => {
    const p = await novoProduto('Produto Cancel Aud Jest');
    const v = await vender({ id_condicao_pagamento: idCond0 }, [{ id_produto: p, quantidade: 1 }]);
    expect(v.status).toBe(201);
    expect((await como('FINANCEIRO', request(app).put(`/api/contas-receber/${v.body.id_venda}/1`)).send({ status: 'RECEBIDA' })).status).toBe(200);

    const bloqueado = await como('SUPERVISOR', request(app).post(`/api/vendas/${v.body.id_venda}/cancelar`)).send({ motivo: 'Cliente desistiu' });
    expect(bloqueado.status).toBe(409);
    expect(bloqueado.body.error).toMatch(/já recebida/);

    expect((await como('SUPERVISOR', request(app).put(`/api/contas-receber/${v.body.id_venda}/1`))
      .send({ status: 'ABERTA', motivo: 'Valor devolvido ao cliente' })).status).toBe(200);
    expect((await como('SUPERVISOR', request(app).post(`/api/vendas/${v.body.id_venda}/cancelar`)).send({ motivo: 'Cliente desistiu' })).status).toBe(200);
  });

  test('cancelar venda à vista avisa o valor a devolver', async () => {
    const p = await novoProduto('Produto Avista Aud Jest');
    const v = await vender({ id_forma_pagamento: idForma }, [{ id_produto: p, quantidade: 2 }]);
    const c = await como('SUPERVISOR', request(app).post(`/api/vendas/${v.body.id_venda}/cancelar`)).send({ motivo: 'Produto com defeito' });
    expect(c.status).toBe(200);
    expect(c.body.aviso).toMatch(/devolva/);
  });

  test('condição sem parcelas ou inativa é recusada (antes a venda a prazo ficava sem títulos)', async () => {
    const p = await novoProduto('Produto Cond Aud Jest');
    const vazia = await vender({ id_condicao_pagamento: idCondVazia }, [{ id_produto: p, quantidade: 1 }]);
    expect(vazia.status).toBe(400);
    expect(vazia.body.error).toMatch(/não tem parcelas/);
    await pool.query('UPDATE condicoes_pagamento SET ativo = FALSE WHERE id_condicao_pagamento = ?', [idCond30]);
    const inativa = await vender({ id_condicao_pagamento: idCond30 }, [{ id_produto: p, quantidade: 1 }]);
    expect(inativa.status).toBe(400);
    expect(inativa.body.error).toMatch(/inativa/);
    await pool.query('UPDATE condicoes_pagamento SET ativo = TRUE WHERE id_condicao_pagamento = ?', [idCond30]);
  });

  test('produto e cliente inativos não são vendidos', async () => {
    const p = await novoProduto('Produto Inativo Aud Jest');
    await pool.query("UPDATE ProdutosEstoque SET status = 'INATIVO' WHERE codProd = ?", [p]);
    expect((await vender({ id_forma_pagamento: idForma }, [{ id_produto: p, quantidade: 1 }])).status).toBe(400);

    const p2 = await novoProduto('Produto Ativo Aud Jest');
    await pool.query("UPDATE clientes SET status = 'INATIVO' WHERE id_cliente = ?", [idCliente]);
    const r = await vender({ id_forma_pagamento: idForma }, [{ id_produto: p2, quantidade: 1 }]);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/inativo/);
    await pool.query("UPDATE clientes SET status = 'ATIVO' WHERE id_cliente = ?", [idCliente]);
  });

  test('parcelas da compra vencem a partir da emissão da nota e as datas saem como AAAA-MM-DD', async () => {
    const p = await novoProduto('Produto Venc Aud Jest');
    const idCompra = await compraConfirmada(p, 10, idCond30, '2026-10-20');
    const [[cp]] = await pool.query("SELECT DATE_FORMAT(vencimento, '%Y-%m-%d') AS v FROM contas_pagar WHERE id_compra = ?", [idCompra]);
    expect(cp.v).toBe('2026-11-19');
    const lista = await como('FINANCEIRO', request(app).get('/api/contas-pagar'));
    const titulo = lista.body.find((t) => t.id_compra === idCompra);
    expect(titulo.vencimento).toBe('2026-11-19'); // texto, sem horário/fuso
  });
});

describe('Leitura por perfil (médio)', () => {
  test('perfis sem relação com o módulo não leem vendas/compras; custo médio oculto para o vendedor', async () => {
    expect((await como('ESTOQUE', request(app).get('/api/vendas'))).status).toBe(403);
    expect((await como('VENDAS', request(app).get('/api/compras'))).status).toBe(403);
    expect((await como('VENDAS', request(app).get('/api/estoque'))).status).toBe(403);
    expect((await como('ESTOQUE', request(app).get('/api/clientes'))).status).toBe(403);
    expect((await como('VENDAS', request(app).get('/api/clientes'))).status).toBe(200);

    const p = await novoProduto('Produto Custo Aud Jest');
    const vend = await como('VENDAS', request(app).get(`/api/produtos/${p}`));
    expect(vend.status).toBe(200);
    expect(vend.body).not.toHaveProperty('custo_medio');
    expect(vend.body).toHaveProperty('preco_venda');
    expect((await como('ESTOQUE', request(app).get(`/api/produtos/${p}`))).body).toHaveProperty('custo_medio');
  });
});

describe('Notificações (médio)', () => {
  test('aviso geral lido por um usuário continua não lido para os outros', async () => {
    const n = await como('SUPERVISOR', request(app).post('/api/notificacoes')).send({ titulo: 'Aviso geral Aud Jest' });
    expect(n.status).toBe(201);
    const lida = async (perfil) => (await como(perfil, request(app).get('/api/notificacoes'))).body.find((x) => x.id === n.body.id).lida;
    expect((await como('VENDAS', request(app).put(`/api/notificacoes/${n.body.id}/lida`))).status).toBe(200);
    expect(await lida('VENDAS')).toBe(1);
    expect(await lida('ESTOQUE')).toBe(0);
  });
});

describe('Conta do usuário (alto)', () => {
  test('trocar o e-mail de recuperação exige a senha atual', async () => {
    expect((await como('VENDAS', request(app).put('/api/me')).send({ email: 'novo@jest.com' })).status).toBe(401);
    expect((await como('VENDAS', request(app).put('/api/me')).send({ email: 'novo@jest.com', senha_atual: 'errada123' })).status).toBe(401);
    expect((await como('VENDAS', request(app).put('/api/me')).send({ email: 'novo@jest.com', senha_atual: 'Teste1234' })).status).toBe(200);
    const [[u]] = await pool.query('SELECT email_login FROM usuarios WHERE id_usuario = ?', [ids.VENDAS]);
    expect(u.email_login).toBe('novo@jest.com');
  });
});
