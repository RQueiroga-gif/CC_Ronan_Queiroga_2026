// Correções da AUDITORIA_REGRAS_DE_NEGOCIO.md (fase 1): cada teste reproduz um furo apontado
// na auditoria e verifica que ele foi fechado.
const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

let pool, tokenAdmin;
const tokens = {};
const ids = {};
let idCliente, idFuncionario, idForma, idCond0, idFornecedor;
let numNota = 990000;

const comoAdmin = (r) => r.set('Authorization', `Bearer ${tokenAdmin}`);
const como = (perfil, r) => r.set('Authorization', `Bearer ${tokens[perfil]}`);
const isoLocal = (d) => d.toLocaleDateString('sv-SE');
const diasAtras = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return isoLocal(d); };

async function novoProduto(nome, saldo = 100) {
  const r = await comoAdmin(request(app).post('/api/produtos'))
    .send({ produto: nome, unidade: 'UN', preco_venda: 50, estoque_minimo: 0 });
  expect(r.status).toBe(201);
  if (saldo) {
    const inv = await comoAdmin(request(app).post('/api/estoque/ajuste'))
      .send({ id_produto: r.body.id_produto, tipo_movimento: 'ENTRADA', quantidade: saldo, motivo: 'INVENTARIO' });
    expect(inv.status).toBe(200);
  }
  return r.body.id_produto;
}

const novaCompra = (perfil, codProd, extra = {}, dataEmissaoNfe = isoLocal(new Date())) =>
  como(perfil, request(app).post('/api/compras')).send({
    nota: { numNfe: ++numNota, serie: 1, modelo: '55', codForn: idFornecedor, dataEmissaoNfe },
    itens: [{ codProd, quantidadeComprada: 1, valorUnitario: 10 }], ...extra,
  });

beforeAll(async () => {
  await dbReady;
  tokenAdmin = (await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' })).body.token;
  pool = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
  });
  for (const perfil of ['VENDAS', 'SUPERVISOR', 'ESTOQUE', 'FINANCEIRO', 'COMPRAS']) {
    const login = `rn1_${perfil.toLowerCase()}_jest`;
    const u = await comoAdmin(request(app).post('/api/usuarios')).send({ login, senha: 'Teste1234', perfil });
    ids[perfil] = u.body.id_usuario;
    tokens[perfil] = (await request(app).post('/auth/login').send({ login, senha: 'Teste1234' })).body.token;
  }
  await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");
  const [c] = await pool.query("INSERT INTO cargos (cargo) VALUES ('Cargo RN1 Jest')");
  idFuncionario = (await pool.query("INSERT INTO funcionarios (funcionario, cpf_cnpj, id_cargo) VALUES ('Func RN1 Jest', '90000000301', ?)", [c.insertId]))[0].insertId;
  idCliente = (await pool.query("INSERT INTO clientes (cliente, cpf_cnpj) VALUES ('Cliente RN1 Jest', '90000000302')"))[0].insertId;
  idFornecedor = (await pool.query("INSERT INTO fornecedores (fornecedor, cpf_cnpj) VALUES ('Fornecedor RN1 Jest', '90000000000303')"))[0].insertId;
  idForma = (await pool.query("INSERT INTO formas_pagamento (forma_pagamento) VALUES ('Boleto RN1 Jest')"))[0].insertId;
  const [rc] = await pool.query("INSERT INTO condicoes_pagamento (condicao_pagamento, quantidade_parcelas) VALUES ('0d RN1 Jest', 1)");
  idCond0 = rc.insertId;
  await pool.query(
    `INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual)
     VALUES (?,?,1,0,100)`, [idCond0, idForma]);
});

afterAll(async () => {
  for (const id of Object.values(ids)) await comoAdmin(request(app).delete(`/api/usuarios/${id}`)).send({ senha: 'admin_teste_123' });
  await pool.end();
});

describe('Condição de pagamento (crítico)', () => {
  const criar = (parcelas, extra = {}) => como('FINANCEIRO', request(app).post('/api/condicoes-pagamento'))
    .send({ condicao_pagamento: `Cond RN1 ${Math.random()}`, quantidade_parcelas: parcelas.length, parcelas, ...extra });

  test('parcela de 0%, negativa ou com dias negativos é recusada (a soma 100% não basta)', async () => {
    const p = (dias, percentual) => ({ id_forma_pagamento: idForma, dias_vencimento: dias, percentual });
    expect((await criar([p(0, 50), p(30, 0), p(60, 50)])).status).toBe(400);
    expect((await criar([p(0, 110), p(30, -10)])).status).toBe(400);
    expect((await criar([p(-5, 100)])).status).toBe(400);
    expect((await criar([p(30, 50), p(0, 50)])).status).toBe(400);           // fora de ordem
    expect((await criar([p(0, 100)], { juros: 150 })).status).toBe(400);     // juros > 100%
    expect((await criar([p(0, 50), p(30, 50)])).status).toBe(201);
  });

  test('o banco também recusa percentual 0 (CHECK), mesmo fora da API', async () => {
    await expect(pool.query(
      `INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual)
       VALUES (?,?,2,30,0)`, [idCond0, idForma])).rejects.toMatchObject({ code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
  });

  test('PUT também é validado', async () => {
    expect((await como('FINANCEIRO', request(app).put(`/api/condicoes-pagamento/${idCond0}`)).send({ multa: -1 })).status).toBe(400);
  });

  test('condição usada numa venda não pode ser excluída (FK RESTRICT) — só inativada', async () => {
    const [r] = await pool.query("INSERT INTO condicoes_pagamento (condicao_pagamento, quantidade_parcelas) VALUES ('Usada RN1 Jest', 1)");
    await pool.query(
      `INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual)
       VALUES (?,?,1,0,100)`, [r.insertId, idForma]);
    const p = await novoProduto('Produto Cond Usada RN1 Jest');
    const v = await como('VENDAS', request(app).post('/api/vendas')).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_condicao_pagamento: r.insertId },
      itens: [{ id_produto: p, quantidade: 1 }],
    });
    expect(v.status).toBe(201);
    expect((await como('SUPERVISOR', request(app).delete(`/api/condicoes-pagamento/${r.insertId}`))).status).toBe(409);
    const [[venda]] = await pool.query('SELECT id_condicao_pagamento FROM vendas WHERE id_venda = ?', [v.body.id_venda]);
    expect(venda.id_condicao_pagamento).toBe(r.insertId);
  });
});

describe('Venda', () => {
  test('não aceita mais status ORCAMENTO (baixava estoque sem NF-e)', async () => {
    const p = await novoProduto('Produto Orcamento RN1 Jest');
    const v = await como('VENDAS', request(app).post('/api/vendas')).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_condicao_pagamento: idCond0, status: 'ORCAMENTO' },
      itens: [{ id_produto: p, quantidade: 1 }],
    });
    expect(v.status).toBe(400);
    const [[e]] = await pool.query('SELECT saldo_atual FROM ProdutosEstoque WHERE codProd = ?', [p]);
    expect(parseFloat(e.saldo_atual)).toBe(100);
  });

  test('baixa com data anterior à venda é recusada', async () => {
    const p = await novoProduto('Produto Baixa RN1 Jest');
    const v = await como('VENDAS', request(app).post('/api/vendas')).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_condicao_pagamento: idCond0 },
      itens: [{ id_produto: p, quantidade: 1 }],
    });
    expect(v.status).toBe(201);
    const url = `/api/contas-receber/${v.body.id_venda}/1`;
    const antes = await como('FINANCEIRO', request(app).put(url)).send({ status: 'RECEBIDA', data_recebimento: diasAtras(3) });
    expect(antes.status).toBe(400);
    expect(antes.body.error).toMatch(/anterior/);
    expect((await como('FINANCEIRO', request(app).put(url)).send({ status: 'RECEBIDA', data_recebimento: diasAtras(0) })).status).toBe(200);
  });
});

describe('Compra (crítico)', () => {
  test('sem condição de pagamento não confirma (a dívida sumia)', async () => {
    const p = await novoProduto('Produto Compra Sem Cond RN1 Jest', 0);
    const c = await novaCompra('SUPERVISOR', p);
    expect(c.status).toBe(201);
    const conf = await como('SUPERVISOR', request(app).post(`/api/compras/${c.body.idCompra}/confirmar`));
    expect(conf.status).toBe(400);
    expect(conf.body.error).toMatch(/condição de pagamento/);
  });

  test('compra direta (sem pedido) só é confirmada por gestor', async () => {
    const p = await novoProduto('Produto Compra Direta RN1 Jest', 0);
    const c = await novaCompra('COMPRAS', p, { idCondPagto: idCond0 });
    expect(c.status).toBe(201);
    const url = `/api/compras/${c.body.idCompra}/confirmar`;
    expect((await como('COMPRAS', request(app).post(url))).status).toBe(403);
    expect((await como('SUPERVISOR', request(app).post(url))).status).toBe(200);
  });

  test('cancelar compra exige motivo', async () => {
    const p = await novoProduto('Produto Compra Cancel RN1 Jest', 0);
    const c = await novaCompra('COMPRAS', p, { idCondPagto: idCond0 });
    const url = `/api/compras/${c.body.idCompra}/cancelar`;
    expect((await como('COMPRAS', request(app).put(url)).send({})).status).toBe(400);
    expect((await como('COMPRAS', request(app).put(url)).send({ motivo: 'Fornecedor desistiu da venda' })).status).toBe(200);
  });
});

describe('Pedido de compra', () => {
  test('pedido PARCIAL pode ter o saldo encerrado — por gestor e com motivo', async () => {
    const p = await novoProduto('Produto Pedido Encerrar RN1 Jest', 0);
    const pc = await como('COMPRAS', request(app).post('/api/pedidos-compra')).send({
      id_fornecedor: idFornecedor, id_condicao_pagamento: idCond0,
      itens: [{ id_produto: p, quantidade: 10, preco_unitario: 10 }],
    });
    const url = `/api/pedidos-compra/${pc.body.id_pedido}`;
    expect((await como('SUPERVISOR', request(app).put(`${url}/status`)).send({ status: 'ENVIADO' })).status).toBe(200);
    const [[item]] = await pool.query('SELECT id FROM itens_pedido_compra WHERE id_pedido = ?', [pc.body.id_pedido]);
    const r = await como('COMPRAS', request(app).post(`${url}/receber`))
      .send({ recebimentos: [{ id_item: item.id, qtd_recebida: 4 }], nota: { numNfe: ++numNota, serie: 1, dataEmissaoNfe: isoLocal(new Date()) } });
    expect(r.body.status).toBe('PARCIAL');

    expect((await como('COMPRAS', request(app).put(`${url}/status`)).send({ status: 'CANCELADO', motivo: 'Fornecedor sem estoque' })).status).toBe(403);
    expect((await como('SUPERVISOR', request(app).put(`${url}/status`)).send({ status: 'CANCELADO' })).status).toBe(400);
    expect((await como('SUPERVISOR', request(app).put(`${url}/status`)).send({ status: 'CANCELADO', motivo: 'Fornecedor sem estoque' })).status).toBe(200);
    // o que já chegou continua no estoque
    const [[e]] = await pool.query('SELECT saldo_atual FROM ProdutosEstoque WHERE codProd = ?', [p]);
    expect(parseFloat(e.saldo_atual)).toBe(4);
  });
});

describe('Estoque (crítico)', () => {
  test('a alçada do operador é acumulada em 24 h, não por lançamento', async () => {
    const p = await novoProduto('Produto Fatiado RN1 Jest', 100);
    const saida = (qtd) => como('ESTOQUE', request(app).post('/api/estoque/ajuste'))
      .send({ id_produto: p, tipo_movimento: 'SAIDA', quantidade: qtd, motivo: 'PERDA' });
    expect((await saida(15)).status).toBe(200);   // 15%
    const fatia = await saida(10);                // 10/85 = 11,8% sozinho, mas 25% no acumulado
    expect(fatia.status).toBe(403);
    expect(fatia.body.error).toMatch(/24 h/);
    expect((await saida(5)).status).toBe(200);    // 20% no acumulado — no limite
  });

  test('o Kardex é imutável: movimento não é alterado nem apagado', async () => {
    const p = await novoProduto('Produto Kardex RN1 Jest', 5);
    const [[mov]] = await pool.query('SELECT id_movimento FROM movimentacao_estoque WHERE id_produto = ? LIMIT 1', [p]);
    await expect(pool.query('UPDATE movimentacao_estoque SET quantidade = 500 WHERE id_movimento = ?', [mov.id_movimento]))
      .rejects.toThrow(/nao pode ser alterado/);
    await expect(pool.query('DELETE FROM movimentacao_estoque WHERE id_movimento = ?', [mov.id_movimento]))
      .rejects.toThrow(/nao pode ser apagado/);
  });
});

describe('Fluxo de caixa', () => {
  test('o pago entra no mês da baixa, não no mês do vencimento', async () => {
    const d = new Date(); d.setMonth(d.getMonth() - 2, 10);
    const emissao = isoLocal(d);
    const mesVenc = emissao.slice(0, 7), mesHoje = isoLocal(new Date()).slice(0, 7);
    const fluxo = async () => {
      const saidas = (await comoAdmin(request(app).get('/api/fluxo-caixa?meses=3'))).body.saidas;
      const mes = (m) => saidas.find((s) => s.mes === m) || { pago: 0, pendente: 0 };
      return { venc: mes(mesVenc), hoje: mes(mesHoje) };
    };
    const p = await novoProduto('Produto Fluxo RN1 Jest', 0);
    const c = await novaCompra('SUPERVISOR', p, { idCondPagto: idCond0 }, emissao);
    expect((await como('SUPERVISOR', request(app).post(`/api/compras/${c.body.idCompra}/confirmar`))).status).toBe(200);

    const antes = await fluxo();
    expect((await como('FINANCEIRO', request(app).put(`/api/contas-pagar/${c.body.idCompra}/1`))
      .send({ status: 'PAGA', data_pagamento: isoLocal(new Date()) })).status).toBe(200);
    const depois = await fluxo();

    expect(parseFloat(depois.venc.pendente) - parseFloat(antes.venc.pendente)).toBeCloseTo(-10, 2);
    expect(parseFloat(depois.venc.pago) - parseFloat(antes.venc.pago)).toBeCloseTo(0, 2);
    expect(parseFloat(depois.hoje.pago) - parseFloat(antes.hoje.pago)).toBeCloseTo(10, 2);
  });
});

describe('Orçamento', () => {
  test('exclusão fica registrada na auditoria', async () => {
    const p = await novoProduto('Produto Orc RN1 Jest', 0);
    const o = await comoAdmin(request(app).post('/api/orcamentos'))
      .send({ id_cliente: idCliente, itens: [{ id_produto: p, quantidade: 1, preco_unitario: 50 }] });
    expect(o.status).toBe(201);
    const id = o.body.id_orcamento;
    expect((await como('SUPERVISOR', request(app).delete(`/api/orcamentos/${id}`))).status).toBe(200);
    await new Promise((r) => setTimeout(r, 200)); // registrarExclusao é "dispara e esquece"
    const [[a]] = await pool.query("SELECT COUNT(*) AS n FROM auditoria WHERE entidade = 'orcamentos' AND id_registro = ?", [String(id)]);
    expect(a.n).toBeGreaterThan(0);
  });
});
