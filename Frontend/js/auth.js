'use strict';
/*
 * auth.js — Leitura do usuário logado e helpers de autenticação.
 * Reutiliza as chaves de localStorage existentes em app.js.
 * Carregue APÓS permissions.js.
 */

const _KANEKO_TOKEN_KEY = 'ronanshopToken';
const _KANEKO_AUTH_KEY  = 'ronanshopAuth';

// Quando o frontend é acessado via http://localhost:PORT/app (servido pelo próprio backend),
// a origem atual já é a API correta. Mas em desenvolvimento é comum abrir os arquivos direto
// com uma ferramenta de preview estático (ex.: "Go Live"/Live Server do VS Code, porta 5500/5501)
// ou pelo disco (file://) — nesses casos a origem atual NÃO é o backend, e é preciso apontar
// explicitamente para a porta configurada em Backend/.env (PORT). Ajuste o valor abaixo se
// você mudar essa porta.
const KANEKO_BACKEND_FALLBACK_PORT = 3091;

const KANEKO_API = (() => {
  const { protocol, hostname, port } = window.location;
  if (protocol === 'file:' || port === '5500' || port === '5501') {
    return `http://${hostname || 'localhost'}:${KANEKO_BACKEND_FALLBACK_PORT}`;
  }
  return window.location.origin;
})();

/* Decodifica o payload do JWT (sem verificar assinatura — só client-side) */
function kanekoDecodeJwt(token) {
  try {
    const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(b64));
  } catch { return null; }
}

function kanekoGetToken() {
  return localStorage.getItem(_KANEKO_TOKEN_KEY) ?? null;
}

function kanekoGetUsuario() {
  try {
    return JSON.parse(localStorage.getItem(_KANEKO_AUTH_KEY) ?? 'null');
  } catch { return null; }
}

function kanekoGetPerfil() {
  const token   = kanekoGetToken();
  const payload = token ? kanekoDecodeJwt(token) : null;
  if (payload?.perfil) return payload.perfil.toUpperCase();
  return kanekoGetUsuario()?.perfil?.toUpperCase() ?? null;
}

/* Módulos extras concedidos individualmente ao usuário, além do perfil (ex.: "operacoes:vendas") */
function kanekoGetPermissoesExtra() {
  const token   = kanekoGetToken();
  const payload = token ? kanekoDecodeJwt(token) : null;
  if (Array.isArray(payload?.permissoesExtra)) return payload.permissoesExtra;
  const u = kanekoGetUsuario();
  return Array.isArray(u?.permissoesExtra) ? u.permissoesExtra : [];
}

function kanekoGetNome() {
  const u = kanekoGetUsuario();
  return u?.nome || u?.login || 'Usuário';
}

function kanekoGetIniciais() {
  const nome   = kanekoGetNome().trim();
  const partes = nome.split(/\s+/).filter(Boolean);
  if (partes.length >= 2) return (partes[0][0] + partes.at(-1)[0]).toUpperCase();
  return nome.slice(0, 2).toUpperCase();
}

function kanekoIsLogado() {
  const token = kanekoGetToken();
  if (!token) return false;
  const p = kanekoDecodeJwt(token);
  if (!p) return false;
  if (p.exp) return Date.now() < p.exp * 1000;
  return true;
}

function kanekoLogout() {
  localStorage.removeItem(_KANEKO_TOKEN_KEY);
  localStorage.removeItem(_KANEKO_AUTH_KEY);
  window.location.href = kanekoResolveRoot('Sistema_RQShop.html');
}

function kanekoAuthHeaders() {
  const token = kanekoGetToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/*
 * Faz fetch autenticado na API.
 * Redireciona para login em 401; lança erro em outras falhas.
 */
async function kanekoFetch(path, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`${KANEKO_API}${path}`, {
      ...opts,
      headers: { ...kanekoAuthHeaders(), ...(opts.headers ?? {}) },
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new Error(e.name === 'AbortError'
      ? 'O servidor demorou a responder. Tente novamente.'
      : 'Não foi possível conectar ao backend.');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) { kanekoLogout(); return null; }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Erro HTTP ${res.status}`);
  }
  return res.json();
}
