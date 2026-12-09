// Fase 2 da AUDITORIA_REGRAS_DE_NEGOCIO.md: venda à vista com título, baixa parcial com
// encargos, estorno de compra, devolução de venda, custo acessório e rateio do desconto.
const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

let pool, tokenAdmin;
const tokens = {};
const ids = {};
let idCliente, idFuncionario, idForma, idFornecedor;
let idCond0, idCond2x, idCondJuros, idCondDesc;
let numNota = 995000;

const comoAdmin = (r) => r.set('Authorization', `Bearer ${tokenAdmin}`);
const como = (perfil, r) => r.set('Authorization', `Bearer ${tokens[perfil]}`);
const isoLocal = (d) => d.toLocaleDateString('sv-SE');
const diasAtras = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return isoLocal(d); };
const hoje = () => isoLocal(new Date());

async function novoProduto(nome, saldo = 0, extra = {}) {
  const r = await comoAdmin(request(app).post('/api/produtos'))
    .send({ produto: nome, unidade: 'UN', preco_venda: 50, custo_medio: 20, estoque_minimo: 0, ...extra });
  expect(r.status).toBe(201);
  if (saldo) {
    expect((await comoAdmin(request(app).post('/api/estoque/ajuste'))
      .send({ id_produto: r.body.id_produto, tipo_movimento: 'ENTRADA', quantidade: saldo, motivo: 'INVENTARIO' })).status).toBe(200);
  }
  return r.body.id_produto;
}

const vender = (perfil, venda, itens) => como(perfil, request(app).post('/api/vendas')).send({
  venda: { id_cliente: idCliente, id_funcionario: idFuncionario, ...venda }, itens,
});

async function compraConfirmada(codProd, qtd, valorUnitario, { idCondPagto = idCond0, dataEmissaoNfe = hoje(), extraNota = {} } = {}) {
  const c = await como('SUPERVISOR', request(app).post('/api/compras')).send({
    nota: { numNfe: ++numNota, serie: 1, modelo: '55', codForn: idFornecedor, dataEmissaoNfe, ...extraNota },
    idCondPagto, itens: [{ codProd, quantidadeComprada: qtd, valorUnitario }],
  });
  expect(c.status).toBe(201);
  expect((await como('SUPERVISOR', request(app).post(`/api/compras/${c.body.idCompra}/confirmar`))).status).toBe(200);
  return c.body.idCompra;
}

const estoque = async (id) => {
  const [[e]] = await pool.query('SELECT saldo_atual, custo_medio FROM ProdutosEstoque WHERE codProd = ?', [id]);
  return { saldo: parseFloat(e.saldo_atual), custo: parseFloat(e.custo_medio) };
};
const parcelas = async (tabela, col, id) => (await pool.query(
  `SELECT numero_parcela, valor, valor_baixado, status FROM ${tabela} WHERE ${col} = ? ORDER BY numero_parcela`, [id]))[0]
  .map((p) => ({ n: p.numero_parcela, valor: parseFloat(p.valor), baixado: parseFloat(p.valor_baixado), status: p.status }));

beforeAll(async () => {
  await dbReady;
  tokenAdmin = (await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' })).body.token;
  pool = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
  });
  for (const perfil of ['VENDAS', 'SUPERVISOR', 'FINANCEIRO', 'COMPRAS']) {
    const login = `rn2_${perfil.toLowerCase()}_jest`;
    const u = await comoAdmin(request(app).post('/api/usuarios')).send({ login, senha: 'Teste1234', perfil });
    ids[perfil] = u.body.id_usuario;
    tokens[perfil] = (await request(app).post('/auth/login').send({ login, senha: 'Teste1234' })).body.token;
  }
  await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");
  const [c] = await pool.query("INSERT INTO cargos (cargo) VALUES ('Cargo RN2 Jest')");
  idFuncionario = (await pool.query("INSERT INTO funcionarios (funcionario, cpf_cnpj, id_cargo) VALUES ('Func RN2 Jest', '90000000401', ?)", [c.insertId]))[0].insertId;
  idCliente = (await pool.query("INSERT INTO clientes (cliente, cpf_cnpj) VALUES ('Cliente RN2 Jest', '90000000402')"))[0].insertId;
  idFornecedor = (await pool.query("INSERT INTO fornecedores (fornecedor, cpf_cnpj) VALUES ('Fornecedor RN2 Jest', '90000000000403')"))[0].insertId;
  idForma = (await pool.query("INSERT INTO formas_pagamento (forma_pagamento) VALUES ('Pix RN2 Jest')"))[0].insertId;

  const cond = async (nome, parcelasCond, encargos = {}) => {
    const [r] = await pool.query(
      'INSERT INTO condicoes_pagamento (condicao_pagamento, quantidade_parcelas, juros, multa, desconto) VALUES (?,?,?,?,?)',
      [nome, parcelasCond.length, encargos.juros || 0, encargos.multa || 0, encargos.desconto || 0]);
    for (const [i, [dias, pct]] of parcelasCond.entries()) {
      await pool.query(
        `INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual)
         VALUES (?,?,?,?,?)`, [r.insertId, idForma, i + 1, dias, pct]);
    }
    return r.insertId;
  };
  idCond0 = await cond('0d RN2 Jest', [[0, 100]]);
  idCond2x = await cond('2x RN2 Jest', [[0, 50], [30, 50]]);
  idCondJuros = await cond('Juros RN2 Jest', [[0, 100]], { juros: 3, multa: 2 });
  idCondDesc = await cond('Desc RN2 Jest', [[30, 100]], { desconto: 5 });
});

afterAll(async () => {
  for (const id of Object.values(ids)) await comoAdmin(request(app).delete(`/api/usuarios/${id}`)).send({ senha: 'admin_teste_123' });
  await pool.end();
});

describe('3 — venda à vista', () => {
  test('gera título já RECEBIDO com a baixa no ato; cancelar estorna a baixa', async () => {
    const p = await novoProduto('Produto A Vista RN2 Jest', 10);
    const v = await vender('VENDAS', { id_forma_pagamento: idForma }, [{ id_produto: p, quantidade: 2 }]);
    expect(v.status).toBe(201);
    expect(await parcelas('contas_receber', 'id_venda', v.body.id_venda)).toEqual([{ n: 1, valor: 100, baixado: 100, status: 'RECEBIDA' }]);
    const [[b]] = await pool.query("SELECT valor_pago, estornada FROM baixas_titulo WHERE tipo = 'RECEBER' AND id_ref = ?", [v.body.id_venda]);
    expect([parseFloat(b.valor_pago), b.estornada]).toEqual([100, 0]);

    const c = await como('SUPERVISOR', request(app).post(`/api/vendas/${v.body.id_venda}/cancelar`)).send({ motivo: 'Cliente desistiu na hora' });
    expect(c.status).toBe(200);
    expect(c.body.aviso).toMatch(/devolva/);
    expect((await parcelas('contas_receber', 'id_venda', v.body.id_venda))[0]).toMatchObject({ baixado: 0, status: 'CANCELADA' });
    const [[b2]] = await pool.query("SELECT estornada FROM baixas_titulo WHERE tipo = 'RECEBER' AND id_ref = ?", [v.body.id_venda]);
    expect(b2.estornada).toBe(1);
  });
});

describe('5 — baixa parcial, juros, multa e desconto', () => {
  test('parcela aceita pagamentos parciais e só quita quando o saldo zera; estorno é por baixa', async () => {
    const p = await novoProduto('Produto Parcial RN2 Jest', 10);
    const v = await vender('VENDAS', { id_condicao_pagamento: idCond0 }, [{ id_produto: p, quantidade: 2 }]);
    const url = `/api/contas-receber/${v.body.id_venda}/1/baixas`;
    const b1 = await como('FINANCEIRO', request(app).post(url)).send({ valor: 40 });
    expect(b1.status).toBe(201);
    expect(b1.body).toMatchObject({ status: 'ABERTA', saldo: 60 });
    expect((await como('FINANCEIRO', request(app).post(url)).send({ valor: 70 })).status).toBe(400); // > saldo
    const b2 = await como('FINANCEIRO', request(app).post(url)).send({ valor: 60 });
    expect(b2.body).toMatchObject({ status: 'RECEBIDA', saldo: 0 });

    const lista = (await como('FINANCEIRO', request(app).get(url))).body;
    expect(lista.map((b) => parseFloat(b.valor_principal))).toEqual([40, 60]);

    const estorno = `/api/contas-receber/baixas/${b2.body.id_baixa}/estorno`;
    expect((await como('FINANCEIRO', request(app).post(estorno)).send({ motivo: 'Pix devolvido pelo banco' })).status).toBe(403);
    expect((await como('SUPERVISOR', request(app).post(estorno)).send({})).status).toBe(400);
    expect((await como('SUPERVISOR', request(app).post(estorno)).send({ motivo: 'Pix devolvido pelo banco' })).status).toBe(200);
    expect(await parcelas('contas_receber', 'id_venda', v.body.id_venda)).toEqual([{ n: 1, valor: 100, baixado: 40, status: 'ABERTA' }]);
    expect((await como('SUPERVISOR', request(app).post(estorno)).send({ motivo: 'De novo por engano' })).status).toBe(400);
  });

  test('atraso aplica multa e juros da condição; dispensar exige gestor', async () => {
    const p = await novoProduto('Produto Juros RN2 Jest');
    const idCompra = await compraConfirmada(p, 10, 10, { idCondPagto: idCondJuros, dataEmissaoNfe: diasAtras(10) });
    const base = `/api/contas-pagar/${idCompra}/1`;
    const sim = (await como('FINANCEIRO', request(app).get(`${base}/encargos?valor=50`))).body;
    // 10 dias de atraso sobre 50: multa 2% = 1,00; juros 3% a.m. pro rata = 50 × 3% × 10/30 = 0,50
    expect(sim).toMatchObject({ dias_atraso: 10, principal: 50, multa: 1, juros: 0.5, desconto: 0, valor_pago: 51.5 });

    expect((await como('FINANCEIRO', request(app).post(`${base}/baixas`)).send({ valor: 50, juros: 0, multa: 0 })).status).toBe(403);
    const b = await como('FINANCEIRO', request(app).post(`${base}/baixas`)).send({ valor: 50 });
    expect(b.status).toBe(201);
    expect(b.body).toMatchObject({ juros: 0.5, multa: 1, valor_pago: 51.5, status: 'ABERTA' });
    const g = await como('SUPERVISOR', request(app).post(`${base}/baixas`)).send({ valor: 50, juros: 0, multa: 0 });
    expect(g.body).toMatchObject({ valor_pago: 50, status: 'PAGA' });
  });

  test('pagamento em dia aplica o desconto da condição; desconto maior exige gestor', async () => {
    const p = await novoProduto('Produto Desc RN2 Jest', 10);
    const v = await vender('VENDAS', { id_condicao_pagamento: idCondDesc }, [{ id_produto: p, quantidade: 2 }]);
    const url = `/api/contas-receber/${v.body.id_venda}/1/baixas`;
    expect((await como('FINANCEIRO', request(app).post(url)).send({ desconto: 20 })).status).toBe(403);
    const b = await como('FINANCEIRO', request(app).post(url)).send({});
    expect(b.body).toMatchObject({ valor_principal: 100, desconto: 5, valor_pago: 95, status: 'RECEBIDA' });
  });

  test('o PUT antigo (status RECEBIDA) continua quitando o saldo inteiro', async () => {
    const p = await novoProduto('Produto Put RN2 Jest', 10);
    const v = await vender('VENDAS', { id_condicao_pagamento: idCond0 }, [{ id_produto: p, quantidade: 1 }]);
    const r = await como('FINANCEIRO', request(app).put(`/api/contas-receber/${v.body.id_venda}/1`)).send({ status: 'RECEBIDA' });
    expect(r.status).toBe(200);
    expect(await parcelas('contas_receber', 'id_venda', v.body.id_venda)).toEqual([{ n: 1, valor: 50, baixado: 50, status: 'RECEBIDA' }]);
  });
});

describe('4 — estorno de compra confirmada', () => {
  test('desfaz estoque (com custo médio), cancela as parcelas; exige gestor e motivo', async () => {
    const p = await novoProduto('Produto Estorno RN2 Jest', 0, { custo_medio: 0 });
    await compraConfirmada(p, 10, 20);
    const idB = await compraConfirmada(p, 10, 10);
    expect(await estoque(p)).toEqual({ saldo: 20, custo: 15 });

    const url = `/api/compras/${idB}/estornar`;
    expect((await como('COMPRAS', request(app).post(url)).send({ motivo: 'Mercadoria com defeito' })).status).toBe(403);
    expect((await como('SUPERVISOR', request(app).post(url)).send({})).status).toBe(400);
    expect((await como('SUPERVISOR', request(app).post(url)).send({ motivo: 'Mercadoria com defeito' })).status).toBe(200);
    expect(await estoque(p)).toEqual({ saldo: 10, custo: 20 });
    expect((await parcelas('contas_pagar', 'id_compra', idB))[0].status).toBe('CANCELADA');
    const [[c]] = await pool.query('SELECT statusCompra FROM Compras WHERE idCompra = ?', [idB]);
    expect(c.statusCompra).toBe('CANCELADA');
    expect((await como('SUPERVISOR', request(app).post(url)).send({ motivo: 'Mercadoria com defeito' })).status).toBe(400);
  });

  test('recusa se parte já saiu do estoque ou se alguma parcela foi paga', async () => {
    const p = await novoProduto('Produto Estorno Vendido RN2 Jest');
    const id = await compraConfirmada(p, 5, 10);
    await vender('VENDAS', { id_forma_pagamento: idForma }, [{ id_produto: p, quantidade: 1 }]);
    const r = await como('SUPERVISOR', request(app).post(`/api/compras/${id}/estornar`)).send({ motivo: 'Nota lançada errada' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/parte já saiu/);

    const p2 = await novoProduto('Produto Estorno Pago RN2 Jest');
    const id2 = await compraConfirmada(p2, 5, 10);
    await como('FINANCEIRO', request(app).post(`/api/contas-pagar/${id2}/1/baixas`)).send({ valor: 10 });
    expect((await como('SUPERVISOR', request(app).post(`/api/compras/${id2}/estornar`)).send({ motivo: 'Nota lançada errada' })).status).toBe(409);
  });

  test('compra vinda de pedido devolve o saldo ao pedido', async () => {
    const p = await novoProduto('Produto Estorno Pedido RN2 Jest');
    const pc = await como('COMPRAS', request(app).post('/api/pedidos-compra')).send({
      id_fornecedor: idFornecedor, id_condicao_pagamento: idCond0, itens: [{ id_produto: p, quantidade: 10, preco_unitario: 10 }],
    });
    const url = `/api/pedidos-compra/${pc.body.id_pedido}`;
    await como('SUPERVISOR', request(app).put(`${url}/status`)).send({ status: 'ENVIADO' });
    const [[item]] = await pool.query('SELECT id FROM itens_pedido_compra WHERE id_pedido = ?', [pc.body.id_pedido]);
    const r = await como('COMPRAS', request(app).post(`${url}/receber`))
      .send({ recebimentos: [{ id_item: item.id, qtd_recebida: 4 }], nota: { numNfe: ++numNota, serie: 1, dataEmissaoNfe: hoje() } });
    expect(r.body.status).toBe('PARCIAL');
    expect((await como('SUPERVISOR', request(app).post(`/api/compras/${r.body.id_compra}/estornar`)).send({ motivo: 'Lote devolvido' })).status).toBe(200);
    const [[ped]] = await pool.query('SELECT status FROM pedidos_compra WHERE id_pedido = ?', [pc.body.id_pedido]);
    const [[it]] = await pool.query('SELECT qtd_recebida FROM itens_pedido_compra WHERE id = ?', [item.id]);
    expect([ped.status, parseFloat(it.qtd_recebida)]).toEqual(['ENVIADO', 0]);
  });
});

describe('9 — devolução de venda', () => {
  test('parcial: estoque volta pelo custo da venda; abate parcelas em aberto e o excedente vira reembolso', async () => {
    const p = await novoProduto('Produto Devolucao RN2 Jest', 10);
    const v = await vender('VENDAS', { id_condicao_pagamento: idCond2x }, [{ id_produto: p, quantidade: 4 }]);
    const id = v.body.id_venda;
    expect(await parcelas('contas_receber', 'id_venda', id)).toEqual([
      { n: 1, valor: 100, baixado: 0, status: 'ABERTA' }, { n: 2, valor: 100, baixado: 0, status: 'ABERTA' }]);
    await como('FINANCEIRO', request(app).put(`/api/contas-receber/${id}/1`)).send({ status: 'RECEBIDA' });

    const url = `/api/vendas/${id}/devolucao`;
    expect((await como('VENDAS', request(app).post(url)).send({ itens: [{ num_item: 1, quantidade: 1 }], motivo: 'Produto com defeito' })).status).toBe(403);
    expect((await como('SUPERVISOR', request(app).post(url)).send({ itens: [{ num_item: 1, quantidade: 1 }] })).status).toBe(400);
    expect((await como('SUPERVISOR', request(app).post(url)).send({ itens: [{ num_item: 1, quantidade: 9 }], motivo: 'Produto com defeito' })).status).toBe(400);

    const d1 = await como('SUPERVISOR', request(app).post(url)).send({ itens: [{ num_item: 1, quantidade: 1 }], motivo: 'Produto com defeito' });
    expect(d1.status).toBe(201);
    expect(d1.body).toMatchObject({ valor_total: 50, valor_abatido: 50, valor_reembolso: 0 });
    expect((await parcelas('contas_receber', 'id_venda', id))[1]).toMatchObject({ valor: 50, status: 'ABERTA' });

    const d2 = await como('SUPERVISOR', request(app).post(url)).send({ itens: [{ num_item: 1, quantidade: 2 }], motivo: 'Cliente devolveu mais dois' });
    expect(d2.body).toMatchObject({ valor_total: 100, valor_abatido: 50, valor_reembolso: 50 });
    expect((await parcelas('contas_receber', 'id_venda', id))[1].status).toBe('CANCELADA');

    expect(await estoque(p)).toMatchObject({ saldo: 9 }); // 10 − 4 + 3
    const [[mov]] = await pool.query(
      "SELECT custo_unitario FROM movimentacao_estoque WHERE id_venda = ? AND origem = 'DEVOLUCAO' ORDER BY id_movimento DESC LIMIT 1", [id]);
    expect(parseFloat(mov.custo_unitario)).toBe(20);

    const det = (await como('SUPERVISOR', request(app).get(`/api/vendas/${id}`))).body;
    expect(det.itens[0].quantidade_devolvida).toBe(3);
    expect(det.devolucoes).toHaveLength(2);
    expect((await como('SUPERVISOR', request(app).post(`/api/vendas/${id}/cancelar`)).send({ motivo: 'Tentar cancelar o resto' })).status).toBe(409);

    const mes = new Date().getMonth() + 1, ano = new Date().getFullYear();
    const dre = (await como('FINANCEIRO', request(app).get(`/api/dre?mes=${mes}&ano=${ano}`))).body;
    expect(dre.devolucoes).toBeGreaterThanOrEqual(150);
  });

  test('o faturamento do painel é líquido de devoluções', async () => {
    const resumo = async () => (await como('VENDAS', request(app).get('/api/dashboard/resumo'))).body;
    const antes = await resumo();
    expect(antes.faturamento_total).toBeCloseTo(antes.faturamento_bruto - antes.devolucoes_total, 2);

    const p = await novoProduto('Produto Painel RN2 Jest', 10);
    const v = await vender('VENDAS', { id_forma_pagamento: idForma }, [{ id_produto: p, quantidade: 2 }]);
    await como('SUPERVISOR', request(app).post(`/api/vendas/${v.body.id_venda}/devolucao`))
      .send({ itens: [{ num_item: 1, quantidade: 1 }], motivo: 'Teste do painel' });

    const depois = await resumo();
    expect(depois.faturamento_bruto - antes.faturamento_bruto).toBeCloseTo(100, 2);
    expect(depois.devolucoes_total - antes.devolucoes_total).toBeCloseTo(50, 2);
    expect(depois.faturamento_total - antes.faturamento_total).toBeCloseTo(50, 2);
  });

  test('venda ENTREGUE não é cancelada — só devolvida', async () => {
    const p = await novoProduto('Produto Entregue RN2 Jest', 10);
    const v = await vender('VENDAS', { id_forma_pagamento: idForma }, [{ id_produto: p, quantidade: 1 }]);
    await como('SUPERVISOR', request(app).put(`/api/vendas/${v.body.id_venda}`)).send({ status: 'ENTREGUE' });
    const c = await como('SUPERVISOR', request(app).post(`/api/vendas/${v.body.id_venda}/cancelar`)).send({ motivo: 'Cliente não quis mais' });
    expect(c.status).toBe(409);
    expect(c.body.error).toMatch(/devolução/);
    const d = await como('SUPERVISOR', request(app).post(`/api/vendas/${v.body.id_venda}/devolucao`))
      .send({ itens: [{ num_item: 1, quantidade: 1 }], motivo: 'Cliente não quis mais' });
    expect(d.body).toMatchObject({ valor_total: 50, valor_abatido: 0, valor_reembolso: 50 }); // à vista: já pago
  });
});

describe('17 — rateio do desconto geral', () => {
  test('a soma dos itens bate com o total da venda menos o frete', async () => {
    const p1 = await novoProduto('Produto Rateio 1 RN2 Jest', 10);
    const p2 = await novoProduto('Produto Rateio 2 RN2 Jest', 10, { preco_venda: 30 });
    const v = await vender('SUPERVISOR', { id_forma_pagamento: idForma, valor_desconto: 10, valor_frete: 7 },
      [{ id_produto: p1, quantidade: 1 }, { id_produto: p2, quantidade: 1 }]);
    expect(v.status).toBe(201);
    expect(v.body.valor_total).toBe(77); // 80 − 10 + 7
    const [itens] = await pool.query('SELECT valor_desconto, valor_total FROM itens_venda WHERE id_venda = ? ORDER BY num_item', [v.body.id_venda]);
    expect(itens.map((i) => parseFloat(i.valor_desconto))).toEqual([6.25, 3.75]); // 50/80 e 30/80 de 10
    expect(itens.reduce((s, i) => s + parseFloat(i.valor_total), 0)).toBeCloseTo(70, 2);
  });
});

describe('10 — custo acessório', () => {
  test('frete, seguro e outras despesas da nota entram no custo médio', async () => {
    const p = await novoProduto('Produto Frete RN2 Jest', 0, { custo_medio: 0 });
    const id = await compraConfirmada(p, 10, 10, { extraNota: { vlrFreteNfe: 8, vlrSeguroNfe: 1, vlrOutrasDespNfe: 1 } });
    expect(await estoque(p)).toEqual({ saldo: 10, custo: 11 }); // (100 + 10) / 10
    const [[{ total }]] = await pool.query('SELECT SUM(valor) AS total FROM contas_pagar WHERE id_compra = ?', [id]);
    expect(parseFloat(total)).toBe(110);
  });
});
