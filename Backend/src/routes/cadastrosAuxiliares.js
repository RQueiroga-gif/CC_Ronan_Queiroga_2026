'use strict';

const express = require('express');
const db = require('../config/db');
const { requireAuth, requirePerfil } = require('../middleware/auth');
const { validate, validatePartial } = require('../middleware/validate');
const { validarCpfCnpjMiddleware } = require('../validations/cpfCnpj');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { asyncHandler, buildUpdate } = require('../utils/http');

const router = express.Router();

router.get('/api/ncm',            asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM ncm ORDER BY ncm LIMIT 500');       res.json(r); }));
router.get('/api/cfop',           asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM cfop ORDER BY cfop');               res.json(r); }));
router.get('/api/unidades-medida',asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM unidades_medida ORDER BY sigla');   res.json(r); }));
router.get('/api/transportadores',asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM transportadores ORDER BY transportador'); res.json(r); }));
router.post('/api/transportadores', requirePerfil(['SUPERVISOR','COMPRAS']), validate(schemas.transportador), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const { transportador, tipo, cpf_cnpj, registro_geral, email, telefone, logradouro, numero, complemento, bairro, cep, id_cidade } = req.body;
  if (!transportador) return res.status(400).json({ error: 'Nome do transportador é obrigatório' });
  const [r] = await db.pool.query(
    'INSERT INTO transportadores (transportador,tipo,cpf_cnpj,registro_geral,email,telefone,logradouro,numero,complemento,bairro,cep,id_cidade) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    [transportador, tipo||'FISICA', cpf_cnpj||null, registro_geral||null, email||null, telefone||null, logradouro||null, numero||null, complemento||null, bairro||null, cep||null, id_cidade||null]
  );
  res.status(201).json({ id_transportador: r.insertId, mensagem: 'Transportador criado' });
}));
router.put('/api/transportadores/:id', requirePerfil(['SUPERVISOR','COMPRAS']), validatePartial(schemas.transportador), validarCpfCnpjMiddleware('cpf_cnpj'), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.transportador);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE transportadores SET ${set} WHERE id_transportador = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Transportador atualizado' });
}));
router.delete('/api/transportadores/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM transportadores WHERE id_transportador=?', [req.params.id]);
  res.json({ mensagem: 'Transportador removido' });
}));

router.get('/api/veiculos',       requireAuth, asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM veiculos ORDER BY placa');          res.json(r); }));

router.get('/api/grupos',         requireAuth, asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM grupos ORDER BY grupo');            res.json(r); }));
router.post('/api/grupos', requirePerfil(['SUPERVISOR','ESTOQUE','COMPRAS']), validate(schemas.grupo), asyncHandler(async (req, res) => {
  const { grupo } = req.body;
  if (!grupo) return res.status(400).json({ error: 'Nome do grupo é obrigatório' });
  const [r] = await db.pool.query('INSERT INTO grupos (grupo) VALUES (?)', [grupo]);
  res.status(201).json({ id_grupo: r.insertId, mensagem: 'Grupo criado' });
}));
router.put('/api/grupos/:id', requirePerfil(['SUPERVISOR','ESTOQUE','COMPRAS']), validate(schemas.grupo), asyncHandler(async (req, res) => {
  const { grupo } = req.body;
  await db.pool.query('UPDATE grupos SET grupo=? WHERE id_grupo=?', [grupo, req.params.id]);
  res.json({ mensagem: 'Grupo atualizado' });
}));
router.delete('/api/grupos/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM grupos WHERE id_grupo=?', [req.params.id]);
  res.json({ mensagem: 'Grupo removido' });
}));

router.get('/api/marcas',         requireAuth, asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM marcas ORDER BY marca');            res.json(r); }));
router.post('/api/marcas', requirePerfil(['SUPERVISOR','ESTOQUE','COMPRAS']), validate(schemas.marca), asyncHandler(async (req, res) => {
  const { marca } = req.body;
  if (!marca) return res.status(400).json({ error: 'Nome da marca é obrigatório' });
  const [r] = await db.pool.query('INSERT INTO marcas (marca) VALUES (?)', [marca]);
  res.status(201).json({ id_marca: r.insertId, mensagem: 'Marca criada' });
}));
router.put('/api/marcas/:id', requirePerfil(['SUPERVISOR','ESTOQUE','COMPRAS']), validate(schemas.marca), asyncHandler(async (req, res) => {
  const { marca } = req.body;
  await db.pool.query('UPDATE marcas SET marca=? WHERE id_marca=?', [marca, req.params.id]);
  res.json({ mensagem: 'Marca atualizada' });
}));
router.delete('/api/marcas/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM marcas WHERE id_marca=?', [req.params.id]);
  res.json({ mensagem: 'Marca removida' });
}));
router.get('/api/perfis', requireAuth, asyncHandler(async (req, res) => {
  // perfis_acesso não é tabela — perfil é ENUM na tabela usuarios
  res.json([
    { id_perfil: 1, nome_perfil: 'ADMIN' },
    { id_perfil: 2, nome_perfil: 'SUPERVISOR' },
    { id_perfil: 3, nome_perfil: 'FINANCEIRO' },
    { id_perfil: 4, nome_perfil: 'ESTOQUE' },
    { id_perfil: 5, nome_perfil: 'COMPRAS' },
    { id_perfil: 6, nome_perfil: 'VENDAS' },
    { id_perfil: 7, nome_perfil: 'ATENDENTE' },
  ]);
}));
router.get('/api/formas-pagamento',    requireAuth, asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM formas_pagamento ORDER BY forma_pagamento'); res.json(r); }));
router.post('/api/formas-pagamento', requirePerfil(['SUPERVISOR','FINANCEIRO'], 'financeiro:condicoesPagamento'), validate(schemas.forma_pagamento), asyncHandler(async (req, res) => {
  const { forma_pagamento, ativo } = req.body;
  if (!forma_pagamento) return res.status(400).json({ error: 'Nome da forma de pagamento é obrigatório' });
  const [r] = await db.pool.query('INSERT INTO formas_pagamento (forma_pagamento,ativo) VALUES (?,?)', [forma_pagamento, ativo !== false]);
  res.status(201).json({ id_forma_pagamento: r.insertId, mensagem: 'Forma de pagamento criada' });
}));
router.put('/api/formas-pagamento/:id', requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.forma_pagamento);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE formas_pagamento SET ${set} WHERE id_forma_pagamento = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Forma de pagamento atualizada' });
}));
router.delete('/api/formas-pagamento/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM formas_pagamento WHERE id_forma_pagamento=?', [req.params.id]);
  res.json({ mensagem: 'Forma de pagamento removida' });
}));

// Valida a lista de parcelas de uma condição de pagamento: cada uma precisa de
// forma de pagamento, e a soma dos percentuais tem que fechar em 100% (com folga
// de arredondamento) — senão gerarParcelas() geraria contas que não batem com o total.
function validarParcelasCondicao(parcelas) {
  if (!Array.isArray(parcelas) || !parcelas.length) return 'Informe ao menos uma parcela';
  let diasAnterior = -1;
  for (const [i, p] of parcelas.entries()) {
    if (!p.id_forma_pagamento) return 'Toda parcela precisa de uma forma de pagamento';
    if (p.percentual === undefined || p.percentual === null || isNaN(parseFloat(p.percentual)))
      return 'Toda parcela precisa de um percentual';
    // Percentual 0 ou negativo gerava parcela zerada ou negativa (a soma 100% não pegava isso).
    const pct = parseFloat(p.percentual);
    if (pct <= 0 || pct > 100) return `O percentual da parcela ${i + 1} precisa ser maior que 0 e no máximo 100`;
    const dias = Number(p.dias_vencimento ?? 0);
    if (!Number.isInteger(dias) || dias < 0) return `Os dias de vencimento da parcela ${i + 1} precisam ser um número inteiro ≥ 0`;
    if (dias < diasAnterior) return `A parcela ${i + 1} vence antes da parcela ${i} — ordene as parcelas pelo vencimento`;
    diasAnterior = dias;
  }
  const soma = parcelas.reduce((s, p) => s + parseFloat(p.percentual || 0), 0);
  if (Math.abs(soma - 100) > 0.05) return `A soma dos percentuais das parcelas precisa ser 100% (está em ${soma.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%)`;
  return null;
}

router.get('/api/condicoes-pagamento', requireAuth, asyncHandler(async (req, res) => { const [r] = await db.pool.query('SELECT * FROM condicoes_pagamento ORDER BY condicao_pagamento'); res.json(r); }));
router.get('/api/condicoes-pagamento/:id', requireAuth, asyncHandler(async (req, res) => {
  const [[condicao]] = await db.pool.query('SELECT * FROM condicoes_pagamento WHERE id_condicao_pagamento = ?', [req.params.id]);
  if (!condicao) return res.status(404).json({ error: 'Condição de pagamento não encontrada' });
  const [parcelas] = await db.pool.query(
    `SELECT cpp.*, fp.forma_pagamento FROM condicao_pagamento_parcelas cpp
     JOIN formas_pagamento fp ON fp.id_forma_pagamento = cpp.id_forma_pagamento
     WHERE cpp.id_condicao_pagamento = ? ORDER BY cpp.numero_parcela`,
    [req.params.id]
  );
  res.json({ ...condicao, parcelas });
}));
router.post('/api/condicoes-pagamento', requirePerfil(['SUPERVISOR','FINANCEIRO'], 'financeiro:condicoesPagamento'), validate(schemas.condicao_pagamento), asyncHandler(async (req, res) => {
  const { condicao_pagamento, juros, multa, desconto, ativo, parcelas } = req.body;
  if (!condicao_pagamento) return res.status(400).json({ error: 'Nome da condição de pagamento é obrigatório' });
  const erroParcelas = validarParcelasCondicao(parcelas);
  if (erroParcelas) return res.status(400).json({ error: erroParcelas });

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    const [r] = await conn.query(
      'INSERT INTO condicoes_pagamento (condicao_pagamento,quantidade_parcelas,juros,multa,desconto,ativo) VALUES (?,?,?,?,?,?)',
      [condicao_pagamento, parcelas.length, juros||0, multa||0, desconto||0, ativo !== false]
    );
    const id_condicao_pagamento = r.insertId;
    for (let i = 0; i < parcelas.length; i++) {
      const p = parcelas[i];
      await conn.query(
        'INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual) VALUES (?,?,?,?,?)',
        [id_condicao_pagamento, p.id_forma_pagamento, i + 1, p.dias_vencimento || 0, p.percentual]
      );
    }
    await conn.commit();
    res.status(201).json({ id_condicao_pagamento, mensagem: 'Condição de pagamento criada' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));
router.put('/api/condicoes-pagamento/:id', requirePerfil(['SUPERVISOR','FINANCEIRO'], 'financeiro:condicoesPagamento'), validatePartial(schemas.condicao_pagamento), asyncHandler(async (req, res) => {
  const { parcelas } = req.body;
  if (parcelas !== undefined) {
    const erroParcelas = validarParcelasCondicao(parcelas);
    if (erroParcelas) return res.status(400).json({ error: erroParcelas });
  }
  const upd = buildUpdate(req.body, FIELDS.condicao_pagamento);

  const conn = await db.pool.getConnection();
  try {
    await conn.beginTransaction();
    if (upd) {
      const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
      await conn.query(`UPDATE condicoes_pagamento SET ${set} WHERE id_condicao_pagamento = ?`, [...upd.values, req.params.id]);
    }
    if (parcelas !== undefined) {
      await conn.query('DELETE FROM condicao_pagamento_parcelas WHERE id_condicao_pagamento = ?', [req.params.id]);
      for (let i = 0; i < parcelas.length; i++) {
        const p = parcelas[i];
        await conn.query(
          'INSERT INTO condicao_pagamento_parcelas (id_condicao_pagamento,id_forma_pagamento,numero_parcela,dias_vencimento,percentual) VALUES (?,?,?,?,?)',
          [req.params.id, p.id_forma_pagamento, i + 1, p.dias_vencimento || 0, p.percentual]
        );
      }
      await conn.query('UPDATE condicoes_pagamento SET quantidade_parcelas = ? WHERE id_condicao_pagamento = ?', [parcelas.length, req.params.id]);
    }
    await conn.commit();
    res.json({ mensagem: 'Condição de pagamento atualizada' });
  } catch (err) { await conn.rollback(); throw err; }
  finally { conn.release(); }
}));
router.delete('/api/condicoes-pagamento/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM condicoes_pagamento WHERE id_condicao_pagamento=?', [req.params.id]);
  res.json({ mensagem: 'Condição de pagamento removida' });
}));

// ─── CARGOS ────────────────────────────────────────────────────────────────────
router.get('/api/cargos', requireAuth, asyncHandler(async (req, res) => {
  const [r] = await db.pool.query('SELECT * FROM cargos ORDER BY cargo');
  res.json(r);
}));

router.post('/api/cargos', requirePerfil(['SUPERVISOR']), validate(schemas.cargo), asyncHandler(async (req, res) => {
  const { cargo, descricao } = req.body;
  const [result] = await db.pool.query('INSERT INTO cargos (cargo,descricao) VALUES (?,?)', [cargo, descricao || null]);
  res.status(201).json({ id_cargo: result.insertId, mensagem: 'Cargo criado' });
}));

router.put('/api/cargos/:id', requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  const upd = buildUpdate(req.body, FIELDS.cargo);
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE cargos SET ${set} WHERE id_cargo = ?`, [...upd.values, req.params.id]);
  res.json({ mensagem: 'Cargo atualizado' });
}));

router.delete('/api/cargos/:id', strictLimiter, requirePerfil(['SUPERVISOR']), asyncHandler(async (req, res) => {
  await db.pool.query('DELETE FROM cargos WHERE id_cargo=?', [req.params.id]);
  res.json({ mensagem: 'Cargo removido' });
}));

module.exports = router;
