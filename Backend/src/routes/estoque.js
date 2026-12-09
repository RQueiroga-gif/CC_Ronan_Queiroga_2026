'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { schemas } = require('../validations/schemas');
const { asyncHandler, HttpError } = require('../utils/http');
const { emTransacao } = require('../utils/transacao');
const { auditar } = require('../services/auditoria');
const { exigirGestor, ehGestor, AJUSTE_SAIDA_MAX_PERCENTUAL } = require('../config/governanca');
const { notificarEstoqueCritico } = require('../services/notificacoes');
const { Produto } = require('../models');

const router = express.Router();

// Leitura restrita a quem trabalha com o módulo (antes qualquer usuário logado lia tudo:
// custos, dados pessoais de clientes, financeiro). Permissões extras também liberam.
const LER_ESTOQUE = requirePerfil(['ESTOQUE','SUPERVISOR','COMPRAS'], ['operacoes:estoque']);

router.get('/api/estoque', LER_ESTOQUE, asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(`
    SELECT p.id_produto, p.produto, p.unidade, p.saldo_atual, p.estoque_minimo,
           p.preco_venda, p.custo_medio, p.status,
           m.marca, g.grupo
    FROM vw_produtos p
    LEFT JOIN marcas m ON m.id_marca = p.id_marca
    LEFT JOIN grupos g ON g.id_grupo = p.id_grupo
    WHERE p.status = 'ATIVO'
    ORDER BY p.saldo_atual ASC
  `);
  res.json(rows);
}));

router.get('/api/estoque/movimentos-recentes', LER_ESTOQUE, asyncHandler(async (req, res) => {
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '10', 10)));
  const [rows] = await db.pool.query(
    `SELECT m.id_movimento, m.tipo_movimento, m.quantidade, m.origem, m.data_inclusao, p.produto
     FROM movimentacao_estoque m
     JOIN vw_produtos p ON p.id_produto = m.id_produto
     ORDER BY m.data_inclusao DESC LIMIT ?`,
    [limit]
  );
  res.json(rows);
}));

router.get('/api/estoque/:id/movimentos', LER_ESTOQUE, asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT m.*, u.login AS usuario FROM movimentacao_estoque m
     LEFT JOIN usuarios u ON u.id_usuario = m.id_usuario
     WHERE m.id_produto = ? ORDER BY m.data_inclusao DESC, m.id_movimento DESC LIMIT 100`,
    [req.params.id]
  );
  res.json(rows);
}));

// Ajuste MANUAL de estoque — só para corrigir divergência real (perda, quebra, vencimento,
// uso interno, contagem de inventário). Toda entrada normal de mercadoria vem da nota de
// compra (que também atualiza custo e gera contas a pagar). Regras:
//   • motivo obrigatório (e observação quando o motivo é OUTRO);
//   • ENTRADA manual só com motivo INVENTARIO e só por gestor — antes qualquer perfil de
//     estoque criava saldo sem nota;
//   • o custo NÃO é informado: a entrada por inventário usa o custo médio atual (antes um
//     custo digitado à mão distorcia o custo médio e, com ele, margem e DRE);
//   • SAÍDA do operador: no máximo AJUSTE_SAIDA_MAX_PERCENTUAL do saldo e nunca zerando —
//     acima disso, só gestor; zerar exige observação detalhada até para o gestor.
router.post('/api/estoque/ajuste', requirePerfil(['ESTOQUE','SUPERVISOR'], 'operacoes:estoque'), validate(schemas.estoque_ajuste), asyncHandler(async (req, res) => {
  const { id_produto, quantidade, tipo_movimento, motivo } = req.body;
  const observacao = (req.body.observacao || '').trim() || null;
  if (motivo === 'OUTRO' && !observacao)
    return res.status(400).json({ error: 'Descreva o motivo na observação quando escolher "Outro"' });
  if (tipo_movimento === 'ENTRADA') {
    if (motivo !== 'INVENTARIO')
      return res.status(400).json({ error: 'Entrada de mercadoria é feita pela Compra (nota fiscal). Entrada manual só para acerto de inventário' });
    exigirGestor(req.user, 'lançar entrada de estoque por inventário');
  }

  const resultado = await emTransacao(async (conn) => {
    const prod = await Produto.travarEstoque(conn, id_produto);
    if (!prod) throw new HttpError(404, 'Produto não encontrado');
    const saldoAtual = parseFloat(prod.saldo_atual);
    const delta = tipo_movimento === 'SAIDA' ? -Math.abs(quantidade) : Math.abs(quantidade);
    const novoSaldo = saldoAtual + delta;
    if (novoSaldo < 0) throw new HttpError(400, 'Ajuste resultaria em estoque negativo');

    if (tipo_movimento === 'SAIDA') {
      const zera = novoSaldo <= 0;
      // Alçada do operador: não zera e não tira mais que X% do saldo num ajuste.
      if (!ehGestor(req.user)) {
        if (zera) throw new HttpError(403, 'Zerar o estoque por ajuste exige um supervisor');
        const percentual = (Math.abs(quantidade) / saldoAtual) * 100;
        if (percentual > AJUSTE_SAIDA_MAX_PERCENTUAL + 1e-9)
          throw new HttpError(403, `Saída de ${percentual.toFixed(1)}% do saldo acima do seu limite (${AJUSTE_SAIDA_MAX_PERCENTUAL}%) — solicite a um supervisor`);
        // Alçada ACUMULADA: o limite valia por lançamento, e 10 saídas seguidas de 20% sumiam
        // com ~90% do estoque sem nenhum supervisor. Agora soma as saídas manuais do mesmo
        // usuário neste produto nas últimas 24 h e compara com o saldo antes delas.
        const [[{ ja }]] = await conn.query(
          `SELECT COALESCE(SUM(quantidade), 0) AS ja FROM movimentacao_estoque
           WHERE id_produto = ? AND id_usuario <=> ? AND tipo_movimento = 'SAIDA' AND origem = 'AJUSTE'
             AND data_inclusao >= NOW() - INTERVAL 1 DAY`,
          [id_produto, req.user.id_usuario ?? null]
        );
        const jaSaiu = parseFloat(ja);
        if (jaSaiu > 0) {
          const acumulado = ((jaSaiu + Math.abs(quantidade)) / (saldoAtual + jaSaiu)) * 100;
          if (acumulado > AJUSTE_SAIDA_MAX_PERCENTUAL + 1e-9)
            throw new HttpError(403, `Com os ajustes das últimas 24 h, a saída chega a ${acumulado.toFixed(1)}% do saldo — acima do seu limite (${AJUSTE_SAIDA_MAX_PERCENTUAL}%); solicite a um supervisor`);
        }
      }
      // Mesmo o supervisor precisa detalhar por que o estoque inteiro saiu.
      if (zera && (!observacao || observacao.length < 5))
        throw new HttpError(400, 'Para zerar o estoque, detalhe o motivo na observação (ex.: laudo, contagem, boletim)');
    }

    // O trigger trg_mov_estoque_ai atualiza saldo_atual (custo_unitario NULL = mantém o custo médio).
    const [r] = await conn.query(
      `INSERT INTO movimentacao_estoque (id_produto,tipo_movimento,origem,quantidade,custo_unitario,id_usuario,motivo,observacao)
       VALUES (?,?,?,?,NULL,?,?,?)`,
      [id_produto, tipo_movimento, motivo === 'INVENTARIO' ? 'INVENTARIO' : 'AJUSTE', Math.abs(quantidade),
       req.user.id_usuario || null, motivo, observacao]
    );
    await auditar(conn, {
      entidade: 'estoque', id_registro: id_produto, campo: `ajuste ${tipo_movimento} #${r.insertId}`,
      antes: prod.saldo_atual, depois: novoSaldo, motivo: observacao ? `${motivo}: ${observacao}` : motivo, req,
    });
    await notificarEstoqueCritico(conn, {
      produto: prod.produto, saldo_atual: novoSaldo, estoque_minimo: prod.estoque_minimo,
    });
    return novoSaldo;
  });
  res.json({ mensagem: 'Ajuste realizado', saldo_apos: resultado });
}));

module.exports = router;
