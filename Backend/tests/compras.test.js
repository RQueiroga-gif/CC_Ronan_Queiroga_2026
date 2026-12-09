const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

let token, pool, idFornA, idFornB, idForma, idCondicao;
let proximaNota = 1000;

const auth = (r) => r.set('Authorization', `Bearer ${token}`);
const nota = (extra = {}) => ({ numNfe: ++proximaNota, serie: 1, modelo: '55', dataEmissaoNfe: '2026-10-20', ...extra });

async function criarFornecedor(nome, cnpj) {
  const r = await auth(request(app).post('/api/fornecedores')).send({
    fornecedor: nome, cpf_cnpj: cnpj, email: `${cnpj}@jest.com`, telefone: '11987654321',
    logradouro: 'Rua Jest', bairro: 'Bairro Jest', cep: '01310100',
  });
  expect(r.status).toBe(201);
  return r.body.id_fornecedor;
}

async function criarProduto(nome) {
  const r = await auth(request(app).post('/api/produtos'))
    .send({ produto: nome, unidade: 'UN', ncm: null, preco_venda: 20, custo_medio: 0, estoque_minimo: 0 });
  expect(r.status).toBe(201);
  return r.body.id_produto;
}

async function estoque(codProd) {
  const [[e]] = await pool.query('SELECT saldo_atual, custo_medio FROM ProdutosEstoque WHERE codProd = ?', [codProd]);
  return { saldo: parseFloat(e.saldo_atual), custo: parseFloat(e.custo_medio) };
}

async function somaPagar(idCompra) {
  const [rows] = await pool.query('SELECT valor FROM contas_pagar WHERE id_compra = ? ORDER BY numero_parcela', [idCompra]);
  return { parcelas: rows.length, total: Math.round(rows.reduce((s, r) => s + parseFloat(r.valor), 0) * 100) / 100 };
}

beforeAll(async () => {
  await dbReady;
  const login = await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' });
  token = login.body.token;
  pool = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
  });
  await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");

  idFornA = await criarFornecedor('Fornecedor A Compras Jest', '33444555000181');
  idFornB = await criarFornecedor('Fornecedor B Compras Jest', '55666777000181');

  const [rForma] = await pool.query("INSERT INTO formas_pagamento (forma_pagamento) VALUES ('Boleto Compras Jest')");
  idForma = rForma.insertId;
  const [rCond] = await pool.query("INSERT INTO condicoes_pagamento (condicao_pagamento, quantidade_parcelas) VALUES ('2x Compras Jest', 2)");
  idCondicao = rCond.insertId;
  await pool.query(
    `INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual)
     VALUES (?,?,1,30,50), (?,?,2,60,50)`,
    [idCondicao, idForma, idCondicao, idForma]
  );
});

afterAll(async () => {
  await pool.end();
});

describe('Produtos normalizado', () => {
  // Regressão: unidades_medida vinha vazia em toda instalação e o cadastro de produto falhava
  // com "Referência inválida" (FK de Produtos.undProd). "KG" não é inserida por nenhum teste.
  test('banco novo já tem as unidades de medida: produto em KG cadastra sem preparo manual', async () => {
    const [unidades] = await pool.query('SELECT sigla FROM unidades_medida');
    expect(unidades.map((u) => u.sigla)).toEqual(expect.arrayContaining(['UN', 'KG', 'CX', 'LT', 'MT', 'PC']));
    const r = await auth(request(app).post('/api/produtos'))
      .send({ produto: 'Produto em KG Jest', unidade: 'KG', preco_venda: 5, estoque_minimo: 0 });
    expect(r.status).toBe(201);
    const lista = await auth(request(app).get('/api/unidades-medida'));
    expect(lista.body.length).toBe(unidades.length);
  });

  test('cadastro vai para Produtos (4 colunas) e o operacional para ProdutosEstoque; a API não muda', async () => {
    const id = await criarProduto('Produto Normalizado Jest');
    const [[cadastro]] = await pool.query('SELECT * FROM Produtos WHERE codProd = ?', [id]);
    expect(Object.keys(cadastro).sort()).toEqual(['codProd', 'descProd', 'ncmShProd', 'undProd']);
    expect(cadastro).toMatchObject({ descProd: 'Produto Normalizado Jest', undProd: 'UN' });

    const api = await auth(request(app).get(`/api/produtos/${id}`));
    expect(api.body).toMatchObject({ id_produto: id, produto: 'Produto Normalizado Jest', unidade: 'UN', status: 'ATIVO' });
    expect(parseFloat(api.body.preco_venda)).toBe(20);

    const put = await auth(request(app).put(`/api/produtos/${id}`)).send({ produto: 'Produto Renomeado Jest', preco_venda: 25 });
    expect(put.status).toBe(200);
    const depois = await auth(request(app).get(`/api/produtos/${id}`));
    expect(depois.body.produto).toBe('Produto Renomeado Jest');
    expect(parseFloat(depois.body.preco_venda)).toBe(25);
  });
});

describe('Compra manual com nota fiscal', () => {
  test('rascunho não mexe no estoque; confirmar dá entrada pelos ItensCompra e gera contas a pagar pelo total da nota', async () => {
    const p1 = await criarProduto('Produto Compra 1 Jest');
    const p2 = await criarProduto('Produto Compra 2 Jest');
    const dadosNota = nota({ codForn: idFornA, vlrFreteNfe: 15, chaveAcessoNfe: '3'.repeat(44) });

    const compra = await auth(request(app).post('/api/compras')).send({
      nota: dadosNota, idCondPagto: idCondicao,
      itens: [
        { codProd: p1, quantidadeComprada: 10, valorUnitario: 8, vlrDescUnitProdNfe: 1, cfopprodNfe: '1102', csnsnProdNfe: '101',
          baseCalcIcmsProd: 70, AliqIcmsProdNfe: 18, vlrIcmsProdNfe: 12.6 },
        { codProd: p2, quantidadeComprada: 2, valorUnitario: 50, vlrIpiProdNfe: 5, AliqIpiProdNfe: 5 },
      ],
    });
    expect(compra.status).toBe(201);
    // produtos 180 − desconto 10 + frete 15 + IPI 5 = 190 (calculado pelo banco)
    expect(compra.body.valorTotal).toBe(190);
    expect(compra.body.nota).toEqual({ numNfe: dadosNota.numNfe, serie: 1, modelo: '55', codForn: idFornA });
    expect((await estoque(p1)).saldo).toBe(0);

    const [[nf]] = await pool.query('SELECT * FROM NotasFiscalEletronica WHERE numNfe = ? AND codForn = ?', [dadosNota.numNfe, idFornA]);
    expect([nf.vlrProdutosNfe, nf.vlrDescNfe, nf.vlrIcmsNfe, nf.vlrIpiNfe, nf.vlrTotalNfe].map(parseFloat)).toEqual([180, 10, 12.6, 5, 190]);

    const idCompra = compra.body.idCompra;
    const conf = await auth(request(app).post(`/api/compras/${idCompra}/confirmar`));
    expect(conf.status).toBe(200);

    // desconto de R$ 1 por unidade → total do item 10 x 1 = 10 (gravado junto com o unitário)
    const [[it1]] = await pool.query('SELECT vlrDescUnitProdNfe, vlrDescProdNfe FROM ItensCompra WHERE idCompra = ? AND codProd = ?', [idCompra, p1]);
    expect([it1.vlrDescUnitProdNfe, it1.vlrDescProdNfe].map(parseFloat)).toEqual([1, 10]);

    // custo de entrada = preço líquido (8 − 1 = 7) + IPI do item + rateio do frete (15) pelo
    // valor líquido: p1 70/170 → 6,18 → (70 + 6,18) / 10 = 7,618; p2 → 8,82 + IPI 5 →
    // (100 + 5 + 8,82) / 2 = 56,91. Soma = 190 = total da nota (= contas a pagar).
    expect(await estoque(p1)).toEqual({ saldo: 10, custo: 7.618 });
    expect(await estoque(p2)).toEqual({ saldo: 2, custo: 56.91 });
    expect(await somaPagar(idCompra)).toEqual({ parcelas: 2, total: 190 });

    const [movs] = await pool.query('SELECT id_produto, origem, id_compra FROM movimentacao_estoque WHERE id_compra = ? ORDER BY id_produto', [idCompra]);
    expect(movs).toEqual([{ id_produto: p1, origem: 'COMPRA', id_compra: idCompra }, { id_produto: p2, origem: 'COMPRA', id_compra: idCompra }]);

    const [[pf]] = await pool.query('SELECT ultimo_custo FROM produto_fornecedor WHERE id_produto = ? AND id_fornecedor = ?', [p1, idFornA]);
    expect(parseFloat(pf.ultimo_custo)).toBe(7);

    const detalhe = await auth(request(app).get(`/api/compras/${idCompra}`));
    expect(detalhe.body).toMatchObject({ statusCompra: 'CONFIRMADA', fornecedor: 'Fornecedor A Compras Jest' });
    expect(detalhe.body.itens.map((i) => i.codProd)).toEqual([p1, p2]);

    // Já confirmada: não confirma de novo, não cancela, não exclui.
    expect((await auth(request(app).post(`/api/compras/${idCompra}/confirmar`))).status).toBe(400);
    expect((await auth(request(app).put(`/api/compras/${idCompra}/cancelar`))).status).toBe(409);
    expect((await auth(request(app).delete(`/api/compras/${idCompra}`))).status).toBe(409);
  });

  test('a chave da nota é (número, série, modelo, fornecedor): repetir para o mesmo fornecedor é 409, para outro é aceito', async () => {
    const p = await criarProduto('Produto Chave Nota Jest');
    const base = { numNfe: 777, serie: 2, modelo: '55', dataEmissaoNfe: '2026-10-20' };
    const itens = [{ codProd: p, quantidadeComprada: 1, valorUnitario: 10 }];

    expect((await auth(request(app).post('/api/compras')).send({ nota: { ...base, codForn: idFornA }, itens })).status).toBe(201);
    const repetida = await auth(request(app).post('/api/compras')).send({ nota: { ...base, codForn: idFornA }, itens });
    expect(repetida.status).toBe(409);
    expect(repetida.body.error).toMatch(/Nota fiscal/);
    expect((await auth(request(app).post('/api/compras')).send({ nota: { ...base, codForn: idFornB }, itens })).status).toBe(201);
  });

  test('validações: produto repetido, desconto maior que o item, CFOP inexistente e nota sem fornecedor', async () => {
    const p = await criarProduto('Produto Validacao Compra Jest');
    const enviar = (corpo) => auth(request(app).post('/api/compras')).send(corpo);

    const repetido = await enviar({ nota: nota({ codForn: idFornA }), itens: [
      { codProd: p, quantidadeComprada: 1, valorUnitario: 1 }, { codProd: p, quantidadeComprada: 2, valorUnitario: 1 }] });
    expect(repetido.status).toBe(400);

    const desconto = await enviar({ nota: nota({ codForn: idFornA }), itens: [{ codProd: p, quantidadeComprada: 1, valorUnitario: 5, vlrDescUnitProdNfe: 6 }] });
    expect(desconto.status).toBe(400);
    expect(desconto.body.error).toMatch(/desconto por unidade/i);

    // O total do desconto é sempre calculado pelo sistema — não é aceito do cliente.
    const descontoTotal = await enviar({ nota: nota({ codForn: idFornA }), itens: [{ codProd: p, quantidadeComprada: 2, valorUnitario: 5, vlrDescProdNfe: 1 }] });
    expect(descontoTotal.status).toBe(400);

    const cfop = await enviar({ nota: nota({ codForn: idFornA }), itens: [{ codProd: p, quantidadeComprada: 1, valorUnitario: 5, cfopprodNfe: '9999' }] });
    expect(cfop.status).toBe(400);

    const semFornecedor = await enviar({ nota: nota(), itens: [{ codProd: p, quantidadeComprada: 1, valorUnitario: 5 }] });
    expect(semFornecedor.status).toBe(400);
  });

  test('datas da nota: só AAAA-MM-DD válida, emissão não futura, entrada não anterior à emissão; e voltam sem deslocamento de fuso', async () => {
    const p = await criarProduto('Produto Datas Compra Jest');
    const itens = [{ codProd: p, quantidadeComprada: 1, valorUnitario: 5 }];
    const enviar = (extra) => auth(request(app).post('/api/compras')).send({ nota: nota({ codForn: idFornA, ...extra }), itens });

    expect((await enviar({ dataEmissaoNfe: '2026-02-30' })).status).toBe(400);               // dia inexistente
    expect((await enviar({ dataEmissaoNfe: '2026-10-20T23:00:00-03:00' })).status).toBe(400); // com horário/fuso
    expect((await enviar({ dataEmissaoNfe: '2999-01-01' })).status).toBe(400);               // futura
    const entradaAntes = await enviar({ dataEmissaoNfe: '2026-10-20', dataEntradaNfe: '2026-10-19' });
    expect(entradaAntes.status).toBe(400);
    expect(entradaAntes.body.error).toMatch(/entrada não pode ser anterior/);

    const ok = await enviar({ dataEmissaoNfe: '2026-10-20', dataEntradaNfe: '2026-10-21' });
    expect(ok.status).toBe(201);
    const detalhe = await auth(request(app).get(`/api/compras/${ok.body.idCompra}`));
    expect(detalhe.body.dataEmissaoNfe).toBe('2026-10-20');
    expect(detalhe.body.dataEntradaNfe).toBe('2026-10-21');
    const lista = await auth(request(app).get(`/api/compras?search=${ok.body.nota.numNfe}`));
    expect(lista.body.data[0].dataEmissaoNfe).toBe('2026-10-20');
  });

  test('chave de acesso é opcional', async () => {
    const p = await criarProduto('Produto Sem Chave Jest');
    const r = await auth(request(app).post('/api/compras')).send({ nota: nota({ codForn: idFornA }), itens: [{ codProd: p, quantidadeComprada: 1, valorUnitario: 5 }] });
    expect(r.status).toBe(201);
    expect((await auth(request(app).get(`/api/compras/${r.body.idCompra}`))).body.chaveAcessoNfe).toBeNull();
  });

  test('excluir uma compra em rascunho remove também a sua nota (1:1)', async () => {
    const p = await criarProduto('Produto Exclusao Compra Jest');
    const dadosNota = nota({ codForn: idFornA });
    const compra = await auth(request(app).post('/api/compras')).send({ nota: dadosNota, itens: [{ codProd: p, quantidadeComprada: 1, valorUnitario: 3 }] });
    expect((await auth(request(app).delete(`/api/compras/${compra.body.idCompra}`))).status).toBe(200);
    const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM NotasFiscalEletronica WHERE numNfe = ? AND codForn = ?', [dadosNota.numNfe, idFornA]);
    expect(n).toBe(0);
  });
});

describe('Recebimento de pedido de compra', () => {
  test('cada recebimento gera uma compra com a nota do fornecedor e parcelas proporcionais ao que chegou', async () => {
    const p = await criarProduto('Produto Pedido Parcial Jest');
    const pedido = await auth(request(app).post('/api/pedidos-compra')).send({
      id_fornecedor: idFornA, id_condicao_pagamento: idCondicao,
      itens: [{ id_produto: p, quantidade: 10, preco_unitario: 10 }],
    });
    expect(pedido.status).toBe(201);
    const [[item]] = await pool.query('SELECT id, valor_total FROM itens_pedido_compra WHERE id_pedido = ?', [pedido.body.id_pedido]);
    expect(parseFloat(item.valor_total)).toBe(100);

    // Sem aprovação (pedido em RASCUNHO) não recebe.
    const semAprovacao = await auth(request(app).post(`/api/pedidos-compra/${pedido.body.id_pedido}/receber`))
      .send({ recebimentos: [{ id_item: item.id, qtd_recebida: 1 }], nota: nota() });
    expect(semAprovacao.status).toBe(400);
    expect(semAprovacao.body.error).toMatch(/não aprovado/);
    expect((await auth(request(app).put(`/api/pedidos-compra/${pedido.body.id_pedido}/status`)).send({ status: 'ENVIADO' })).status).toBe(200);

    const semNota = await auth(request(app).post(`/api/pedidos-compra/${pedido.body.id_pedido}/receber`))
      .send({ recebimentos: [{ id_item: item.id, qtd_recebida: 4 }] });
    expect(semNota.status).toBe(400);

    const r1 = await auth(request(app).post(`/api/pedidos-compra/${pedido.body.id_pedido}/receber`))
      .send({ recebimentos: [{ id_item: item.id, qtd_recebida: 4 }], nota: nota() });
    expect(r1.status).toBe(200);
    expect(r1.body.status).toBe('PARCIAL');
    expect(r1.body.nota.codForn).toBe(idFornA); // emitente = fornecedor do pedido
    expect(await somaPagar(r1.body.id_compra)).toEqual({ parcelas: 2, total: 40 });

    const r2 = await auth(request(app).post(`/api/pedidos-compra/${pedido.body.id_pedido}/receber`))
      .send({ recebimentos: [{ id_item: item.id, qtd_recebida: 6 }], nota: nota() });
    expect(r2.body.status).toBe('RECEBIDO');
    expect(await somaPagar(r2.body.id_compra)).toEqual({ parcelas: 2, total: 60 });

    const [compras] = await pool.query(
      'SELECT statusCompra, numNfe, valorTotal FROM Compras WHERE idPedido = ? ORDER BY idCompra', [pedido.body.id_pedido]
    );
    expect(compras.map((c) => [c.statusCompra, c.numNfe, parseFloat(c.valorTotal)])).toEqual([
      ['CONFIRMADA', r1.body.nota.numNfe, 40],
      ['CONFIRMADA', r2.body.nota.numNfe, 60],
    ]);
    expect((await estoque(p)).saldo).toBe(10);
  });
});

describe('Produto sem preço e fornecedor PF/PJ', () => {
  test('produto pode ser cadastrado sem preço de venda, mas não pode ser vendido assim', async () => {
    const r = await auth(request(app).post('/api/produtos')).send({ produto: 'Produto Sem Preco Jest', unidade: 'UN', estoque_minimo: 0 });
    expect(r.status).toBe(201);
    const id = r.body.id_produto;
    expect(parseFloat((await auth(request(app).get(`/api/produtos/${id}`))).body.preco_venda)).toBe(0);

    // entra no estoque pela compra...
    const compra = await auth(request(app).post('/api/compras')).send({ nota: nota({ codForn: idFornA }), idCondPagto: idCondicao, itens: [{ codProd: id, quantidadeComprada: 3, valorUnitario: 4 }] });
    expect((await auth(request(app).post(`/api/compras/${compra.body.idCompra}/confirmar`))).status).toBe(200);
    // ...mas a venda é barrada até definir o preço
    const [rCargo] = await pool.query("INSERT INTO cargos (cargo) VALUES ('Cargo Sem Preco Jest')");
    const [rFunc] = await pool.query("INSERT INTO funcionarios (funcionario, cpf_cnpj, id_cargo) VALUES ('Func Sem Preco Jest', '90000000001', ?)", [rCargo.insertId]);
    const [rCli] = await pool.query("INSERT INTO clientes (cliente, cpf_cnpj) VALUES ('Cliente Sem Preco Jest', '90000000002')");
    await auth(request(app).post('/api/usuarios')).send({ login: 'vend_sem_preco_jest', senha: 'Teste1234', perfil: 'VENDAS' });
    const tokenVend = (await request(app).post('/auth/login').send({ login: 'vend_sem_preco_jest', senha: 'Teste1234' })).body.token;
    const venda = await request(app).post('/api/vendas').set('Authorization', `Bearer ${tokenVend}`).send({
      venda: { id_cliente: rCli.insertId, id_funcionario: rFunc.insertId, id_forma_pagamento: idForma, status: 'CONFIRMADA' },
      itens: [{ id_produto: id, quantidade: 1 }],
    });
    expect(venda.status).toBe(400);
    expect(venda.body.error).toMatch(/sem preço de venda/);
  });

  test('tipo do fornecedor é deduzido do documento e precisa combinar com ele', async () => {
    const base = { email: 'pf@jest.com', telefone: '11987654321', logradouro: 'Rua PF', bairro: 'Centro', cep: '01310100' };
    const pf = await auth(request(app).post('/api/fornecedores')).send({ ...base, fornecedor: 'Fornecedor PF Jest', cpf_cnpj: '52998224725' });
    expect(pf.status).toBe(201);
    const criado = await auth(request(app).get(`/api/fornecedores/${pf.body.id_fornecedor}`));
    expect(criado.body.tipo).toBe('FISICA');

    const errado = await auth(request(app).post('/api/fornecedores')).send({ ...base, fornecedor: 'PJ com CPF Jest', tipo: 'JURIDICA', cpf_cnpj: '11144477735' });
    expect(errado.status).toBe(400);
    expect((await auth(request(app).put(`/api/fornecedores/${pf.body.id_fornecedor}`)).send({ tipo: 'JURIDICA' })).status).toBe(400);
  });

  test('listagem do fornecedor traz o nome da condição de pagamento e a UF', async () => {
    expect((await auth(request(app).put(`/api/fornecedores/${idFornA}`)).send({ id_condicao_pagamento: idCondicao })).status).toBe(200);
    const r = await auth(request(app).get(`/api/fornecedores/${idFornA}`));
    expect(r.body).toMatchObject({ id_condicao_pagamento: idCondicao, condicao_pagamento: '2x Compras Jest' });
    expect(r.body).toHaveProperty('uf');
  });
});

describe('Integridade', () => {
  test('nfe aceita só notas de saída', async () => {
    const r = await auth(request(app).post('/api/nfe')).send({ tipo_operacao: 'ENTRADA', numero: 1, serie: 1, modelo: 55, id_cliente: 1 });
    expect(r.status).toBe(400);
  });

  test('forma de pagamento em uso por uma condição não pode ser excluída', async () => {
    expect((await auth(request(app).delete(`/api/formas-pagamento/${idForma}`))).status).toBe(409);
  });

  test('código de barras EAN-13 é aceito e marca duplicada é rejeitada', async () => {
    const r = await auth(request(app).post('/api/produtos'))
      .send({ produto: 'Produto EAN13 Jest', unidade: 'UN', preco_venda: 1, estoque_minimo: 0, codigo_barras: '7891234567895' });
    expect(r.status).toBe(201);
    expect((await auth(request(app).post('/api/marcas')).send({ marca: 'Marca Única Jest' })).status).toBe(201);
    expect((await auth(request(app).post('/api/marcas')).send({ marca: 'Marca Única Jest' })).status).toBe(409);
  });
});
