// Controles antifraude e de governança: cada teste reproduz o "como seria a fraude" da análise
// e verifica que agora ela é barrada (ou deixa rastro na auditoria).
const request = require('supertest');
const mysql = require('mysql2/promise');
const { app, dbReady } = require('../server');

let pool, tokenAdmin;
const tokens = {};   // perfil → token de um usuário nominal com aquele perfil
const ids = {};      // id_usuario de cada um (para limpeza)
let idCliente, idFuncionario, idProduto, idForma, idCondicao, idFornecedor;

const comoAdmin = (r) => r.set('Authorization', `Bearer ${tokenAdmin}`);
const como = (perfil, r) => r.set('Authorization', `Bearer ${tokens[perfil]}`);
const hoje = () => new Date().toLocaleDateString('sv-SE');
const amanha = () => new Date(Date.now() + 86400000).toLocaleDateString('sv-SE');

async function ultimaAuditoria(entidade, idRegistro) {
  const [[a]] = await pool.query(
    'SELECT * FROM auditoria WHERE entidade = ? AND id_registro = ? ORDER BY id DESC LIMIT 1', [entidade, idRegistro]
  );
  return a;
}

async function vender(perfil, venda, itens) {
  return como(perfil, request(app).post('/api/vendas')).send({
    venda: { id_cliente: idCliente, id_funcionario: idFuncionario, ...venda },
    itens: itens || [{ id_produto: idProduto, quantidade: 1 }],
  });
}

beforeAll(async () => {
  await dbReady;
  tokenAdmin = (await request(app).post('/auth/login').send({ login: 'admin_teste', senha: 'admin_teste_123' })).body.token;
  pool = await mysql.createConnection({
    host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME, port: Number(process.env.DB_PORT || 3306),
  });

  for (const perfil of ['VENDAS', 'FINANCEIRO', 'SUPERVISOR', 'ESTOQUE', 'COMPRAS']) {
    const login = `gov_${perfil.toLowerCase()}_jest`;
    const u = await comoAdmin(request(app).post('/api/usuarios')).send({ login, senha: 'Teste1234', perfil });
    ids[perfil] = u.body.id_usuario;
    tokens[perfil] = (await request(app).post('/auth/login').send({ login, senha: 'Teste1234' })).body.token;
  }

  await pool.query("INSERT IGNORE INTO unidades_medida (sigla, descricao) VALUES ('UN','Unidade')");
  const [c] = await pool.query("INSERT INTO cargos (cargo) VALUES ('Cargo Gov Jest')");
  const [f] = await pool.query("INSERT INTO funcionarios (funcionario, cpf_cnpj, id_cargo) VALUES ('Func Gov Jest', '90000000101', ?)", [c.insertId]);
  idFuncionario = f.insertId;
  const [cli] = await pool.query("INSERT INTO clientes (cliente, cpf_cnpj, limite_credito) VALUES ('Cliente Gov Jest', '90000000102', 0)");
  idCliente = cli.insertId;
  const [forn] = await pool.query("INSERT INTO fornecedores (fornecedor, cpf_cnpj) VALUES ('Fornecedor Gov Jest', '90000000000103')");
  idFornecedor = forn.insertId;

  const [fp] = await pool.query("INSERT INTO formas_pagamento (forma_pagamento) VALUES ('Dinheiro Gov Jest')");
  idForma = fp.insertId;
  const [cp] = await pool.query("INSERT INTO condicoes_pagamento (condicao_pagamento, quantidade_parcelas) VALUES ('1x Gov Jest', 1)");
  idCondicao = cp.insertId;
  await pool.query(
    `INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual)
     VALUES (?,?,1,30,100)`, [idCondicao, idForma]
  );

  const p = await comoAdmin(request(app).post('/api/produtos'))
    .send({ produto: 'Produto Gov Jest', unidade: 'UN', preco_venda: 100, custo_medio: 40, estoque_minimo: 0 });
  idProduto = p.body.id_produto;
  const inv = await comoAdmin(request(app).post('/api/estoque/ajuste'))
    .send({ id_produto: idProduto, tipo_movimento: 'ENTRADA', quantidade: 500, motivo: 'INVENTARIO' });
  expect(inv.status).toBe(200);
});

afterAll(async () => {
  for (const id of Object.values(ids)) {
    await comoAdmin(request(app).delete(`/api/usuarios/${id}`)).send({ senha: 'admin_teste_123' });
  }
  await pool.end();
});

describe('C1/C2 — orçamento', () => {
  test('preço enviado pelo navegador é ignorado: o orçamento usa o preço do banco', async () => {
    const r = await como('VENDAS', request(app).post('/api/orcamentos')).send({
      id_cliente: idCliente, id_funcionario: idFuncionario, valor_total: 1,
      itens: [{ id_produto: idProduto, quantidade: 2, preco_unitario: 1 }],
    });
    expect(r.status).toBe(201);
    expect(r.body.valor_total).toBe(200);
    const [[it]] = await pool.query('SELECT preco_unitario FROM itens_orcamento WHERE id_orcamento = ?', [r.body.id_orcamento]);
    expect(parseFloat(it.preco_unitario)).toBe(100);
  });

  test('desconto no orçamento respeita a alçada do vendedor', async () => {
    const r = await como('VENDAS', request(app).post('/api/orcamentos')).send({
      id_cliente: idCliente, id_funcionario: idFuncionario,
      itens: [{ id_produto: idProduto, quantidade: 1, valor_desconto: 50 }],
    });
    expect(r.status).toBe(403);
  });

  test('conversão gera contas a receber (a prazo) e não converte duas vezes', async () => {
    const orc = await como('VENDAS', request(app).post('/api/orcamentos')).send({
      id_cliente: idCliente, id_funcionario: idFuncionario, itens: [{ id_produto: idProduto, quantidade: 1 }],
    });
    const semPagamento = await como('VENDAS', request(app).post(`/api/orcamentos/${orc.body.id_orcamento}/converter`)).send({});
    expect(semPagamento.status).toBe(400);

    const conv = await como('VENDAS', request(app).post(`/api/orcamentos/${orc.body.id_orcamento}/converter`))
      .send({ id_condicao_pagamento: idCondicao });
    expect(conv.status).toBe(200);
    const [parcelas] = await pool.query('SELECT valor FROM contas_receber WHERE id_venda = ?', [conv.body.id_venda]);
    expect(parcelas.map((p) => parseFloat(p.valor))).toEqual([100]);
    expect((await como('VENDAS', request(app).post(`/api/orcamentos/${orc.body.id_orcamento}/converter`))
      .send({ id_condicao_pagamento: idCondicao })).status).toBe(400);
  });

  test('orçamento antigo com preço forjado (gravado direto no banco) não passa pela alçada do vendedor', async () => {
    const [o] = await pool.query("INSERT INTO orcamentos (numero, id_cliente, id_funcionario, valor_bruto, valor_total) VALUES (-900001, ?, ?, 1, 1)", [idCliente, idFuncionario]);
    await pool.query('INSERT INTO itens_orcamento (id_orcamento, num_item, id_produto, quantidade, preco_unitario) VALUES (?, 1, ?, 1, 1)', [o.insertId, idProduto]);
    const r = await como('VENDAS', request(app).post(`/api/orcamentos/${o.insertId}/converter`)).send({ id_forma_pagamento: idForma });
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/alçada/);
  });

  test('orçamento vencido não é convertido', async () => {
    const [o] = await pool.query("INSERT INTO orcamentos (numero, id_cliente, id_funcionario, validade) VALUES (-900002, ?, ?, '2020-01-01')", [idCliente, idFuncionario]);
    await pool.query('INSERT INTO itens_orcamento (id_orcamento, num_item, id_produto, quantidade, preco_unitario) VALUES (?, 1, ?, 1, 100)', [o.insertId, idProduto]);
    const r = await como('VENDAS', request(app).post(`/api/orcamentos/${o.insertId}/converter`)).send({ id_forma_pagamento: idForma });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/vencido/);
  });
});

describe('C3 — venda registrada não é editável', () => {
  test('valor/cliente/data não mudam; status só avança; cancelar exige motivo e vai para a auditoria', async () => {
    const v = await vender('VENDAS', { id_forma_pagamento: idForma });
    expect(v.status).toBe(201);
    const id = v.body.id_venda;
    const [[item]] = await pool.query('SELECT custo_unitario FROM itens_venda WHERE id_venda = ?', [id]);
    expect(parseFloat(item.custo_unitario)).toBe(40); // custo do momento da venda (CMV estável)

    expect((await como('SUPERVISOR', request(app).put(`/api/vendas/${id}`)).send({ valor_total: 1 })).status).toBe(400);
    // FATURADA (não ENTREGUE): venda entregue não se cancela — vira devolução (ver regras_negocio_fase2).
    expect((await como('SUPERVISOR', request(app).put(`/api/vendas/${id}`)).send({ status: 'FATURADA' })).status).toBe(200);
    expect((await como('SUPERVISOR', request(app).put(`/api/vendas/${id}`)).send({ status: 'CONFIRMADA' })).status).toBe(400);

    expect((await como('SUPERVISOR', request(app).post(`/api/vendas/${id}/cancelar`)).send({})).status).toBe(400);
    expect((await como('SUPERVISOR', request(app).post(`/api/vendas/${id}/cancelar`)).send({ motivo: 'Cliente desistiu da compra' })).status).toBe(200);
    const aud = await ultimaAuditoria('vendas', id);
    expect(aud).toMatchObject({ campo: 'status', valor_novo: 'CANCELADA', motivo: 'Cliente desistiu da compra', id_usuario: ids.SUPERVISOR });
  });

  test('venda sem forma nem condição de pagamento é recusada', async () => {
    expect((await vender('VENDAS', {})).status).toBe(400);
  });

  test('admin do .env não registra venda (operação sem dono)', async () => {
    const r = await comoAdmin(request(app).post('/api/vendas')).send({
      venda: { id_cliente: idCliente, id_funcionario: idFuncionario, id_forma_pagamento: idForma },
      itens: [{ id_produto: idProduto, quantidade: 1 }],
    });
    expect(r.status).toBe(403);
  });
});

describe('A6 — limite de crédito', () => {
  test('venda a prazo acima do limite é barrada; só financeiro/gestor muda o limite', async () => {
    expect((await como('VENDAS', request(app).put(`/api/clientes/${idCliente}`)).send({ limite_credito: 99999 })).status).toBe(403);
    expect((await como('FINANCEIRO', request(app).put(`/api/clientes/${idCliente}`)).send({ limite_credito: 150 })).status).toBe(200);
    const [[em]] = await pool.query(
      "SELECT COALESCE(SUM(cr.valor),0) AS t FROM contas_receber cr JOIN vendas v ON v.id_venda = cr.id_venda WHERE v.id_cliente = ? AND cr.status = 'ABERTA'", [idCliente]
    );
    // já deve 100 (conversão acima): +100 passa de 150
    expect(parseFloat(em.t)).toBe(100);
    const r = await vender('VENDAS', { id_condicao_pagamento: idCondicao });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Limite de crédito/);
    expect((await como('FINANCEIRO', request(app).put(`/api/clientes/${idCliente}`)).send({ limite_credito: 0 })).status).toBe(200);
  });
});

describe('C4 — baixa de títulos', () => {
  test('baixa sem data futura; estorno e cancelamento só por gestor com motivo; sem exclusão', async () => {
    const v = await vender('VENDAS', { id_condicao_pagamento: idCondicao });
    expect(v.status).toBe(201);
    const url = `/api/contas-receber/${v.body.id_venda}/1`;

    expect((await como('FINANCEIRO', request(app).put(url)).send({ status: 'RECEBIDA', data_recebimento: amanha() })).status).toBe(400);
    expect((await como('FINANCEIRO', request(app).put(url)).send({ status: 'RECEBIDA' })).status).toBe(200);
    const [[cr]] = await pool.query('SELECT status, data_recebimento FROM contas_receber WHERE id_venda = ?', [v.body.id_venda]);
    expect(cr.status).toBe('RECEBIDA');
    expect(cr.data_recebimento.toLocaleDateString('sv-SE')).toBe(hoje());

    expect((await como('FINANCEIRO', request(app).put(url)).send({ status: 'ABERTA', motivo: 'Lançado errado' })).status).toBe(403);
    expect((await como('SUPERVISOR', request(app).put(url)).send({ status: 'ABERTA' })).status).toBe(400);
    expect((await como('SUPERVISOR', request(app).put(url)).send({ status: 'ABERTA', motivo: 'Cheque devolvido' })).status).toBe(200);
    expect(await ultimaAuditoria('contas_receber', v.body.id_venda)).toMatchObject({ motivo: 'Cheque devolvido', id_usuario: ids.SUPERVISOR });

    expect((await como('SUPERVISOR', request(app).delete(url))).status).toBe(405);
    expect((await como('SUPERVISOR', request(app).put(url)).send({ status: 'CANCELADA', motivo: 'Acordo comercial aprovado' })).status).toBe(200);
    expect((await como('SUPERVISOR', request(app).put(url)).send({ status: 'RECEBIDA' })).status).toBe(400); // cancelada é final
  });
});

describe('A1 — ajuste de estoque', () => {
  test('motivo obrigatório, entrada só por inventário e por gestor, sem custo manual', async () => {
    const base = { id_produto: idProduto, quantidade: 1 };
    expect((await como('ESTOQUE', request(app).post('/api/estoque/ajuste')).send({ ...base, tipo_movimento: 'SAIDA' })).status).toBe(400);
    expect((await como('ESTOQUE', request(app).post('/api/estoque/ajuste')).send({ ...base, tipo_movimento: 'ENTRADA', motivo: 'PERDA' })).status).toBe(400);
    expect((await como('ESTOQUE', request(app).post('/api/estoque/ajuste')).send({ ...base, tipo_movimento: 'ENTRADA', motivo: 'INVENTARIO' })).status).toBe(403);
    expect((await como('SUPERVISOR', request(app).post('/api/estoque/ajuste')).send({ ...base, tipo_movimento: 'ENTRADA', motivo: 'INVENTARIO', custo_unitario: 1 })).status).toBe(400);
    expect((await como('ESTOQUE', request(app).post('/api/estoque/ajuste')).send({ ...base, tipo_movimento: 'SAIDA', motivo: 'OUTRO' })).status).toBe(400);

    const ok = await como('ESTOQUE', request(app).post('/api/estoque/ajuste')).send({ ...base, tipo_movimento: 'SAIDA', motivo: 'QUEBRA', observacao: 'Caiu da prateleira' });
    expect(ok.status).toBe(200);
    const [[mov]] = await pool.query('SELECT motivo, observacao, custo_unitario FROM movimentacao_estoque WHERE id_produto = ? ORDER BY id_movimento DESC LIMIT 1', [idProduto]);
    expect(mov).toEqual({ motivo: 'QUEBRA', observacao: 'Caiu da prateleira', custo_unitario: null });
  });
});

describe('A1 — saída manual e estoque zerado', () => {
  test('operador não zera nem tira mais de 20% do saldo; gestor zera só com observação detalhada', async () => {
    const p = await comoAdmin(request(app).post('/api/produtos'))
      .send({ produto: 'Produto Zerar Gov Jest', unidade: 'UN', preco_venda: 10, estoque_minimo: 0 });
    const id = p.body.id_produto;
    await comoAdmin(request(app).post('/api/estoque/ajuste')).send({ id_produto: id, tipo_movimento: 'ENTRADA', quantidade: 10, motivo: 'INVENTARIO' });
    const ajuste = (perfil, extra) => como(perfil, request(app).post('/api/estoque/ajuste'))
      .send({ id_produto: id, tipo_movimento: 'SAIDA', motivo: 'PERDA', ...extra });

    const zerar = await ajuste('ESTOQUE', { quantidade: 10, observacao: 'Sumiu tudo do depósito' });
    expect(zerar.status).toBe(403);
    expect(zerar.body.error).toMatch(/supervisor/);
    expect((await ajuste('ESTOQUE', { quantidade: 3 })).status).toBe(403);   // 30% > 20%
    expect((await ajuste('ESTOQUE', { quantidade: 2 })).status).toBe(200);   // 20% — dentro do limite

    expect((await ajuste('SUPERVISOR', { quantidade: 8 })).status).toBe(400); // zera sem observação
    expect((await ajuste('SUPERVISOR', { quantidade: 8, observacao: 'Contagem física: nenhum item encontrado' })).status).toBe(200);
    const [[e]] = await pool.query('SELECT saldo_atual FROM ProdutosEstoque WHERE codProd = ?', [id]);
    expect(parseFloat(e.saldo_atual)).toBe(0);
  });
});

describe('A1 — vendedor com o módulo Estoque concedido (permissão extra)', () => {
  test('tem a mesma alçada do operador: 5 de 24 (20,8%) é recusado; 4 (16,7%) passa', async () => {
    const r = await comoAdmin(request(app).put(`/api/usuarios/${ids.VENDAS}/permissoes`)).send({ permissoes_extra: ['operacoes:estoque'] });
    expect(r.status).toBe(200);
    // a troca de permissão invalida a sessão: novo login
    const tokenVend = (await request(app).post('/auth/login').send({ login: 'gov_vendas_jest', senha: 'Teste1234' })).body.token;
    const p = await comoAdmin(request(app).post('/api/produtos')).send({ produto: 'Coca Gov Jest', unidade: 'UN', preco_venda: 5, estoque_minimo: 0 });
    await comoAdmin(request(app).post('/api/estoque/ajuste')).send({ id_produto: p.body.id_produto, tipo_movimento: 'ENTRADA', quantidade: 24, motivo: 'INVENTARIO' });
    const saida = (qtd) => request(app).post('/api/estoque/ajuste').set('Authorization', `Bearer ${tokenVend}`)
      .send({ id_produto: p.body.id_produto, tipo_movimento: 'SAIDA', quantidade: qtd, motivo: 'PERDA' });

    const acima = await saida(5);
    expect(acima.status).toBe(403);
    expect(acima.body.error).toMatch(/20\.8% do saldo/);
    expect((await saida(4)).status).toBe(200);
    await comoAdmin(request(app).put(`/api/usuarios/${ids.VENDAS}/permissoes`)).send({ permissoes_extra: [] });
    tokens.VENDAS = (await request(app).post('/auth/login').send({ login: 'gov_vendas_jest', senha: 'Teste1234' })).body.token;
  });
});

describe('A5 — custo médio', () => {
  test('não pode ser editado à mão no cadastro do produto', async () => {
    const r = await como('ESTOQUE', request(app).put(`/api/produtos/${idProduto}`)).send({ custo_medio: 1 });
    expect(r.status).toBe(400);
  });
});

describe('A4 — NF-e', () => {
  test('nota manual não nasce autorizada; nota da venda não é editada nem apagada', async () => {
    const r = await como('SUPERVISOR', request(app).post('/api/nfe')).send({ numero: 77001, serie: 1, modelo: 55, id_cliente: idCliente, status: 'AUTORIZADA' });
    expect(r.status).toBe(400);
    const v = await vender('VENDAS', { id_forma_pagamento: idForma });
    expect((await como('SUPERVISOR', request(app).put(`/api/nfe/${v.body.id_nfe}`)).send({ valor_total: 1 })).status).toBe(409);
    expect((await como('SUPERVISOR', request(app).delete(`/api/nfe/${v.body.id_nfe}`))).status).toBe(409);
  });
});

describe('A7 — pedido de compra', () => {
  test('quem compra não aprova; RECEBIDO não é marcado à mão', async () => {
    const pc = await como('COMPRAS', request(app).post('/api/pedidos-compra')).send({
      id_fornecedor: idFornecedor, itens: [{ id_produto: idProduto, quantidade: 1, preco_unitario: 10 }],
    });
    expect(pc.status).toBe(201);
    const url = `/api/pedidos-compra/${pc.body.id_pedido}/status`;
    expect((await como('COMPRAS', request(app).put(url)).send({ status: 'RECEBIDO' })).status).toBe(400);
    expect((await como('COMPRAS', request(app).put(url)).send({ status: 'ENVIADO' })).status).toBe(403);
    expect((await como('SUPERVISOR', request(app).put(url)).send({ status: 'ENVIADO' })).status).toBe(200);
    expect(await ultimaAuditoria('pedidos_compra', pc.body.id_pedido)).toMatchObject({ valor_novo: 'ENVIADO (aprovado)', id_usuario: ids.SUPERVISOR });
  });
});

describe('C5 — tokens de API', () => {
  test('token herda o perfil do dono e escopo ESCRITA não acessa rotas administrativas', async () => {
    const t = await comoAdmin(request(app).post('/api/tokens')).send({ nome: 'Integração Gov Jest', escopo: 'ESCRITA', id_usuario: ids.VENDAS });
    expect(t.status).toBe(201);
    const usar = (r) => r.set('Authorization', `Bearer ${t.body.token}`);
    expect((await usar(request(app).get('/api/produtos'))).status).toBe(200);
    expect((await usar(request(app).get('/api/usuarios'))).status).toBe(403);       // exige TOTAL
    expect((await usar(request(app).get('/api/contas-receber'))).status).toBe(403); // perfil VENDAS
    expect((await usar(request(app).put('/auth/senha')).send({})).status).toBe(403);
  });
});

describe('C6 — trilha de auditoria e logs', () => {
  test('auditoria não pode ser alterada nem apagada (nem direto no banco)', async () => {
    await expect(pool.query("UPDATE auditoria SET motivo = 'adulterado'")).rejects.toThrow(/nao pode ser alterada/);
    await expect(pool.query('DELETE FROM auditoria')).rejects.toThrow(/nao pode ser apagada/);
  });

  test('logs não são apagados pela API', async () => {
    expect((await comoAdmin(request(app).delete('/api/logs'))).status).toBe(405);
  });
});
