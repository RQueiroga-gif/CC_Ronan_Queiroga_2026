'use strict';

const express = require('express');
const db = require('../config/db');
const { requirePerfil } = require('../middleware/auth');
const { validate, validatePartial } = require('../middleware/validate');
const { strictLimiter } = require('../middleware/rateLimiters');
const { schemas, FIELDS } = require('../validations/schemas');
const { asyncHandler, buildUpdate, paginatedQuery, HttpError } = require('../utils/http');
const { registrarExclusao, registrarAuditoria } = require('../services/auditoria');

// NF-e de SAÍDA (emitidas pela empresa nas vendas). As notas de ENTRADA, emitidas pelo
// fornecedor, fazem parte da compra: ver models/notaFiscalEletronica.js e /api/compras.
//
// Documento fiscal emitido não se edita nem se apaga. O sistema NÃO transmite à SEFAZ: o
// status AUTORIZADA só é atribuído às notas geradas pela própria venda. Uma nota lançada à mão
// nasce e fica em DIGITACAO; só nesse estado (e se não pertence a uma venda) pode ser alterada
// ou excluída. Antes dava para criar nota já "AUTORIZADA", mudar o valor de uma nota autorizada
// e apagá-la.
const router = express.Router();

// Leitura restrita a quem trabalha com o módulo (antes qualquer usuário logado lia tudo:
// custos, dados pessoais de clientes, financeiro). Permissões extras também liberam.
const LER_NFE = requirePerfil(['ATENDENTE','SUPERVISOR','VENDAS','FINANCEIRO'], ['operacoes:vendas']);

async function exigirNfeEditavel(id) {
  const [[nfe]] = await db.pool.query('SELECT * FROM nfe WHERE id_nfe = ?', [id]);
  if (!nfe) throw new HttpError(404, 'NF-e não encontrada');
  if (nfe.status !== 'DIGITACAO')
    throw new HttpError(409, `NF-e ${nfe.status} não pode ser alterada nem excluída`);
  if (nfe.id_venda)
    throw new HttpError(409, `NF-e da venda #${nfe.id_venda} é controlada pela venda — para anulá-la, cancele a venda`);
  return nfe;
}

router.get('/api/nfe', LER_NFE, asyncHandler(async (req, res) => {
  const search = req.query.search || '';
  const page   = Math.max(1, parseInt(req.query.page  || '1',  10));
  const limit  = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
  const { rows, total } = await paginatedQuery(
    `nfe n
     LEFT JOIN clientes c ON c.id_cliente = n.id_cliente`,
    'n.*, c.cliente',
    ['c.cliente', 'n.chave_acesso'],
    search, 'n.id_nfe DESC', page, limit
  );
  res.json({ data: rows, total, page, limit });
}));

router.get('/api/nfe/:id', LER_NFE, asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query('SELECT * FROM nfe WHERE id_nfe = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'NF-e não encontrada' });
  res.json(rows[0]);
}));

router.post('/api/nfe', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS','VENDAS'], 'operacoes:vendas'), validate(schemas.nfe), asyncHandler(async (req, res) => {
  const { numero, serie, modelo, id_cliente,
    id_venda, natureza_operacao, chave_acesso, protocolo,
    data_emissao, data_entrada_saida, base_calc_icms, valor_icms, base_calc_icms_st,
    valor_icms_st, valor_ipi, valor_frete, valor_seguro, valor_desconto, outras_despesas,
    valor_produtos, valor_total, id_transportador, id_veiculo, modalidade_frete,
    status, info_complementar } = req.body;

  if (!numero || !serie || !modelo)
    return res.status(400).json({ error: 'Campos obrigatórios: numero, serie, modelo' });
  if (!id_cliente)
    return res.status(400).json({ error: 'NF-e de saída exige id_cliente' });
  if (status && status !== 'DIGITACAO')
    return res.status(400).json({ error: 'NF-e manual é criada em DIGITACAO — a autorização é feita pela SEFAZ, não à mão' });
  if (id_venda)
    return res.status(400).json({ error: 'A NF-e da venda é gerada automaticamente pela própria venda' });

  const [r] = await db.pool.query(
      `INSERT INTO nfe
         (tipo_operacao,numero,serie,modelo,id_cliente,id_venda,
          natureza_operacao,chave_acesso,protocolo,data_emissao,data_entrada_saida,
          base_calc_icms,valor_icms,base_calc_icms_st,valor_icms_st,valor_ipi,valor_frete,
          valor_seguro,valor_desconto,outras_despesas,valor_produtos,valor_total,
          id_transportador,id_veiculo,modalidade_frete,status,info_complementar,id_usuario)
       VALUES ('SAIDA',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [numero, serie, modelo, id_cliente,
       null, natureza_operacao||'VENDA',
       chave_acesso||null, protocolo||null, data_emissao||null, data_entrada_saida||null,
       base_calc_icms||0, valor_icms||0, base_calc_icms_st||0, valor_icms_st||0,
       valor_ipi||0, valor_frete||0, valor_seguro||0, valor_desconto||0, outras_despesas||0,
       valor_produtos||0, valor_total||0, id_transportador||null, id_veiculo||null,
       modalidade_frete ?? 9, 'DIGITACAO', info_complementar||null, req.user.id_usuario||null]
  );
  res.status(201).json({ id_nfe: r.insertId, mensagem: 'NF-e cadastrada' });
}));

router.put('/api/nfe/:id', requirePerfil(['SUPERVISOR','FINANCEIRO']), validatePartial(schemas.nfe), asyncHandler(async (req, res) => {
  const antes = await exigirNfeEditavel(req.params.id);
  if (req.body.status !== undefined && req.body.status !== 'DIGITACAO')
    return res.status(400).json({ error: 'O status da NF-e não é alterado à mão' });
  const upd = buildUpdate({ ...req.body, id_venda: undefined }, FIELDS.nfe.filter((f) => f !== 'id_venda'));
  if (!upd) return res.status(400).json({ error: 'Nenhum campo válido para atualizar' });
  const set = upd.fields.map((f) => `\`${f}\` = ?`).join(', ');
  await db.pool.query(`UPDATE nfe SET ${set} WHERE id_nfe = ?`, [...upd.values, req.params.id]);
  registrarAuditoria('nfe', req.params.id, antes, Object.fromEntries(upd.fields.map((f, i) => [f, upd.values[i]])),
    req.user.id_usuario, { ip: req.ip });
  res.json({ mensagem: 'NF-e atualizada' });
}));

router.delete('/api/nfe/:id', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  const antes = await exigirNfeEditavel(req.params.id);
  await db.pool.query('DELETE FROM nfe WHERE id_nfe = ?', [req.params.id]);
  registrarExclusao('nfe', req.params.id, antes, req.user.id_usuario, { ip: req.ip });
  res.json({ mensagem: 'NF-e removida' });
}));

// ─── ITENS DA NF-e ─────────────────────────────────────────────────────────────
router.get('/api/nfe/:id/itens', LER_NFE, asyncHandler(async (req, res) => {
  const [rows] = await db.pool.query(
    `SELECT i.*, p.produto, p.unidade FROM itens_nfe i
     JOIN vw_produtos p ON p.id_produto = i.id_produto
     WHERE i.id_nfe = ? ORDER BY i.id_produto`,
    [req.params.id]
  );
  res.json(rows);
}));

router.post('/api/nfe/:id/itens', requirePerfil(['SUPERVISOR','FINANCEIRO','COMPRAS','VENDAS'], 'operacoes:vendas'), validate(schemas.nfe_item), asyncHandler(async (req, res) => {
  const { id_produto, cfop, csosn, quantidade, valor_unitario, valor_desconto,
    aliquota_icms, valor_icms, base_calc_icms, aliquota_ipi, valor_ipi } = req.body;
  if (!id_produto || !quantidade) return res.status(400).json({ error: 'id_produto e quantidade são obrigatórios' });
  await exigirNfeEditavel(req.params.id);
  const [[{ proximo_num }]] = await db.pool.query(
    'SELECT COALESCE(MAX(num_item), 0) + 1 AS proximo_num FROM itens_nfe WHERE id_nfe = ?', [req.params.id]
  );
  await db.pool.query(
    `INSERT INTO itens_nfe
       (id_nfe,num_item,id_produto,cfop,csosn,quantidade,valor_unitario,valor_desconto,
        aliquota_icms,valor_icms,base_calc_icms,aliquota_ipi,valor_ipi)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [req.params.id, proximo_num, id_produto, cfop||null, csosn||null, quantidade, valor_unitario||0,
     valor_desconto||0, aliquota_icms||0, valor_icms||0, base_calc_icms||0, aliquota_ipi||0, valor_ipi||0]
  );
  res.status(201).json({ mensagem: 'Item adicionado à NF-e' });
}));

router.delete('/api/nfe/:id/itens/:numItem', strictLimiter, requirePerfil(['SUPERVISOR','FINANCEIRO']), asyncHandler(async (req, res) => {
  await exigirNfeEditavel(req.params.id);
  await db.pool.query('DELETE FROM itens_nfe WHERE id_nfe = ? AND num_item = ?', [req.params.id, req.params.numItem]);
  res.json({ mensagem: 'Item removido' });
}));

module.exports = router;
