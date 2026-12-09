'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas } = require('../validations/schemas');
const { asyncHandler, HttpError } = require('../utils/http');
const { emTransacao } = require('../utils/transacao');
const { auditar } = require('../services/auditoria');
const { exigirGestor, exigirMotivo } = require('../config/governanca');
const { proximoNumero } = require('../services/parcelas');
const { registrarCompra, confirmarCompra, agruparPorProduto } = require('../services/compras');

const router = express.Router();

// Leitura restrita a quem trabalha com o módulo (antes qualquer usuário logado lia tudo:
// custos, dados pessoais de clientes, financeiro). Permissões extras também liberam.
const LER_PEDIDOS = requirePerfil(['SUPERVISOR','COMPRAS','ESTOQUE','FINANCEIRO'], ['operacoes:pedidosCompra']);

router.get('/api/pedidos-compra', LER_PEDIDOS, asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const offset = (page - 1) * limit;
  const conds = []; const params = [];
  if (search) {
    conds.push('(f.fornecedor LIKE ? OR pc.numero LIKE ? OR pc.status LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const [[{ total }]] = await db.pool.query(
    `SELECT COUNT(*) AS total FROM pedidos_compra pc JOIN fornecedores f ON f.id_fornecedor = pc.id_fornecedor ${where}`, params);
  const [rows] = await db.pool.query(
    `SELECT pc.*, DATE_FORMAT(pc.data_prevista, '%Y-%m-%d') AS data_prevista, f.fornecedor
     FROM pedidos_compra pc
     JOIN fornecedores f ON f.id_fornecedor = pc.id_fornecedor
     ${where} ORDER BY pc.id_pedido DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/pedidos-compra/:id', LER_PEDIDOS, asyncHandler(async (req, res) => {
  const [[pc]] = await db.pool.query(
    `SELECT pc.*, DATE_FORMAT(pc.data_prevista, '%Y-%m-%d') AS data_prevista, f.fornecedor
     FROM pedidos_compra pc JOIN fornecedores f ON f.id_fornecedor = pc.id_fornecedor WHERE pc.id_pedido = ?`,
    [req.params.id]
  );
  if (!pc) return res.status(404).json({ error: 'Pedido não encontrado' });
  const [itens] = await db.pool.query(
    `SELECT ipc.*, p.produto, p.unidade FROM itens_pedido_compra ipc JOIN vw_produtos p ON p.id_produto = ipc.id_produto WHERE ipc.id_pedido = ? ORDER BY ipc.num_item`,
    [req.params.id]
  );
  res.json({ ...pc, itens });
}));

router.post('/api/pedidos-compra', requirePerfil(['ADMIN','SUPERVISOR','COMPRAS'], 'operacoes:pedidosCompra'), validate(schemas.pedido_compra), asyncHandler(async (req, res) => {
  const { id_fornecedor, id_funcionario, id_condicao_pagamento, data_prevista, observacoes, itens } = req.body;
  if (!id_fornecedor) return res.status(400).json({ error: 'Fornecedor é obrigatório' });
  if (!itens?.length) return res.status(400).json({ error: 'Pedido deve ter ao menos um item' });

  const valor_total = itens.reduce((s, it) => s + (parseFloat(it.quantidade) * parseFloat(it.preco_unitario)), 0);

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const numero = await proximoNumero(conn, 'pedido_compra');
    const [r] = await conn.query(
      'INSERT INTO pedidos_compra (numero,id_fornecedor,id_funcionario,id_condicao_pagamento,data_prevista,valor_total,observacoes) VALUES (?,?,?,?,?,?,?)',
      [numero, id_fornecedor, id_funcionario || null, id_condicao_pagamento || null, data_prevista || null, valor_total, observacoes || null]
    );
    const id_pedido = r.insertId;
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i];
      // valor_total do item é coluna calculada pelo banco.
      await conn.query(
        'INSERT INTO itens_pedido_compra (id_pedido,num_item,id_produto,quantidade,preco_unitario) VALUES (?,?,?,?,?)',
        [id_pedido, i + 1, it.id_produto, it.quantidade, it.preco_unitario]
      );
    }
    await conn.commit();
    res.status(201).json({ id_pedido, numero, mensagem: 'Pedido de compra criado' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

// Fluxo com segregação de funções:
//   RASCUNHO → ENVIADO   = APROVAÇÃO do pedido: só gestor (quem compra não aprova a própria compra)
//   RASCUNHO/ENVIADO → CANCELADO
//   PARCIAL/RECEBIDO     = só pelo recebimento (/receber), nunca à mão — antes dava para marcar
//                          "RECEBIDO" sem a mercadoria ter chegado.
// PARCIAL → CANCELADO = ENCERRAR o saldo que o fornecedor não vai mais entregar (o que já foi
// recebido continua no estoque e no contas a pagar). Antes o pedido ficava PARCIAL para sempre.
const TRANSICOES_PEDIDO = { RASCUNHO: ['ENVIADO', 'CANCELADO'], ENVIADO: ['CANCELADO'], PARCIAL: ['CANCELADO'] };

router.put('/api/pedidos-compra/:id/status', requirePerfil(['ADMIN','SUPERVISOR','COMPRAS'], 'operacoes:pedidosCompra'), asyncHandler(async (req, res) => {
  const { status, motivo } = req.body;
  if (!['ENVIADO','CANCELADO'].includes(status))
    return res.status(400).json({ error: 'Status inválido — PARCIAL/RECEBIDO são definidos pelo recebimento da mercadoria' });
  await emTransacao(async (conn) => {
    const [[pc]] = await conn.query('SELECT status FROM pedidos_compra WHERE id_pedido = ? FOR UPDATE', [req.params.id]);
    if (!pc) throw new HttpError(404, 'Pedido não encontrado');
    if (!(TRANSICOES_PEDIDO[pc.status] || []).includes(status))
      throw new HttpError(400, `Pedido ${pc.status} não pode passar para ${status}`);
    if (status === 'ENVIADO') exigirGestor(req.user, 'aprovar um pedido de compra');
    if (pc.status === 'PARCIAL') exigirGestor(req.user, 'encerrar o saldo de um pedido parcialmente recebido');
    const motivoFinal = status === 'CANCELADO' ? exigirMotivo(motivo, 'cancelar o pedido') : null;
    await conn.query('UPDATE pedidos_compra SET status=? WHERE id_pedido=?', [status, req.params.id]);
    await auditar(conn, {
      entidade: 'pedidos_compra', id_registro: req.params.id, campo: 'status',
      antes: pc.status, depois: status === 'ENVIADO' ? 'ENVIADO (aprovado)' : status, motivo: motivoFinal, req,
    });
  });
  res.json({ mensagem: status === 'ENVIADO' ? 'Pedido aprovado e enviado' : 'Pedido cancelado (saldo não recebido encerrado)' });
}));

router.post('/api/pedidos-compra/:id/receber', requirePerfil(['ADMIN','SUPERVISOR','COMPRAS','ESTOQUE'], 'operacoes:pedidosCompra'), validate(schemas.pedido_compra_receber), asyncHandler(async (req, res) => {
  const { recebimentos, nota } = req.body; // recebimentos: [{ id_item, qtd_recebida }]; nota: dados da NF do fornecedor
  if (!recebimentos?.length) return res.status(400).json({ error: 'Informe os recebimentos' });

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    // Trava a linha do pedido para evitar que duas chamadas concorrentes de /receber
    // passem ambas pela checagem de status antes de qualquer uma commitar.
    const [[pc]] = await conn.query('SELECT * FROM pedidos_compra WHERE id_pedido=? FOR UPDATE', [req.params.id]);
    if (!pc) { await conn.rollback(); return res.status(404).json({ error: 'Pedido não encontrado' }); }
    if (pc.status === 'RECEBIDO') { await conn.rollback(); return res.status(400).json({ error: 'Pedido já foi totalmente recebido' }); }
    if (pc.status === 'CANCELADO') { await conn.rollback(); return res.status(400).json({ error: 'Pedido cancelado não pode ser recebido' }); }
    if (pc.status === 'RASCUNHO') { await conn.rollback(); return res.status(400).json({ error: 'Pedido ainda não aprovado — um supervisor precisa aprová-lo (enviar) antes do recebimento' }); }
    // Toda compra gera contas a pagar: sem condição no pedido, ela precisa vir no recebimento.
    const idCondPagto = pc.id_condicao_pagamento || req.body.id_condicao_pagamento || null;
    if (!idCondPagto) { await conn.rollback(); return res.status(400).json({ error: 'Pedido sem condição de pagamento — informe a condição no recebimento para gerar as contas a pagar' }); }

    const itensRecebidos = [];
    for (const rec of recebimentos) {
      if (!rec.qtd_recebida || parseFloat(rec.qtd_recebida) <= 0) continue;
      // FOR UPDATE trava o item durante o cálculo de qtd_recebida, evitando "lost update"
      // quando dois recebimentos do mesmo pedido chegam quase ao mesmo tempo.
      const [[item]] = await conn.query('SELECT * FROM itens_pedido_compra WHERE id=? AND id_pedido=? FOR UPDATE', [rec.id_item, req.params.id]);
      if (!item) continue;
      const restante = parseFloat(item.quantidade) - parseFloat(item.qtd_recebida);
      // Quantidade acima do que falta é RECUSADA (antes era cortada em silêncio e o excedente
      // físico ficava fora do sistema). Excesso real = novo pedido ou compra, com aprovação.
      if (parseFloat(rec.qtd_recebida) > restante + 1e-9) {
        throw new HttpError(400, `Item ${item.num_item}: recebendo ${parseFloat(rec.qtd_recebida)}, mas só faltam ${restante} — excesso exige novo pedido ou compra`);
      }
      const qtdRecebendo = parseFloat(rec.qtd_recebida);
      const novaQtdRec = parseFloat(item.qtd_recebida) + qtdRecebendo;
      await conn.query('UPDATE itens_pedido_compra SET qtd_recebida=? WHERE id=?', [novaQtdRec, item.id]);
      itensRecebidos.push({ codProd: item.id_produto, quantidadeComprada: qtdRecebendo, valorUnitario: item.preco_unitario });
    }

    // Cada recebimento (total ou parcial) vira uma Compra vinculada à nota fiscal que o
    // fornecedor enviou com a mercadoria, já confirmada: os itens dão entrada no estoque e as
    // parcelas de contas a pagar são proporcionais ao que chegou (ver services/compras.js).
    let compra = null;
    if (itensRecebidos.length) {
      compra = await registrarCompra(conn, {
        nota: { ...nota, codForn: pc.id_fornecedor },
        itens: agruparPorProduto(itensRecebidos),
        idPedido: pc.id_pedido, idCondPagto, idUsuario: req.user.id_usuario,
        observacoes: `Recebimento do Pedido de Compra #${pc.numero}`,
      });
      await confirmarCompra(conn, { idCompra: compra.idCompra, idUsuario: req.user.id_usuario });
    }
    // Verifica se todos os itens foram totalmente recebidos
    const [itensPc] = await conn.query('SELECT * FROM itens_pedido_compra WHERE id_pedido=?', [req.params.id]);
    const todosRecebidos = itensPc.every(it => parseFloat(it.qtd_recebida) >= parseFloat(it.quantidade));
    const algumRecebido  = itensPc.some(it => parseFloat(it.qtd_recebida) > 0);
    const novoStatus = todosRecebidos ? 'RECEBIDO' : (algumRecebido ? 'PARCIAL' : pc.status);
    await conn.query('UPDATE pedidos_compra SET status=? WHERE id_pedido=?', [novoStatus, req.params.id]);

    await conn.commit();
    res.json({ mensagem: 'Recebimento registrado', status: novoStatus, id_compra: compra?.idCompra ?? null, nota: compra?.nota ?? null });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));

router.delete('/api/pedidos-compra/:id', strictLimiter, requirePerfil(['ADMIN','SUPERVISOR']), asyncHandler(async (req, res) => {
  const [[{ recebido }]] = await db.pool.query(
    `SELECT COUNT(*) AS recebido FROM itens_pedido_compra WHERE id_pedido = ? AND qtd_recebida > 0`,
    [req.params.id]
  );
  if (recebido > 0) {
    return res.status(409).json({ error: 'Pedido já teve recebimento (total ou parcial) — cancele o pedido em vez de excluir' });
  }
  await db.pool.query('DELETE FROM pedidos_compra WHERE id_pedido=?', [req.params.id]);
  res.json({ mensagem: 'Pedido removido' });
}));

module.exports = router;
