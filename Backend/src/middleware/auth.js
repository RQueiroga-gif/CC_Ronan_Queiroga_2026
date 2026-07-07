'use strict';

const jwt    = require('jsonwebtoken');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const env = require('../config/env');
const db  = require('../config/db');

function hashApiToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Escrita (POST/PUT/DELETE) exige token com escopo ESCRITA ou TOTAL; LEITURA só pode fazer GET.
const METODOS_ESCRITA = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

async function requireAuth(req, res, next) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return res.status(401).json({ error: 'Autenticação necessária' });
  const valor = h.split(' ')[1];
  try {
    const payload = jwt.verify(valor, env.JWT_SECRET, { algorithms: [env.JWT_ALGORITHM] });
    // Token efêmero emitido entre "senha ok" e "código 2FA confirmado" — nunca serve como
    // sessão de verdade, mesmo que alguém tente usá-lo direto num header Authorization.
    if (payload.pending2FA) return res.status(401).json({ error: 'Autenticação necessária' });
    // Usuários reais (não o admin do .env) carregam a versão do token no payload — se ela não
    // bater com a do banco, o token foi emitido antes de uma troca de perfil/senha/permissão
    // ou de uma desativação, e deve parar de funcionar imediatamente (sem esperar expirar).
    if (payload.id_usuario) {
      const [[u]] = await db.pool.query('SELECT token_version, status FROM usuarios WHERE id_usuario = ?', [payload.id_usuario]);
      if (!u || u.status !== 'ATIVO' || u.token_version !== payload.tv) {
        return res.status(401).json({ error: 'Sessão expirada — faça login novamente' });
      }
    }
    req.user = payload;
    return next();
  } catch { /* não é um JWT válido — tenta como token de API abaixo */ }

  try {
    const [[tok]] = await db.pool.query(
      `SELECT * FROM api_tokens WHERE token = ? AND ativo = 1
         AND (expira_em IS NULL OR expira_em >= CURDATE())`,
      [hashApiToken(valor)]
    );
    if (!tok) return res.status(401).json({ error: 'Token inválido ou expirado' });
    if (tok.escopo === 'LEITURA' && METODOS_ESCRITA.has(req.method)) {
      return res.status(403).json({ error: 'Este token é somente leitura' });
    }
    req.user = { id_usuario: tok.id_usuario, perfil: 'ADMIN', permissoesExtra: [], viaApiToken: true };
    db.pool.query('UPDATE api_tokens SET ultimo_uso = NOW() WHERE id = ?', [tok.id]).catch(() => {});
    return next();
  } catch {
    return res.status(401).json({ error: 'Token inválido ou expirado' });
  }
}

// Módulos que podem ser concedidos individualmente a um usuário, além do perfil dele.
// Formato "secao:subitem" — espelha os grupos do menu no frontend (permissions.js).
const MODULOS_EXTRA_VALIDOS = [
  'cadastros:clientes', 'cadastros:fornecedores', 'cadastros:produtos', 'cadastros:localidades',
  'operacoes:vendas', 'operacoes:estoque', 'operacoes:orcamentos', 'operacoes:pedidosCompra', 'operacoes:caixa',
  'financeiro:contasPagar', 'financeiro:contasReceber', 'financeiro:condicoesPagamento',
  'sistema:colaboradores',
];

function validarPermissoesExtra(lista) {
  if (lista === null || lista === undefined) return [];
  if (!Array.isArray(lista)) throw new Error('permissoes_extra deve ser uma lista');
  const invalidos = lista.filter((m) => !MODULOS_EXTRA_VALIDOS.includes(m));
  if (invalidos.length) throw new Error(`Módulo(s) inválido(s): ${invalidos.join(', ')}`);
  return [...new Set(lista)];
}

// perfis: perfis que já têm acesso por padrão. moduloKey (opcional): "secao:subitem" que,
// se concedido individualmente ao usuário (permissoes_extra), libera a rota mesmo fora do perfil padrão.
function requirePerfil(perfis, moduloKey) {
  return (req, res, next) => {
    if (req.user.perfil === 'ADMIN') return next();
    if (perfis.includes(req.user.perfil)) return next();
    if (moduloKey && (req.user.permissoesExtra || []).includes(moduloKey)) return next();
    return res.status(403).json({ error: 'Acesso negado: perfil sem permissão para esta ação' });
  };
}

// Confirmação de senha para ações destrutivas sensíveis (excluir usuário/produto) —
// exige a senha de quem está logado no corpo da requisição, além do perfil já checado
// por requirePerfil. Tokens de API ficam de fora: o token em si já é a credencial forte,
// e não há "senha" para pedir num fluxo automatizado sem humano na tela.
async function requireSenhaConfirmacao(req, res, next) {
  if (req.user.viaApiToken) return next();
  const { senha } = req.body;
  if (!senha) return res.status(400).json({ error: 'Confirme sua senha para concluir esta ação' });
  try {
    let ok = false;
    if (!req.user.id_usuario) {
      // Super-admin do .env — não tem linha em usuarios, a senha é a do ambiente.
      ok = await bcrypt.compare(senha, db.ADMIN_HASH);
    } else {
      const [[u]] = await db.pool.query('SELECT senha_hash FROM usuarios WHERE id_usuario = ?', [req.user.id_usuario]);
      ok = Boolean(u) && await bcrypt.compare(senha, u.senha_hash);
    }
    if (!ok) return res.status(401).json({ error: 'Senha incorreta' });
    next();
  } catch {
    return res.status(401).json({ error: 'Senha incorreta' });
  }
}

module.exports = {
  hashApiToken, METODOS_ESCRITA, requireAuth,
  MODULOS_EXTRA_VALIDOS, validarPermissoesExtra, requirePerfil, requireSenhaConfirmacao,
};
