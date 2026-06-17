const API_BASE_URL = window.location.port === '3000' ? window.location.origin : 'http://localhost:3000';
const authStorageKey  = 'ronanshopAuth';
const tokenStorageKey = 'ronanshopToken';
const themeKey        = 'ronanshopTheme';

let currentUser = null;
const appState = {
  produtos: [], fornecedores: [], clientes: [], vendas: [],
  funcionarios: [], paises: [], estados: [], cidades: [],
  cargos: [], perfis: []
};

// Controle de paginação por entidade
const paginacao = {
  produtos:     { page: 1, limit: 20, total: 0 },
  fornecedores: { page: 1, limit: 20, total: 0 },
  clientes:     { page: 1, limit: 20, total: 0 },
  vendas:       { page: 1, limit: 20, total: 0 },
  funcionarios: { page: 1, limit: 20, total: 0 },
};

// Contexto de edição em aberto
let editCtx = null;

// ─── INIT ──────────────────────────────────────────────────────────────────────

function initApp() {
  if (new URLSearchParams(window.location.search).has('clearStorage')) {
    localStorage.removeItem(authStorageKey);
    localStorage.removeItem(tokenStorageKey);
    localStorage.removeItem(themeKey);
    window.history.replaceState({}, document.title, window.location.pathname);
  }
  loadTheme();
  checkAuth();
}

async function checkAuth() {
  const storedToken = localStorage.getItem(tokenStorageKey);
  const storedUser  = localStorage.getItem(authStorageKey);
  if (!storedToken) { showLoginScreen(); return; }
  try {
    const profile = await fetchJson(`${API_BASE_URL}/auth/profile`);
    const storedData = storedUser ? JSON.parse(storedUser) : {};
    currentUser = { ...storedData, ...profile.user }; // JWT fields override; nome/email preserved from stored
    localStorage.setItem(authStorageKey, JSON.stringify(currentUser));
    showMainApp();
    carregarDados();
    const _sec = new URLSearchParams(window.location.search).get('section');
    if (_sec) setTimeout(() => _navegarParaSecao(_sec), 500);
  } catch {
    logout();
    showLoginScreen();
  }
}

async function realizarLogin(event) {
  event.preventDefault();
  const login = document.getElementById('loginEmail').value.trim();
  const senha = document.getElementById('loginSenha').value.trim();
  if (!login || !senha) { showToast('Preencha usuário e senha', 'warning'); return; }
  try {
    const response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login, senha })
    });
    const body = await response.json();
    if (!response.ok) { showToast(body.error || 'Credenciais inválidas', 'error'); return; }
    currentUser = body.user;
    localStorage.setItem(authStorageKey, JSON.stringify(currentUser));
    localStorage.setItem(tokenStorageKey, body.token);
    showMainApp();
    carregarDados();
    const _sec = new URLSearchParams(window.location.search).get('section');
    if (_sec) setTimeout(() => _navegarParaSecao(_sec), 500);
  } catch { showToast('Erro ao autenticar', 'error'); }
}

function logout() {
  localStorage.removeItem(authStorageKey);
  localStorage.removeItem(tokenStorageKey);
  currentUser = null;
  const s = document.getElementById('loginSenha');
  if (s) s.type = 'password';
  const t = document.getElementById('togglePasswordBtn');
  if (t) t.textContent = 'Mostrar';
  showLoginScreen();
}

function togglePassword() {
  const s = document.getElementById('loginSenha');
  const t = document.getElementById('togglePasswordBtn');
  if (!s || !t) return;
  s.type = s.type === 'password' ? 'text' : 'password';
  t.textContent = s.type === 'password' ? 'Mostrar' : 'Ocultar';
}

function showLoginScreen() {
  document.getElementById('loginScreen').style.display = 'grid';
  document.getElementById('mainApp').style.display = 'none';
  /* Esconde a sidebar durante a tela de login */
  const _sb = document.getElementById('kSidebarEl');
  if (_sb) _sb.style.display = 'none';
  document.body.classList.remove('k-has-sidebar');
}

let _sessionTimer = null;

function _getIniciais(user) {
  if (!user) return '?';
  const str = (user.nome || user.login || '').trim();
  if (!str) return '?';
  const partes = str.split(/\s+/).filter(Boolean);
  if (partes.length >= 2) return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
  return str.slice(0, 2).toUpperCase();
}

function _popularMenuUsuario() {
  if (!currentUser) return;
  const iniciais   = _getIniciais(currentUser);
  const nomeCompleto = currentUser.nome || currentUser.login || 'Usuário';
  const primeiroNome = nomeCompleto.split(' ')[0];
  const email        = currentUser.email_login || currentUser.email || '—';

  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set('userAvatarSm',    iniciais);
  set('userAvatarLg',    iniciais);
  set('userMenuName',    primeiroNome);
  set('userMenuFullname', nomeCompleto);
  set('userMenuEmail',   email);
}

function showMainApp() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('mainApp').style.display = 'block';
  _popularMenuUsuario();
  aplicarRBAC();
  iniciarAvisoSessao();
  iniciarPollingNotificacoes();
  /* Monta ou reexibe a sidebar após confirmar login */
  const _sb = document.getElementById('kSidebarEl');
  if (_sb) { _sb.style.display = ''; document.body.classList.add('k-has-sidebar'); }
  else if (typeof kanekoMontarSidebar === 'function') kanekoMontarSidebar();
}

function toggleUserMenu() {
  const menu = document.getElementById('userMenu');
  if (!menu) return;
  menu.dataset.open = menu.dataset.open === 'true' ? 'false' : 'true';
}

function fecharUserMenu() {
  const menu = document.getElementById('userMenu');
  if (menu) menu.dataset.open = 'false';
}

// ─── MODAL MEU PERFIL ─────────────────────────────────────────────────────────

let _kpData = null;

async function abrirPerfilUsuario() {
  if (!currentUser) return;
  kpSwitchTab('dados', true);
  kpResetarFormSenha();
  kpCancelarEdicao();
  _kpRenderHeader(currentUser);
  _kpRenderInfoGrid({ loading: true });
  document.getElementById('modalPerfilUsuario').style.display = 'flex';
  try {
    const data = await fetchJson(`${API_BASE_URL}/api/me`);
    _kpData = data;
    if (data.nome)              currentUser.nome        = data.nome;
    if (data.email !== undefined) currentUser.email_login = data.email;
    _kpRenderHeader(_kpData);
    _kpRenderInfoGrid(_kpData);
  } catch {
    _kpData = {
      login: currentUser.login,
      nome:  currentUser.nome  || currentUser.login,
      email: currentUser.email_login || currentUser.email || null,
      perfil: currentUser.perfil,
      ultimo_acesso: null,
    };
    _kpRenderHeader(_kpData);
    _kpRenderInfoGrid(_kpData);
  }
}

function fecharPerfilUsuario() {
  document.getElementById('modalPerfilUsuario').style.display = 'none';
  kpCancelarEdicao();
}

function abrirModalTrocaSenha() {
  abrirPerfilUsuario().then(() => kpSwitchTab('senha'));
}

function _kpRenderHeader(data) {
  const ini    = _getIniciais({ nome: data.nome || data.login, login: data.login });
  const perfil = ((data.perfil || currentUser?.perfil) ?? '').toUpperCase();
  document.getElementById('kpAvatar').textContent = ini;
  document.getElementById('kpNome').textContent   = data.nome || data.login || '—';
  document.getElementById('kpLogin').textContent  = '@' + (data.login || currentUser?.login || '');
  const badge = document.getElementById('kpBadge');
  badge.textContent    = perfil;
  badge.dataset.perfil = perfil;
}

function _kpRenderInfoGrid(data) {
  const grid = document.getElementById('kpInfoGrid');
  if (data.loading) {
    const dim = v => `<span style="color:var(--dim)">${v}</span>`;
    grid.innerHTML = [
      ['Login', dim('Carregando…')], ['Perfil', dim('…')],
      ['E-mail', dim('…')], ['Último acesso', dim('…')],
    ].map(([l, v]) =>
      `<div><div class="kp-info-label">${l}</div><div class="kp-info-value">${v}</div></div>`
    ).join('');
    return;
  }
  const acesso = data.ultimo_acesso
    ? new Date(data.ultimo_acesso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
    : '—';
  grid.innerHTML = [
    ['Login',         escapeHtml(data.login  || '—')],
    ['Perfil',        escapeHtml(data.perfil || '—')],
    ['E-mail',        escapeHtml(data.email  || '—')],
    ['Último acesso', escapeHtml(acesso)],
  ].map(([l, v]) =>
    `<div><div class="kp-info-label">${l}</div><div class="kp-info-value">${v}</div></div>`
  ).join('');
}

function kpSwitchTab(tab, silent) {
  const isDados = (tab === 'dados');
  document.getElementById('kpTabDados').classList.toggle('kp-tab-active',   isDados);
  document.getElementById('kpTabSenha').classList.toggle('kp-tab-active',  !isDados);
  document.getElementById('kpPanelDados').classList.toggle('kp-panel-hidden', !isDados);
  document.getElementById('kpPanelSenha').classList.toggle('kp-panel-hidden',  isDados);
  if (!silent && !isDados) _kpVerificarAdmin();
}

function _kpVerificarAdmin() {
  const isAdmin = (currentUser?.perfil ?? '').toUpperCase() === 'ADMIN';
  const note = document.getElementById('kpAdminNote');
  const form = document.getElementById('kpFormSenha');
  if (note) note.style.display = isAdmin ? 'flex' : 'none';
  if (form) form.style.display = isAdmin ? 'none' : 'flex';
}

function kpAbrirEdicao() {
  if (!_kpData) return;
  document.getElementById('kpEditNome').value  = _kpData.nome  || '';
  document.getElementById('kpEditEmail').value = _kpData.email || '';
  document.getElementById('kpEditForm').style.display    = 'flex';
  document.getElementById('kpViewActions').style.display = 'none';
  document.getElementById('kpInfoGrid').style.display    = 'none';
}

function kpCancelarEdicao() {
  const form = document.getElementById('kpEditForm');
  const acts = document.getElementById('kpViewActions');
  const grid = document.getElementById('kpInfoGrid');
  if (form) form.style.display = 'none';
  if (acts) acts.style.display = '';
  if (grid) grid.style.display = '';
}

async function kpSalvarDados(event) {
  event.preventDefault();
  const nome  = document.getElementById('kpEditNome').value.trim();
  const email = document.getElementById('kpEditEmail').value.trim();
  const btn   = document.getElementById('kpBtnSalvarDados');
  btn.disabled = true; btn.textContent = 'Salvando…';
  try {
    await fetchJson(`${API_BASE_URL}/api/me`, {
      method: 'PUT',
      body: JSON.stringify({ nome, email }),
    });
    if (_kpData) { _kpData.nome = nome || _kpData.nome; _kpData.email = email; }
    currentUser.nome        = nome || currentUser.nome;
    currentUser.email_login = email;
    localStorage.setItem(authStorageKey, JSON.stringify(currentUser));
    _kpRenderHeader(_kpData ?? currentUser);
    _kpRenderInfoGrid(_kpData ?? { login: currentUser.login, perfil: currentUser.perfil });
    _popularMenuUsuario();
    kpCancelarEdicao();
    showToast('Dados atualizados com sucesso!', 'success');
  } catch (e) {
    showToast(e.message || 'Erro ao salvar dados', 'error');
  } finally {
    btn.disabled = false; btn.textContent = 'Salvar';
  }
}

function kpValidarSenha() {
  const nova     = document.getElementById('kpNovaSenha').value;
  const confirma = document.getElementById('kpConfirmarSenha').value;
  const bar  = document.getElementById('kpStrengthBar');
  const fill = document.getElementById('kpStrengthFill');
  const slbl = document.getElementById('kpStrengthLabel');
  const mlbl = document.getElementById('kpMatchLabel');
  if (nova.length === 0) {
    bar.style.display = 'none'; slbl.textContent = '';
  } else {
    bar.style.display = 'block';
    let s = 0;
    if (nova.length >= 8)          s++;
    if (/[A-Z]/.test(nova))        s++;
    if (/[0-9]/.test(nova))        s++;
    if (/[^A-Za-z0-9]/.test(nova)) s++;
    const lvl = [
      { w:'25%',  c:'#ef4444', t:'Fraca'   },
      { w:'50%',  c:'#f97316', t:'Regular' },
      { w:'75%',  c:'#eab308', t:'Boa'     },
      { w:'100%', c:'#22c55e', t:'Forte'   },
    ][Math.max(0, s - 1)];
    fill.style.width = lvl.w; fill.style.background = lvl.c;
    slbl.style.color = lvl.c; slbl.textContent = lvl.t;
  }
  if (confirma.length === 0) {
    mlbl.textContent = '';
  } else if (nova === confirma) {
    mlbl.style.color = 'var(--success)'; mlbl.textContent = '✓ Senhas coincidem';
  } else {
    mlbl.style.color = 'var(--danger)';  mlbl.textContent = '✗ Senhas não coincidem';
  }
}

function kpResetarFormSenha() {
  const form = document.getElementById('kpFormSenha');
  if (form) form.reset();
  const bar  = document.getElementById('kpStrengthBar');
  const slbl = document.getElementById('kpStrengthLabel');
  const mlbl = document.getElementById('kpMatchLabel');
  if (bar)  bar.style.display = 'none';
  if (slbl) slbl.textContent  = '';
  if (mlbl) mlbl.textContent  = '';
}

async function kpSalvarSenha(event) {
  event.preventDefault();
  const senhaAtual = document.getElementById('kpSenhaAtual').value;
  const novaSenha  = document.getElementById('kpNovaSenha').value;
  const confirmar  = document.getElementById('kpConfirmarSenha').value;
  if (novaSenha !== confirmar) { showToast('As senhas não coincidem', 'error'); return; }
  if (novaSenha.length < 8)   { showToast('Nova senha deve ter ao menos 8 caracteres', 'error'); return; }
  const btn = document.getElementById('kpBtnSalvarSenha');
  btn.disabled = true; btn.textContent = 'Alterando…';
  try {
    await fetchJson(`${API_BASE_URL}/auth/senha`, {
      method: 'PUT',
      body: JSON.stringify({ senha_atual: senhaAtual, nova_senha: novaSenha }),
    });
    showToast('Senha alterada com sucesso!', 'success');
    kpResetarFormSenha();
  } catch (e) {
    showToast(e.message || 'Erro ao alterar senha', 'error');
  } finally {
    btn.disabled = false; btn.textContent = 'Alterar Senha';
  }
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const ar = document.getElementById('modalAreaRestrita');
    if (ar && ar.style.display !== 'none') { fecharAreaRestrita(); return; }
    const em = document.getElementById('editModalOverlay');
    if (em && em.style.display !== 'none') { fecharModalEdicao(); return; }
    const mo = document.getElementById('modalOverlay');
    if (mo && mo.style.display !== 'none') { fecharModal(); return; }
    const m = document.getElementById('modalPerfilUsuario');
    if (m && m.style.display !== 'none') fecharPerfilUsuario();
  }
});

function aplicarRBAC() {
  if (!currentUser) return;
  const perfil = currentUser.perfil || '';
  const isAdmin      = perfil === 'ADMIN';
  const isSupervisor = isAdmin || perfil === 'SUPERVISOR';
  const isFinanceiro = isSupervisor || perfil === 'FINANCEIRO';
  const isEstoque    = isSupervisor || perfil === 'ESTOQUE' || perfil === 'COMPRAS';
  const isCompras    = isSupervisor || perfil === 'COMPRAS';
  const isVendas     = isSupervisor || perfil === 'VENDAS' || perfil === 'ATENDENTE' || perfil === 'FINANCEIRO';
  const isAtendente  = isVendas;

  const menuMap = {
    'menu-colaboradores':   isSupervisor,
    'menu-item-usuarios':   isSupervisor,
    'menu-contas-pagar':    isFinanceiro,
    'menu-contas-receber':  isFinanceiro,
    'menu-link-fornecedores': isCompras,
    'menu-link-produtos':     isEstoque,
    'menu-link-estoque':      isEstoque,
    'menu-link-vendas':       isVendas,
    'menu-link-clientes':     isVendas,
  };
  Object.entries(menuMap).forEach(([id, visible]) => {
    const el = document.getElementById(id);
    if (el) el.style.display = visible ? '' : 'none';
  });

  document.querySelectorAll('[data-rbac]').forEach((el) => {
    const rule = el.dataset.rbac;
    const show = rule === 'admin'      ? isAdmin
      : rule === 'supervisor' ? isSupervisor
      : rule === 'financeiro' ? isFinanceiro
      : rule === 'estoque'    ? isEstoque
      : rule === 'compras'    ? isCompras
      : rule === 'vendas'     ? isVendas
      : rule === 'atendente'  ? isAtendente
      : true;
    el.style.display = show ? '' : 'none';
  });

  /* Sincroniza com o mapa de permissions.js (topbar.js) */
  if (typeof kanekoFiltrarTopnavPrincipal === 'function') kanekoFiltrarTopnavPrincipal();
}

function iniciarAvisoSessao() {
  clearTimeout(_sessionTimer);
  const token = localStorage.getItem(tokenStorageKey);
  if (!token) return;
  try {
    const payload  = JSON.parse(atob(token.split('.')[1]));
    const expiresMs = payload.exp * 1000;
    const refreshMs = expiresMs - Date.now() - 5 * 60 * 1000; // renova 5 min antes do fim
    if (refreshMs > 0) {
      _sessionTimer = setTimeout(async () => {
        try {
          const res = await fetchJson(`${API_BASE_URL}/auth/refresh`, { method: 'POST' });
          if (res.token) {
            localStorage.setItem(tokenStorageKey, res.token);
            iniciarAvisoSessao();
          }
        } catch {
          showToast('Sessão expirou. Faça login novamente.', 'warning');
          setTimeout(logout, 3000);
        }
      }, refreshMs);
    } else if (expiresMs > Date.now()) {
      showToast('Sessão expirando em breve. Salve seu trabalho.', 'warning');
    }
  } catch { /* token malformado — ignora */ }
}

// ─── UTILITÁRIOS ───────────────────────────────────────────────────────────────

/**
 * Desabilita o botão submit de um formulário durante a operação assíncrona,
 * prevenindo duplo clique. Restaura o estado original no finally.
 */
async function withLoading(event, fn) {
  const btn = event?.target?.querySelector?.('button[type="submit"]') || event?.submitter;
  const originalText = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Aguarde...'; }
  try {
    await fn();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = originalText; }
  }
}

function escapeHtml(v) {
  return String(v ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
}

function formatCurrency(v) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDate(v) {
  if (!v) return '—';
  const d = new Date(v);
  return isNaN(d.getTime()) ? escapeHtml(v) : d.toLocaleDateString('pt-BR');
}

function loadTheme() {
  const saved = localStorage.getItem(themeKey);
  // Dark é o padrão. body.light ativa o tema claro.
  document.body.classList.remove('dark');
  document.body.classList.toggle('light', saved === 'light');
}

function toggleTheme() {
  document.body.classList.toggle('light');
  document.body.classList.remove('dark');
  localStorage.setItem(themeKey, document.body.classList.contains('light') ? 'light' : 'dark');
}

function getAuthHeaders() {
  const token = localStorage.getItem(tokenStorageKey);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchJson(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...getAuthHeaders(), ...(options.headers || {}) };
  let response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch {
    throw new Error('Não foi possível conectar ao backend. Verifique se o servidor está rodando.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) { logout(); throw new Error('Sessão expirada. Faça login novamente.'); }
    if (response.status === 403) throw new Error(body.error || 'Acesso negado: seu perfil não tem permissão para esta ação.');
    throw new Error(body.error || response.statusText || 'Erro de rede');
  }
  return body;
}

// ─── VALIDAÇÕES CPF / CNPJ ─────────────────────────────────────────────────────

function validarCPF(cpf) {
  const n = cpf.replace(/\D/g, '');
  if (n.length !== 11 || /^(\d)\1{10}$/.test(n)) return false;
  let s = 0;
  for (let i = 0; i < 9; i++) s += parseInt(n[i]) * (10 - i);
  let r = (s * 10) % 11; if (r === 10 || r === 11) r = 0;
  if (r !== parseInt(n[9])) return false;
  s = 0;
  for (let i = 0; i < 10; i++) s += parseInt(n[i]) * (11 - i);
  r = (s * 10) % 11; if (r === 10 || r === 11) r = 0;
  return r === parseInt(n[10]);
}

function validarCNPJ(cnpj) {
  const n = cnpj.replace(/\D/g, '');
  if (n.length !== 14 || /^(\d)\1{13}$/.test(n)) return false;
  const calc = (len) => {
    let s = 0, p = len - 7;
    for (let i = 0; i < len; i++) { s += parseInt(n[i]) * p--; if (p < 2) p = 9; }
    const r = s % 11; return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === parseInt(n[12]) && calc(13) === parseInt(n[13]);
}

function validarCpfCnpj(valor) {
  const n = valor.replace(/\D/g, '');
  if (n.length === 11) return validarCPF(n);
  if (n.length === 14) return validarCNPJ(n);
  return false;
}

function validarEmail(email) {
  return !email || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

function validarTelefone(fone) {
  if (!fone) return true;
  const n = fone.replace(/\D/g, '');
  return n.length >= 10 && n.length <= 11;
}

function validarCEP(cep) {
  return !cep || /^\d{5}-?\d{3}$/.test(cep.trim());
}

function assertCampos(checks) {
  for (const [val, msg] of checks) {
    if (!val) { showToast(msg, 'error'); return false; }
  }
  return true;
}

// ─── LOADING STATE ─────────────────────────────────────────────────────────────

function setTableLoading(tbodyId, cols, linhas = 5) {
  const el = document.getElementById(tbodyId);
  if (!el) return;
  const widths = [80, 60, 50, 70, 45];
  el.innerHTML = Array.from({ length: linhas }, () =>
    `<tr class="skeleton-row">${Array.from({ length: cols }, (_, i) =>
      `<td><span class="skeleton skeleton-cell" style="width:${widths[i % widths.length]}%"></span></td>`
    ).join('')}</tr>`
  ).join('');
}

// ─── NAVEGAÇÃO ─────────────────────────────────────────────────────────────────

const _SECAO_TITULOS = {
  estoque: 'Estoque', produtos: 'Produtos', vendas: 'Vendas / NF-e',
  pedidos: 'Pedidos', clientes: 'Clientes', fornecedores: 'Fornecedores',
  colaboradores: 'Colaboradores', usuarios: 'Usuários',
  contasPagar: 'Contas a Pagar', contasReceber: 'Contas a Receber', relatorios: 'Relatórios',
  metas: 'Metas / KPIs', tokens: 'Tokens de API',
  orcamentos: 'Orçamentos', pedidosCompra: 'Pedidos de Compra', dre: 'DRE / Fluxo de Caixa',
};

// Permissões por seção — [grupo, subitem] para kanekoTemTopbar
const _PERM_SECAO = {
  clientes:      ['cadastros',  'clientes'],
  fornecedores:  ['cadastros',  'fornecedores'],
  colaboradores: ['cadastros',  'colaboradores'],
  produtos:      ['cadastros',  'produtos'],
  pedidos:       ['operacoes',  'vendas'],
  vendas:        ['operacoes',  'vendas'],
  estoque:       ['operacoes',  'estoque'],
  contasPagar:   ['financeiro', 'contasPagar'],
  contasReceber: ['financeiro', 'contasReceber'],
  relatorios:    ['sistema',    'relatorios'],
  usuarios:      ['sistema',    'usuarios'],
  metas:         ['sistema',    'relatorios'],
  tokens:        ['sistema',    'usuarios'],
  orcamentos:    ['operacoes',  'vendas'],
  pedidosCompra: ['operacoes',  'estoque'],
  dre:           ['financeiro', 'contasPagar'],
};

// Seções por grupo de topnav
const _GRUPO_SECOES = {
  cadastros:  ['clientes', 'fornecedores', 'colaboradores', 'produtos'],
  operacoes:  ['orcamentos', 'pedidos', 'vendas', 'pedidosCompra', 'estoque'],
  financeiro: ['contasPagar', 'contasReceber', 'dre'],
  sistema:    ['relatorios', 'usuarios', 'metas', 'tokens'],
};

const _GRUPO_TITULOS = {
  cadastros: 'Cadastros', operacoes: 'Operações',
  financeiro: 'Financeiro', sistema: 'Sistema',
};

const _SECAO_GRUPO = {
  clientes: 'cadastros', fornecedores: 'cadastros', colaboradores: 'cadastros', produtos: 'cadastros',
  pedidos: 'operacoes', vendas: 'operacoes', estoque: 'operacoes', orcamentos: 'operacoes', pedidosCompra: 'operacoes',
  contasPagar: 'financeiro', contasReceber: 'financeiro', dre: 'financeiro',
  relatorios: 'sistema', usuarios: 'sistema', metas: 'sistema', tokens: 'sistema',
};

function toggleGrupo(id) {
  const sub  = document.getElementById('grupo-' + id);
  const btn  = sub && sub.previousElementSibling;
  if (!sub) return;
  const aberto = sub.classList.toggle('aberto');
  if (btn) btn.classList.toggle('aberto', aberto);
}

function _setMenuAtivo(secao) {
  document.querySelectorAll('.topnav a, .topnav-item').forEach((a) => a.classList.remove('active'));
  const link = document.getElementById('menu-link-' + secao);
  if (link) link.classList.add('active');
}

function toggleTopnavGrupo(name) {
  // Verifica se o perfil tem acesso a ALGUMA seção do grupo
  const secoes  = _GRUPO_SECOES[name] || [];
  const perfil  = currentUser?.perfil;
  const temAcesso = secoes.some(s => {
    const p = _PERM_SECAO[s];
    return !p || kanekoTemTopbar(perfil, p[0], p[1]);
  });

  if (!temAcesso && secoes.length) {
    // Sem acesso a nada no grupo — mostra modal listando o que está bloqueado
    _abrirModalAreaRestrita(_GRUPO_TITULOS[name] || name, null);
    return;
  }

  // Tem acesso a pelo menos uma seção — abre o dropdown normalmente
  const drop  = document.getElementById('topnav-drop-' + name);
  if (!drop) return;
  const group   = drop.closest('.topnav-group');
  const btn     = group && group.querySelector('.topnav-group-btn');
  const wasOpen = drop.classList.contains('open');
  document.querySelectorAll('.topnav-drop').forEach((d) => {
    d.classList.remove('open');
    const g = d.closest('.topnav-group');
    if (g) g.classList.remove('open');
    d.style.top = ''; d.style.left = '';
  });
  if (!wasOpen) {
    if (btn) {
      const rect = btn.getBoundingClientRect();
      drop.style.top  = (rect.bottom + 6) + 'px';
      drop.style.left = rect.left + 'px';
    }
    drop.classList.add('open');
    if (group) group.classList.add('open');
  }
}

function _setTopbarSecao(nome) {
  const el = document.getElementById('topbarSecaoNome');
  if (el) el.textContent = nome || 'Dashboard';
}

function _abrirPainel(secao, titulo) {
  document.querySelectorAll('.topnav-drop').forEach((d) => {
    d.classList.remove('open');
    d.style.top = ''; d.style.left = '';
    const g = d.closest('.topnav-group');
    if (g) g.classList.remove('open');
  });
  document.querySelectorAll('#painelBody .view-section').forEach((s) => (s.style.display = 'none'));
  const el = document.getElementById(secao);
  if (el) el.style.display = 'grid';
  const tEl = document.getElementById('painelTitulo');
  if (tEl) tEl.textContent = titulo || secao;
  _setTopbarSecao(titulo || secao);
  const painel = document.getElementById('painelSecao');
  if (painel) { painel.classList.add('aberto'); painel.dataset.secao = secao; }
  const grupo = _SECAO_GRUPO[secao];
  if (grupo) {
    const sub = document.getElementById('grupo-' + grupo);
    const btn = sub && sub.previousElementSibling;
    if (sub && !sub.classList.contains('aberto')) {
      sub.classList.add('aberto');
      if (btn) btn.classList.add('aberto');
    }
  }
  _setMenuAtivo(secao);
}

function fecharPainel() {
  const painel = document.getElementById('painelSecao');
  if (painel) painel.classList.remove('aberto');
  const dash = document.getElementById('dashboard');
  if (dash) dash.style.display = 'grid';
  _setTopbarSecao('Dashboard');
  _setMenuAtivo('dashboard');
}

// ─── TOPBAR: BUSCA GLOBAL ──────────────────────────────────────────────────────

function executarBuscaGlobal() {
  const q = (document.getElementById('globalSearch')?.value || '').trim();
  if (!q) return;
  const lower = q.toLowerCase();

  /* Se já está em uma seção com searchInput, filtra diretamente */
  const secaoAberta = _getSecaoAberta();
  const searchMap = {
    produtos:      'searchProdutos',
    clientes:      'searchClientes',
    fornecedores:  'searchFornecedores',
    vendas:        'searchVendas',
    colaboradores: 'searchColaboradores',
  };
  if (secaoAberta && searchMap[secaoAberta]) {
    const inp = document.getElementById(searchMap[secaoAberta]);
    if (inp) {
      inp.value = q;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('globalSearch').value = '';
      return;
    }
  }

  /* Navega pela palavra-chave */
  const rotasKeywords = [
    [/clientes?/,                    'clientes'],
    [/forneced/,                     'fornecedores'],
    [/produto|produtos/,             'produtos'],
    [/estoque|kardex/,               'estoque'],
    [/venda|nfe|nota.*fiscal/,       'vendas'],
    [/colab|funcionari/,             'colaboradores'],
    [/usuari/,                       'usuarios'],
    [/pagar|conta.*pagar/,           'contasPagar'],
    [/receber|conta.*receber/,       'contasReceber'],
    [/relat/,                        'relatorios'],
  ];

  for (const [regex, secao] of rotasKeywords) {
    if (regex.test(lower)) { _navegarParaSecao(secao); document.getElementById('globalSearch').value = ''; return; }
  }

  showToast(`Nenhuma seção encontrada para "${q}". Tente: Clientes, Vendas, Produtos…`, 'info');
}

function _getSecaoAberta() {
  const painel = document.getElementById('painelSecao');
  if (!painel?.classList.contains('aberto')) return null;
  return painel.dataset.secao || null;
}

// ─── SKELETON LOADING ──────────────────────────────────────────────────────────

function skeletonTabela(tbodyId, colunas, linhas = 5) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  tbody.innerHTML = Array.from({ length: linhas }, () =>
    `<tr class="skeleton-row">${Array.from({ length: colunas }, (_, i) =>
      `<td><span class="skeleton skeleton-cell" style="width:${[80,65,50,70,45][i % 5]}%"></span></td>`
    ).join('')}</tr>`
  ).join('');
}

// ─── TOPBAR: ATALHOS RÁPIDOS ───────────────────────────────────────────────────

function toggleAtalhosMenu() {
  const wrap = document.getElementById('atalhosWrap');
  if (!wrap) return;
  wrap.dataset.open = wrap.dataset.open === 'true' ? 'false' : 'true';
}

function fecharAtalhosMenu() {
  const wrap = document.getElementById('atalhosWrap');
  if (wrap) wrap.dataset.open = 'false';
}

function _abrirModalAreaRestrita(nome) {
  document.getElementById('arSecaoNome').textContent = nome;
  document.getElementById('arPerfilNome').textContent = currentUser?.perfil || '—';
  document.getElementById('modalAreaRestrita').style.display = 'flex';
}

function _navegarParaSecao(secao) {
  if (secao === 'dashboard') { fecharPainel(); return; }
  const perm = _PERM_SECAO[secao];
  if (perm && !kanekoTemTopbar(currentUser?.perfil, perm[0], perm[1])) {
    _abrirModalAreaRestrita(_SECAO_TITULOS[secao] || secao);
    return;
  }
  _abrirPainel(secao, _SECAO_TITULOS[secao] || secao);
  const loadAcoes = {
    clientes:      () => carregarAuxiliares(),
    fornecedores:  () => carregarAuxiliares(),
    colaboradores: () => { carregarFuncionarios(); carregarAuxiliares(); carregarCargos(); },
    usuarios:      () => { carregarFuncionarios(); carregarPerfis(); carregarUsuarios(); },
    contasPagar:   () => carregarContasPagar(),
    contasReceber: () => carregarContasReceber(),
    relatorios:    () => carregarAtividades(),
    metas:         () => carregarMetas(),
    tokens:        () => carregarTokens(),
    orcamentos:    () => carregarOrcamentos(),
    pedidosCompra: () => carregarPedidosCompra(),
    dre:           () => { _inicDreSelects(); carregarDRE(); carregarFluxoCaixa(); },
    estoque:       () => carregarProdutos().then(renderizarEstoque),
    produtos:      () => carregarProdutos().then(() => { renderizarProdutosTabela(); renderizarEstoque(); }),
    vendas:        () => carregarVendas().then(renderizarSalesHistory),
  };
  if (loadAcoes[secao]) loadAcoes[secao]();
}

function fecharAreaRestrita() {
  document.getElementById('modalAreaRestrita').style.display = 'none';
}

function navegarPara(secao) {
  _navegarParaSecao(secao);
}

// ─── CARGA DE DADOS ────────────────────────────────────────────────────────────

let _resumoDashboard = null;

async function carregarDados() {
  setTableLoading('inventoryBody', 6);
  setTableLoading('produtosBody', 7);
  setTableLoading('fornecedoresBody', 5);
  setTableLoading('clientesBody', 4);
  setTableLoading('historyBody', 6);

  try {
    const [resumo] = await Promise.all([
      fetchJson(`${API_BASE_URL}/api/dashboard/resumo`).catch(() => null),
      carregarProdutos(), carregarFornecedores(), carregarClientes(),
      carregarVendas(), carregarAuxiliares(), carregarFuncionarios()
    ]);
    _resumoDashboard = resumo;
    renderizarDashboard();
    renderizarEstoque();
    renderizarProdutosTabela();
    renderizarSelectProdutos();
    renderizarSelectClientes();
    renderizarSelectFornecedores();
    renderizarFornecedores();
    renderizarClientesHistory();
    renderizarSalesHistory();
    resetItensVenda();
  } catch (err) {
    console.error(err);
    showToast('Erro ao carregar dados do servidor', 'error');
  }
}

// ─── Debounce helper ───────────────────────────────────────────────────────────
const _debounceTimers = {};
function debounce(key, fn, ms = 350) {
  clearTimeout(_debounceTimers[key]);
  _debounceTimers[key] = setTimeout(fn, ms);
}

function buscaServerSide(key, loadFn, renderFn) {
  paginacao[key].page = 1;
  debounce(key, async () => { await loadFn(1); renderFn(); });
}

async function carregarProdutos(page) {
  try {
    if (page !== undefined) paginacao.produtos.page = page;
    const { page: p, limit } = paginacao.produtos;
    const search = document.getElementById('buscaProduto')?.value.trim()
                || document.getElementById('buscaProdutoEstoque')?.value.trim()
                || '';
    const params = new URLSearchParams({ page: p, limit });
    if (search) params.set('search', search);
    const res = await fetchJson(`${API_BASE_URL}/api/produtos?${params}`);
    appState.produtos = res.data;
    paginacao.produtos.total = res.total;
  } catch (e) { console.error(e); }
}

async function carregarFornecedores(page) {
  try {
    if (page !== undefined) paginacao.fornecedores.page = page;
    const { page: p, limit } = paginacao.fornecedores;
    const search = document.getElementById('buscaFornecedor')?.value.trim() || '';
    const params = new URLSearchParams({ page: p, limit });
    if (search) params.set('search', search);
    const res = await fetchJson(`${API_BASE_URL}/api/fornecedores?${params}`);
    appState.fornecedores = res.data;
    paginacao.fornecedores.total = res.total;
    renderizarFornecedores();
    renderizarSelectFornecedores();
  } catch (e) { console.error(e); }
}

async function carregarClientes(page) {
  try {
    if (page !== undefined) paginacao.clientes.page = page;
    const { page: p, limit } = paginacao.clientes;
    const search = document.getElementById('buscaCliente')?.value.trim() || '';
    const params = new URLSearchParams({ page: p, limit });
    if (search) params.set('search', search);
    const res = await fetchJson(`${API_BASE_URL}/api/clientes?${params}`);
    appState.clientes = res.data;
    paginacao.clientes.total = res.total;
  } catch (e) { console.error(e); }
}

async function carregarVendas(page) {
  try {
    if (page !== undefined) paginacao.vendas.page = page;
    const { page: p, limit } = paginacao.vendas;
    const search = document.getElementById('buscaVenda')?.value.trim() || '';
    const params = new URLSearchParams({ page: p, limit });
    if (search) params.set('search', search);
    const res = await fetchJson(`${API_BASE_URL}/api/vendas?${params}`);
    appState.vendas = res.data;
    paginacao.vendas.total = res.total;
  } catch (e) { console.error(e); }
}

function renderizarPaginacao(entidade, tbodyId, fnAnterior, fnProxima) {
  const { page, limit, total } = paginacao[entidade];
  const totalPags = Math.max(1, Math.ceil(total / limit));
  const tbEl = document.getElementById(tbodyId);
  if (!tbEl) return;
  const parent = tbEl.closest('.card') || tbEl.parentElement.parentElement;
  const existing = parent.querySelector(`.pagination-bar[data-for="${tbodyId}"]`);
  if (existing) existing.remove();
  if (totalPags <= 1) return;
  const bar = document.createElement('div');
  bar.className = 'pagination-bar';
  bar.dataset.for = tbodyId;
  bar.style.cssText = 'display:flex;align-items:center;gap:8px;padding:10px 0;justify-content:flex-end';
  const btnPrev = document.createElement('button');
  btnPrev.className = 'btn btn-secondary';
  btnPrev.style.padding = '.25rem .75rem';
  btnPrev.textContent = '‹ Anterior';
  btnPrev.disabled = page <= 1;
  btnPrev.onclick = fnAnterior;
  const info = document.createElement('span');
  info.style.cssText = 'font-size:.85rem;color:var(--muted)';
  info.textContent = `Página ${page} de ${totalPags} (${total} registros)`;
  const btnNext = document.createElement('button');
  btnNext.className = 'btn btn-secondary';
  btnNext.style.padding = '.25rem .75rem';
  btnNext.textContent = 'Próxima ›';
  btnNext.disabled = page >= totalPags;
  btnNext.onclick = fnProxima;
  bar.append(btnPrev, info, btnNext);
  parent.appendChild(bar);
}

async function mudarPaginaProdutos(pg) {
  await carregarProdutos(pg);
  renderizarProdutosTabela();
  renderizarEstoque();
  renderizarSelectProdutos();
}
async function mudarPaginaFornecedores(pg) {
  await carregarFornecedores(pg);
}
async function mudarPaginaClientes(pg) {
  await carregarClientes(pg);
  renderizarClientesHistory();
  renderizarSelectClientes();
}
async function mudarPaginaVendas(pg) {
  await carregarVendas(pg);
  renderizarSalesHistory();
}

let _auxiliaresCarregados = false;
async function carregarAuxiliares() {
  if (_auxiliaresCarregados) return;
  try {
    const [paises, estados, cidades] = await Promise.all([
      fetchJson(`${API_BASE_URL}/api/paises`),
      fetchJson(`${API_BASE_URL}/api/estados`),
      fetchJson(`${API_BASE_URL}/api/cidades`)
    ]);
    appState.paises = paises; appState.estados = estados; appState.cidades = cidades;
    _auxiliaresCarregados = true;
  } catch (e) { console.error('Erro ao carregar auxiliares:', e); }
}

let _cargosCarregados = false;
async function carregarCargos() {
  if (_cargosCarregados) return;
  try {
    const cargos = await fetchJson(`${API_BASE_URL}/api/cargos`);
    appState.cargos = cargos;
    _cargosCarregados = true;
    // Popula select de cargo no formulário de funcionário
    const el = document.getElementById('idCargoColab');
    if (el) {
      el.innerHTML = '<option value="">Selecione um cargo</option>' +
        cargos.map((c) => `<option value="${c.id_cargo}">${escapeHtml(c.cargo)}</option>`).join('');
    }
  } catch (e) { console.error('Erro ao carregar cargos:', e); }
}

// ─── DASHBOARD ─────────────────────────────────────────────────────────────────

function renderizarDashboard() {
  const _perfAtual = (currentUser?.perfil || '').toUpperCase();
  const _dGrid     = document.querySelector('#dashboard .dash-grid');
  const _dPerf     = document.getElementById('dashPerfil');
  if (!['ADMIN', 'SUPERVISOR', ''].includes(_perfAtual)) {
    if (_dGrid) _dGrid.style.display = 'none';
    if (_dPerf) { _dPerf.style.display = ''; _renderizarDashPerfil(_perfAtual); }
    return;
  }
  if (_dGrid) _dGrid.style.display = '';
  if (_dPerf) _dPerf.style.display = 'none';
  const r = _resumoDashboard;
  const totalFaturamento = r ? parseFloat(r.faturamento_total || 0) :
    appState.vendas.reduce((s, v) => s + parseFloat(v.valor_total || 0), 0);
  const totalEstoque  = r ? parseFloat(r.total_estoque  || 0) :
    appState.produtos.reduce((s, p) => s + parseFloat(p.saldo_atual || 0), 0);
  const totalVendas   = r ? parseInt(r.total_vendas   || 0) : (paginacao.vendas?.total   || appState.vendas.length);
  const totalProdutos = r ? parseInt(r.total_produtos || 0) : (paginacao.produtos?.total || appState.produtos.length);
  const criticos      = r ? parseInt(r.produtos_criticos || 0) :
    appState.produtos.filter((p) => parseFloat(p.saldo_atual || 0) <= parseFloat(p.estoque_minimo || 0)).length;

  // ── M1: Faturamento ──────────────────────────────────────────────────────
  const elFatVal = document.getElementById('dashFatVal');
  const elFatSub = document.getElementById('dashFatSub');
  if (elFatVal) elFatVal.textContent = formatCurrency(totalFaturamento);
  if (elFatSub) elFatSub.textContent = `${totalVendas} venda${totalVendas !== 1 ? 's' : ''}`;

  const META_FAT = 100000;
  const pctRev   = Math.min(totalFaturamento / META_FAT, 1);
  const circRev  = 2 * Math.PI * 32;
  const gRevEl   = document.getElementById('gRevenue');
  const gRevPct  = document.getElementById('gRevenuePct');
  if (gRevEl)  gRevEl.setAttribute('stroke-dashoffset', (circRev * (1 - pctRev)).toFixed(1));
  if (gRevPct) gRevPct.textContent = `${Math.round(pctRev * 100)}%`;

  const sparkVals = _agruparVendasPorDia(14).map((d) => d.total);
  _drawSparkline('sparkRevenueLine', 'sparkRevenueArea', sparkVals, 300, 72);

  // ── M2: Estoque ───────────────────────────────────────────────────────────
  const gEstEl  = document.getElementById('gEstoque');
  const gEstVal = document.getElementById('gEstoqueVal');
  if (gEstVal) gEstVal.textContent = totalEstoque.toLocaleString('pt-BR');

  const pctSaude = totalProdutos > 0 ? (totalProdutos - criticos) / totalProdutos : 1;
  const circEst  = 2 * Math.PI * 40;
  if (gEstEl) {
    gEstEl.setAttribute('stroke-dashoffset', (circEst * (1 - pctSaude)).toFixed(1));
    gEstEl.classList.remove('g-green', 'g-red');
    gEstEl.classList.add(pctSaude >= 0.7 ? 'g-green' : 'g-red');
  }

  const riskEl = document.getElementById('dashRiskList');
  if (riskEl) {
    const emRisco = (r && r.lista_produtos_criticos && r.lista_produtos_criticos.length)
      ? r.lista_produtos_criticos.slice(0, 5)
      : appState.produtos
          .filter((p) => parseFloat(p.saldo_atual || 0) <= parseFloat(p.estoque_minimo || 0))
          .slice(0, 5);
    riskEl.innerHTML = emRisco.length
      ? emRisco.map((p) => `<div class="dash-risk-item">
          <span class="dash-risk-name">${escapeHtml(p.produto)}</span>
          <span class="dash-risk-qty">${parseFloat(p.saldo_atual || 0)} un.</span>
        </div>`).join('')
      : '<span class="dash-empty">Nenhum item em risco ✓</span>';
  }

  // ── M3: Vendas bar chart + feed ───────────────────────────────────────────
  const dias7             = _agruparVendasPorDia(7);
  const totalVendasSemana = dias7.reduce((s, d) => s + d.count, 0);
  const elSalesTotal      = document.getElementById('dashSalesTotal');
  if (elSalesTotal) elSalesTotal.textContent = `${totalVendasSemana} vendas`;

  const chartSalesEl = document.getElementById('chartSales');
  if (chartSalesEl) chartSalesEl.innerHTML = _drawBars(dias7.map((d) => ({ v: d.count, label: d.label })), 300, 90);

  const feedEl = document.getElementById('dashFeedList');
  if (feedEl) {
    const ultimas = appState.vendas.slice(0, 5);
    feedEl.innerHTML = ultimas.length
      ? ultimas.map((v) => `<div class="dash-feed-item">
          <div class="dash-feed-dot"></div>
          <span class="dash-feed-text">Venda #${escapeHtml(String(v.id_venda))} — ${escapeHtml(v.cliente || 'Cliente')}</span>
          <span class="dash-feed-date">${formatDate(v.data_venda)}</span>
        </div>`).join('')
      : '<span class="dash-empty">Sem movimentações recentes.</span>';
  }

  // ── M4: Indicadores ───────────────────────────────────────────────────────
  const metricsEl     = document.getElementById('dashMetrics');
  const ticketMedio   = totalVendas > 0 ? totalFaturamento / totalVendas : 0;
  const pctCrit       = totalProdutos > 0 ? Math.round((criticos / totalProdutos) * 100) : 0;
  const totalCli      = paginacao.clientes?.total || appState.clientes?.length || '—';
  const recPendentes  = r?.contas_receber_pendentes;
  const totalReceber  = recPendentes ? parseFloat(recPendentes.total || 0) : null;
  const qtdReceber    = recPendentes ? parseInt(recPendentes.qtd || 0) : null;
  if (metricsEl) {
    metricsEl.innerHTML = `
      <div class="dash-metric">
        <span class="dash-metric-label">Ticket Médio</span>
        <span class="dash-metric-val">${formatCurrency(ticketMedio)}</span>
        <span class="dash-metric-trend flat">por venda</span>
      </div>
      <div class="dash-metric">
        <span class="dash-metric-label">Produtos</span>
        <span class="dash-metric-val">${totalProdutos}</span>
        <span class="dash-metric-trend ${criticos > 0 ? 'down' : 'up'}">${criticos} críticos</span>
      </div>
      <div class="dash-metric">
        <span class="dash-metric-label">Clientes</span>
        <span class="dash-metric-val">${totalCli}</span>
        <span class="dash-metric-trend flat">cadastrados</span>
      </div>
      <div class="dash-metric">
        <span class="dash-metric-label">Estoque OK</span>
        <span class="dash-metric-val">${Math.round(pctSaude * 100)}%</span>
        <span class="dash-metric-trend ${pctSaude >= 0.8 ? 'up' : pctSaude >= 0.5 ? 'flat' : 'down'}">${pctCrit}% crítico</span>
      </div>
      ${totalReceber !== null ? `<div class="dash-metric">
        <span class="dash-metric-label">A Receber</span>
        <span class="dash-metric-val" style="font-size:.95rem">${formatCurrency(totalReceber)}</span>
        <span class="dash-metric-trend ${qtdReceber > 0 ? 'up' : 'flat'}">${qtdReceber} parcela${qtdReceber !== 1 ? 's' : ''}</span>
      </div>` : ''}`;
  }
}

function _renderizarDashPerfil(perfil) {
  const el = document.getElementById('dashPerfil');
  if (!el) return;
  const r    = _resumoDashboard;
  const RF   = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const RN   = v => Number(v || 0).toLocaleString('pt-BR');
  const CSML = 201; // 2*π*32 — stroke-dasharray para gauge pequeno (r=32)
  const CLRG = 251; // 2*π*40 — stroke-dasharray para gauge grande (r=40)

  let html = '<div class="dash-grid">';
  let postRender = () => {};

  /* ── FINANCEIRO ───────────────────────────────────────────────────────────── */
  if (perfil === 'FINANCEIRO') {
    const pagar    = Number(r?.contas_pagar_pendentes?.total   ?? 0);
    const receber  = Number(r?.contas_receber_pendentes?.total ?? 0);
    const saldo    = receber - pagar;
    const qtdPag   = r?.contas_pagar_pendentes?.qtd  ?? 0;
    const qtdRec   = r?.contas_receber_pendentes?.qtd ?? 0;
    const fat      = parseFloat(r?.faturamento_total || 0);
    const pctPag   = fat > 0 ? Math.min(pagar   / fat, 1) : 0;
    const pctSaldo = (pagar + receber) > 0 ? receber / (pagar + receber) : 0.5;
    const saldoOk  = saldo >= 0;

    html += `
      <div class="dash-card dash-revenue">
        <div class="dash-card-top">
          <div class="dash-card-info">
            <span class="dash-label">Contas a Pagar</span>
            <span class="dash-val" style="color:var(--warning)">${RF(pagar)}</span>
            <span class="dash-sub">${qtdPag} pendência(s) em aberto</span>
          </div>
          <div class="dash-gauge-wrap">
            <svg class="dash-gauge" viewBox="0 0 80 80">
              <circle class="g-track" cx="40" cy="40" r="32"/>
              <circle class="g-fill g-red" cx="40" cy="40" r="32"
                stroke-dasharray="${CSML}"
                stroke-dashoffset="${(CSML * (1 - pctPag)).toFixed(1)}"
                transform="rotate(-90 40 40)"/>
              <text class="g-pct" x="40" y="45">${Math.round(pctPag * 100)}%</text>
            </svg>
            <span class="dash-gauge-label">do fat.</span>
          </div>
        </div>
        <svg class="dash-sparkline" viewBox="0 0 300 80" preserveAspectRatio="none">
          <defs>
            <linearGradient id="dpfGradPag" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#e53e3e" stop-opacity="0.32"/>
              <stop offset="100%" stop-color="#e53e3e" stop-opacity="0.02"/>
            </linearGradient>
          </defs>
          <path class="spark-area" id="dpfAreaPag" fill="url(#dpfGradPag)"/>
          <path class="spark-line spark-red" id="dpfLinePag" fill="none"/>
        </svg>
      </div>

      <div class="dash-card dash-inventory">
        <span class="dash-label">Saldo Financeiro</span>
        <div class="dash-inv-body">
          <div class="dash-gauge-wrap">
            <svg class="dash-gauge dash-gauge-lg" viewBox="0 0 100 100">
              <circle class="g-track" cx="50" cy="50" r="40"/>
              <circle class="g-fill ${saldoOk ? 'g-green' : 'g-red'}" cx="50" cy="50" r="40"
                stroke-dasharray="${CLRG}"
                stroke-dashoffset="${(CLRG * (1 - pctSaldo)).toFixed(1)}"
                transform="rotate(-90 50 50)"/>
              <text class="g-val" x="50" y="47">${Math.round(pctSaldo * 100)}%</text>
              <text class="g-unit" x="50" y="62">receber</text>
            </svg>
            <span class="dash-gauge-label">Saúde</span>
          </div>
          <div class="dash-risk">
            <span class="dash-risk-title">Posição</span>
            <div>
              <div class="dash-risk-item">
                <span class="dash-risk-name">A Receber</span>
                <span class="dash-risk-qty" style="color:var(--success)">${RF(receber)}</span>
              </div>
              <div class="dash-risk-item">
                <span class="dash-risk-name">A Pagar</span>
                <span class="dash-risk-qty" style="color:var(--warning)">${RF(pagar)}</span>
              </div>
              <div class="dash-risk-item" style="border-top:1px solid var(--border);padding-top:6px;margin-top:4px">
                <span class="dash-risk-name" style="font-weight:600">Saldo</span>
                <span class="dash-risk-qty" style="color:${saldoOk ? 'var(--success)' : 'var(--danger)'};font-weight:700">${RF(saldo)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="dash-card dash-sales">
        <div class="dash-card-top">
          <span class="dash-label">Faturamento — Últimos 7 dias</span>
          <span class="dash-val-sm">${RF(fat)}</span>
        </div>
        <svg class="dash-bars" viewBox="0 0 300 90" preserveAspectRatio="xMidYMax meet">
          ${_drawBars(_agruparVendasPorDia(7).map(d => ({ v: d.total, label: d.label })), 300, 90)}
        </svg>
        <div class="dash-feed">
          <span class="dash-feed-title">Últimas Vendas</span>
          <div>
            ${appState.vendas.slice(0, 4).map(v =>
              `<div class="dash-feed-item">
                 <div class="dash-feed-dot"></div>
                 <span class="dash-feed-text">Venda #${escapeHtml(String(v.id_venda))} — ${escapeHtml(v.cliente || 'Cliente')}</span>
                 <span class="dash-feed-date">${formatDate(v.data_venda)}</span>
               </div>`
            ).join('') || '<span class="dash-empty">Sem movimentações.</span>'}
          </div>
        </div>
      </div>

      <div class="dash-card dash-perf">
        <span class="dash-label">Indicadores</span>
        <div class="dash-metrics">
          <div class="dash-metric">
            <span class="dash-metric-label">Saldo Est.</span>
            <span class="dash-metric-val" style="font-size:.85rem;color:${saldoOk ? 'var(--success)' : 'var(--danger)'}">${RF(saldo)}</span>
            <span class="dash-metric-trend ${saldoOk ? 'up' : 'down'}">${saldoOk ? 'positivo' : 'negativo'}</span>
          </div>
          <div class="dash-metric">
            <span class="dash-metric-label">A Pagar</span>
            <span class="dash-metric-val">${qtdPag}</span>
            <span class="dash-metric-trend ${qtdPag > 0 ? 'down' : 'up'}">pendência${Number(qtdPag) !== 1 ? 's' : ''}</span>
          </div>
          <div class="dash-metric">
            <span class="dash-metric-label">A Receber</span>
            <span class="dash-metric-val">${qtdRec}</span>
            <span class="dash-metric-trend up">parcela${Number(qtdRec) !== 1 ? 's' : ''}</span>
          </div>
          <div class="dash-metric">
            <span class="dash-metric-label">Faturamento</span>
            <span class="dash-metric-val" style="font-size:.8rem">${RF(fat)}</span>
            <span class="dash-metric-trend flat">acumulado</span>
          </div>
        </div>
      </div>`;

    postRender = () => _drawSparkline('dpfLinePag', 'dpfAreaPag', _agruparVendasPorDia(14).map(d => d.total), 300, 72);

  /* ── ESTOQUE / COMPRAS ────────────────────────────────────────────────────── */
  } else if (['ESTOQUE', 'COMPRAS'].includes(perfil)) {
    const totalProd  = r ? parseInt(r.total_produtos  || 0) : appState.produtos.length;
    const criticos   = r ? parseInt(r.produtos_criticos || 0)
      : appState.produtos.filter(p => parseFloat(p.saldo_atual || 0) <= parseFloat(p.estoque_minimo || 0)).length;
    const totalStock = r ? parseFloat(r.total_estoque || 0)
      : appState.produtos.reduce((s, p) => s + parseFloat(p.saldo_atual || 0), 0);
    const semEst     = appState.produtos.filter(p => parseFloat(p.saldo_atual || 0) <= 0).length;
    const pctSaude   = totalProd > 0 ? (totalProd - criticos) / totalProd : 1;
    const saudeOk    = pctSaude >= 0.7;
    const emRisco    = (r?.lista_produtos_criticos?.length
      ? r.lista_produtos_criticos
      : appState.produtos.filter(p => parseFloat(p.saldo_atual || 0) <= parseFloat(p.estoque_minimo || 0))
    ).slice(0, 5);
    const barsEst = [
      { v: Math.max(totalProd - criticos - semEst, 0), label: 'OK' },
      { v: criticos,  label: 'Crít' },
      { v: semEst,    label: 'Zero' },
    ];
    const META_PROD = 200;
    const pctTotal  = Math.min(totalProd / META_PROD, 1);

    html += `
      <div class="dash-card dash-revenue">
        <div class="dash-card-top">
          <div class="dash-card-info">
            <span class="dash-label">Total de Produtos</span>
            <span class="dash-val" style="color:var(--info)">${RN(totalProd)}</span>
            <span class="dash-sub">${RN(totalStock)} un. em estoque</span>
          </div>
          <div class="dash-gauge-wrap">
            <svg class="dash-gauge" viewBox="0 0 80 80">
              <circle class="g-track" cx="40" cy="40" r="32"/>
              <circle class="g-fill ${saudeOk ? 'g-green' : 'g-red'}" cx="40" cy="40" r="32"
                stroke-dasharray="${CSML}"
                stroke-dashoffset="${(CSML * (1 - pctSaude)).toFixed(1)}"
                transform="rotate(-90 40 40)"/>
              <text class="g-pct" x="40" y="45">${Math.round(pctSaude * 100)}%</text>
            </svg>
            <span class="dash-gauge-label">Saúde</span>
          </div>
        </div>
        <svg class="dash-sparkline" viewBox="0 0 300 80" preserveAspectRatio="none">
          <defs>
            <linearGradient id="dpfGradEst" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${saudeOk ? '#48bb78' : '#e53e3e'}" stop-opacity="0.32"/>
              <stop offset="100%" stop-color="${saudeOk ? '#48bb78' : '#e53e3e'}" stop-opacity="0.02"/>
            </linearGradient>
          </defs>
          <path class="spark-area" id="dpfAreaEst" fill="url(#dpfGradEst)"/>
          <path class="spark-line ${saudeOk ? 'spark-green' : 'spark-red'}" id="dpfLineEst" fill="none"/>
        </svg>
      </div>

      <div class="dash-card dash-inventory">
        <span class="dash-label">Status do Estoque</span>
        <div class="dash-inv-body">
          <div class="dash-gauge-wrap">
            <svg class="dash-gauge dash-gauge-lg" viewBox="0 0 100 100">
              <circle class="g-track" cx="50" cy="50" r="40"/>
              <circle class="g-fill ${saudeOk ? 'g-green' : 'g-red'}" cx="50" cy="50" r="40"
                stroke-dasharray="${CLRG}"
                stroke-dashoffset="${(CLRG * (1 - pctSaude)).toFixed(1)}"
                transform="rotate(-90 50 50)"/>
              <text class="g-val" x="50" y="47">${RN(totalStock)}</text>
              <text class="g-unit" x="50" y="62">itens</text>
            </svg>
            <span class="dash-gauge-label">Saúde</span>
          </div>
          <div class="dash-risk">
            <span class="dash-risk-title">Itens em Risco</span>
            <div>
              ${emRisco.length
                ? emRisco.map(p => `<div class="dash-risk-item">
                    <span class="dash-risk-name">${escapeHtml(p.produto)}</span>
                    <span class="dash-risk-qty">${parseFloat(p.saldo_atual || 0)} un.</span>
                  </div>`).join('')
                : '<span class="dash-empty">Estoque saudável ✓</span>'}
            </div>
          </div>
        </div>
      </div>

      <div class="dash-card dash-sales">
        <div class="dash-card-top">
          <span class="dash-label">Distribuição do Estoque</span>
          <span class="dash-val-sm">${criticos} crítico${criticos !== 1 ? 's' : ''} · ${semEst} zerado${semEst !== 1 ? 's' : ''}</span>
        </div>
        <svg class="dash-bars" viewBox="0 0 300 90" preserveAspectRatio="xMidYMax meet">
          ${_drawBars(barsEst, 300, 90)}
        </svg>
        <div class="dash-feed">
          <span class="dash-feed-title">Produtos Críticos</span>
          <div>
            ${emRisco.map(p =>
              `<div class="dash-feed-item">
                 <div class="dash-feed-dot" style="background:var(--danger)"></div>
                 <span class="dash-feed-text">${escapeHtml(p.produto)}</span>
                 <span class="dash-feed-date">${parseFloat(p.saldo_atual || 0)} un.</span>
               </div>`
            ).join('') || '<span class="dash-empty">Nenhum item crítico ✓</span>'}
          </div>
        </div>
      </div>

      <div class="dash-card dash-perf">
        <span class="dash-label">Indicadores</span>
        <div class="dash-metrics">
          <div class="dash-metric">
            <span class="dash-metric-label">Produtos</span>
            <span class="dash-metric-val">${RN(totalProd)}</span>
            <span class="dash-metric-trend flat">no catálogo</span>
          </div>
          <div class="dash-metric">
            <span class="dash-metric-label">Críticos</span>
            <span class="dash-metric-val">${criticos}</span>
            <span class="dash-metric-trend ${criticos > 0 ? 'down' : 'up'}">${Math.round((1 - pctSaude) * 100)}% do total</span>
          </div>
          <div class="dash-metric">
            <span class="dash-metric-label">Zerados</span>
            <span class="dash-metric-val">${semEst}</span>
            <span class="dash-metric-trend ${semEst > 0 ? 'down' : 'up'}">sem estoque</span>
          </div>
          <div class="dash-metric">
            <span class="dash-metric-label">Saúde</span>
            <span class="dash-metric-val">${Math.round(pctSaude * 100)}%</span>
            <span class="dash-metric-trend ${pctSaude >= 0.8 ? 'up' : pctSaude >= 0.5 ? 'flat' : 'down'}">dos produtos OK</span>
          </div>
        </div>
      </div>`;

    postRender = () => _drawSparkline('dpfLineEst', 'dpfAreaEst', _agruparVendasPorDia(14).map(d => d.count), 300, 72);

  /* ── ATENDENTE / VENDAS ───────────────────────────────────────────────────── */
  } else if (['ATENDENTE', 'VENDAS'].includes(perfil)) {
    const totalVendas   = r ? parseInt(r.total_vendas || 0)   : appState.vendas.length;
    const totalClientes = r ? parseInt(r.total_clientes || 0) : appState.clientes.length;
    const dias7         = _agruparVendasPorDia(7);
    const vendasSemana  = dias7.reduce((s, d) => s + d.count, 0);
    const fat           = r ? parseFloat(r.faturamento_total || 0)
      : appState.vendas.reduce((s, v) => s + parseFloat(v.valor_total || 0), 0);
    const META_FAT      = 100000;
    const pctMeta       = Math.min(fat / META_FAT, 1);
    const ticketMedio   = totalVendas > 0 ? fat / totalVendas : 0;
    const pctCli        = Math.min(totalClientes / 200, 1);

    html += `
      <div class="dash-card dash-revenue">
        <div class="dash-card-top">
          <div class="dash-card-info">
            <span class="dash-label">Faturamento Total</span>
            <span class="dash-val" style="color:var(--danger)">${RF(fat)}</span>
            <span class="dash-sub">${RN(totalVendas)} vendas realizadas</span>
          </div>
          <div class="dash-gauge-wrap">
            <svg class="dash-gauge" viewBox="0 0 80 80">
              <circle class="g-track" cx="40" cy="40" r="32"/>
              <circle class="g-fill g-red" cx="40" cy="40" r="32"
                stroke-dasharray="${CSML}"
                stroke-dashoffset="${(CSML * (1 - pctMeta)).toFixed(1)}"
                transform="rotate(-90 40 40)"/>
              <text class="g-pct" x="40" y="45">${Math.round(pctMeta * 100)}%</text>
            </svg>
            <span class="dash-gauge-label">Meta</span>
          </div>
        </div>
        <svg class="dash-sparkline" viewBox="0 0 300 80" preserveAspectRatio="none">
          <defs>
            <linearGradient id="dpfGradAten" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#e53e3e" stop-opacity="0.35"/>
              <stop offset="100%" stop-color="#e53e3e" stop-opacity="0.02"/>
            </linearGradient>
          </defs>
          <path class="spark-area" id="dpfAreaAten" fill="url(#dpfGradAten)"/>
          <path class="spark-line spark-red" id="dpfLineAten" fill="none"/>
        </svg>
      </div>

      <div class="dash-card dash-inventory">
        <span class="dash-label">Base de Clientes</span>
        <div class="dash-inv-body">
          <div class="dash-gauge-wrap">
            <svg class="dash-gauge dash-gauge-lg" viewBox="0 0 100 100">
              <circle class="g-track" cx="50" cy="50" r="40"/>
              <circle class="g-fill g-green" cx="50" cy="50" r="40"
                stroke-dasharray="${CLRG}"
                stroke-dashoffset="${(CLRG * (1 - pctCli)).toFixed(1)}"
                transform="rotate(-90 50 50)"/>
              <text class="g-val" x="50" y="47">${RN(totalClientes)}</text>
              <text class="g-unit" x="50" y="62">clientes</text>
            </svg>
            <span class="dash-gauge-label">Total</span>
          </div>
          <div class="dash-risk">
            <span class="dash-risk-title">Vendas (7 dias)</span>
            <div>
              ${dias7.slice(-5).map(d =>
                `<div class="dash-risk-item">
                   <span class="dash-risk-name">${d.label}</span>
                   <span class="dash-risk-qty">${d.count} venda${d.count !== 1 ? 's' : ''}</span>
                 </div>`
              ).join('')}
            </div>
          </div>
        </div>
      </div>

      <div class="dash-card dash-sales">
        <div class="dash-card-top">
          <span class="dash-label">Vendas — Últimos 7 dias</span>
          <span class="dash-val-sm">${vendasSemana} venda${vendasSemana !== 1 ? 's' : ''}</span>
        </div>
        <svg class="dash-bars" viewBox="0 0 300 90" preserveAspectRatio="xMidYMax meet">
          ${_drawBars(dias7.map(d => ({ v: d.count, label: d.label })), 300, 90)}
        </svg>
        <div class="dash-feed">
          <span class="dash-feed-title">Últimas Movimentações</span>
          <div>
            ${appState.vendas.slice(0, 4).map(v =>
              `<div class="dash-feed-item">
                 <div class="dash-feed-dot"></div>
                 <span class="dash-feed-text">Venda #${escapeHtml(String(v.id_venda))} — ${escapeHtml(v.cliente || 'Cliente')}</span>
                 <span class="dash-feed-date">${formatDate(v.data_venda)}</span>
               </div>`
            ).join('') || '<span class="dash-empty">Sem movimentações recentes.</span>'}
          </div>
        </div>
      </div>

      <div class="dash-card dash-perf">
        <span class="dash-label">Indicadores</span>
        <div class="dash-metrics">
          <div class="dash-metric">
            <span class="dash-metric-label">Ticket Médio</span>
            <span class="dash-metric-val">${RF(ticketMedio)}</span>
            <span class="dash-metric-trend flat">por venda</span>
          </div>
          <div class="dash-metric">
            <span class="dash-metric-label">Clientes</span>
            <span class="dash-metric-val">${RN(totalClientes)}</span>
            <span class="dash-metric-trend flat">cadastrados</span>
          </div>
          <div class="dash-metric">
            <span class="dash-metric-label">Esta Semana</span>
            <span class="dash-metric-val">${vendasSemana}</span>
            <span class="dash-metric-trend ${vendasSemana > 0 ? 'up' : 'flat'}">vendas</span>
          </div>
          <div class="dash-metric">
            <span class="dash-metric-label">Total Vendas</span>
            <span class="dash-metric-val">${RN(totalVendas)}</span>
            <span class="dash-metric-trend flat">acumulado</span>
          </div>
        </div>
      </div>`;

    postRender = () => _drawSparkline('dpfLineAten', 'dpfAreaAten', _agruparVendasPorDia(14).map(d => d.total), 300, 72);
  }

  html += '</div>';
  el.innerHTML = html;
  postRender();
}

function _agruparVendasPorDia(dias) {
  const hoje     = new Date();
  const resultado = [];
  for (let i = dias - 1; i >= 0; i--) {
    const d = new Date(hoje);
    d.setDate(d.getDate() - i);
    resultado.push({
      date:  d,
      label: d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', ''),
      count: 0,
      total: 0,
    });
  }
  appState.vendas.forEach((v) => {
    if (!v.data_venda) return;
    const dv    = new Date(v.data_venda);
    const entry = resultado.find((d) =>
      d.date.getFullYear() === dv.getFullYear() &&
      d.date.getMonth()    === dv.getMonth()    &&
      d.date.getDate()     === dv.getDate()
    );
    if (entry) { entry.count++; entry.total += parseFloat(v.valor_total || 0); }
  });
  return resultado;
}

function _drawSparkline(lineId, areaId, values, w, h) {
  const lineEl = document.getElementById(lineId);
  const areaEl = document.getElementById(areaId);
  if (!lineEl || !areaEl || values.length < 2) return;
  const max = Math.max(...values, 1);
  const pad = 4;
  const xs  = values.map((_, i) => pad + (i / (values.length - 1)) * (w - pad * 2));
  const ys  = values.map((v) => h - pad - (v / max) * (h - pad * 2));
  let d = `M ${xs[0].toFixed(1)} ${ys[0].toFixed(1)}`;
  for (let i = 1; i < xs.length; i++) {
    const cpx = ((xs[i - 1] + xs[i]) / 2).toFixed(1);
    d += ` C ${cpx} ${ys[i - 1].toFixed(1)} ${cpx} ${ys[i].toFixed(1)} ${xs[i].toFixed(1)} ${ys[i].toFixed(1)}`;
  }
  lineEl.setAttribute('d', d);
  areaEl.setAttribute('d', `${d} L ${xs[xs.length - 1].toFixed(1)} ${h} L ${xs[0].toFixed(1)} ${h} Z`);
}

function _drawBars(data, w, h) {
  if (!data.length) return '';
  const max    = Math.max(...data.map((d) => d.v), 1);
  const slotW  = w / data.length;
  const barW   = slotW * 0.55;
  const padB   = 14;
  const chartH = h - padB;
  return data.map((d, i) => {
    const x    = i * slotW + (slotW - barW) / 2;
    const barH = Math.max((d.v / max) * (chartH - 4), d.v > 0 ? 4 : 0);
    const y    = chartH - barH;
    const lx   = (i * slotW + slotW / 2).toFixed(1);
    return `<rect class="dash-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3"/>
<text class="dash-bar-label" x="${lx}" y="${(h - 2).toFixed(1)}">${escapeHtml(d.label)}</text>`;
  }).join('');
}

function mostrarDetalhesDashboard() {}

// ─── RELATÓRIOS ────────────────────────────────────────────────────────────────

function mostrarDetalhesRelatorio(tipo) {
  const card    = document.getElementById('detalhesRelatorio');
  const titulo  = document.getElementById('tituloDetalheRelatorio');
  const sub     = document.getElementById('subtituloDetalheRelatorio');
  const conteudo= document.getElementById('conteudoDetalheRelatorio');
  if (!card) return;
  card.style.display = 'block';
  if (tipo === 'produtos') {
    titulo.textContent = 'Produtos com menor estoque';
    sub.textContent    = 'Top 5 itens mais críticos';
    const lista = [...appState.produtos].sort((a,b) => parseFloat(a.saldo_atual||0) - parseFloat(b.saldo_atual||0)).slice(0,5);
    conteudo.innerHTML = lista.length
      ? lista.map((p) => `<div style="padding:8px;border-bottom:1px solid var(--border)"><strong>${escapeHtml(p.produto)}</strong> · ${parseFloat(p.saldo_atual||0)} un. · ${formatCurrency(p.preco_venda)}</div>`).join('')
      : '<p>Sem produtos.</p>';
  } else if (tipo === 'margem') {
    titulo.textContent = 'Margem por Produto';
    sub.textContent    = 'Calculado sobre preço de venda vs. custo médio';
    const comPreco = appState.produtos.filter((p) =>
      parseFloat(p.preco_venda || 0) > 0 && parseFloat(p.custo_medio || 0) > 0
    );
    if (!comPreco.length) {
      conteudo.innerHTML = '<p style="padding:16px;color:var(--muted)">Cadastre custo médio e preço de venda nos produtos para ver a margem.</p>';
    } else {
      const comMargem = comPreco.map((p) => {
        const pv = parseFloat(p.preco_venda);
        const cm = parseFloat(p.custo_medio);
        return { ...p, margem: ((pv - cm) / pv) * 100 };
      }).sort((a, b) => b.margem - a.margem);
      const mediaGeral = comMargem.reduce((s, p) => s + p.margem, 0) / comMargem.length;
      conteudo.innerHTML = `
        <p style="margin:0 0 12px;font-size:.85rem;color:var(--muted)">Margem média geral: <strong style="color:var(--text)">${mediaGeral.toFixed(1)}%</strong> — baseado em ${comMargem.length} produto(s) com custo cadastrado</p>
        <table class="history-table" style="width:100%;font-size:.85rem">
          <thead><tr><th>Produto</th><th>Preço Venda</th><th>Custo Médio</th><th>Margem</th></tr></thead>
          <tbody>
            ${comMargem.slice(0, 15).map((p) => {
              const cls = p.margem >= 30 ? 'success' : p.margem >= 10 ? 'warning' : 'danger';
              return `<tr>
                <td>${escapeHtml(p.produto)}</td>
                <td>${formatCurrency(p.preco_venda)}</td>
                <td>${formatCurrency(p.custo_medio)}</td>
                <td><span class="status ${cls}" style="font-size:.75rem">${p.margem.toFixed(1)}%</span></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>`;
    }
  } else if (tipo === 'giro') {
    titulo.textContent = 'Estoque em Risco';
    sub.textContent    = 'Produtos abaixo do mínimo e com estoque zerado';
    const criticos = appState.produtos
      .filter((p) => parseFloat(p.saldo_atual || 0) <= parseFloat(p.estoque_minimo || 0))
      .sort((a, b) => parseFloat(a.saldo_atual || 0) - parseFloat(b.saldo_atual || 0));
    const zerados = criticos.filter((p) => parseFloat(p.saldo_atual || 0) <= 0);
    if (!criticos.length) {
      conteudo.innerHTML = '<p style="padding:16px;color:var(--success)">Todos os produtos estão acima do estoque mínimo ✓</p>';
    } else {
      conteudo.innerHTML = `
        <p style="margin:0 0 12px;font-size:.85rem;color:var(--muted)">${criticos.length} produto(s) abaixo do mínimo — ${zerados.length} zerado(s)</p>
        <table class="history-table" style="width:100%;font-size:.85rem">
          <thead><tr><th>Produto</th><th>Saldo Atual</th><th>Mínimo</th><th>Situação</th></tr></thead>
          <tbody>
            ${criticos.slice(0, 20).map((p) => {
              const saldo  = parseFloat(p.saldo_atual || 0);
              const minimo = parseFloat(p.estoque_minimo || 0);
              const cls    = saldo <= 0 ? 'danger' : 'warning';
              const txt    = saldo <= 0 ? 'Zerado' : 'Crítico';
              return `<tr>
                <td>${escapeHtml(p.produto)}</td>
                <td>${saldo} ${escapeHtml(p.unidade || 'un.')}</td>
                <td>${minimo} ${escapeHtml(p.unidade || 'un.')}</td>
                <td><span class="status ${cls}" style="font-size:.75rem">${txt}</span></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>`;
    }
  } else {
    titulo.textContent = 'Resumo de Vendas';
    sub.textContent    = 'Visão geral do histórico atual';
    const totalVendas  = paginacao.vendas?.total || appState.vendas?.length || 0;
    const totalFat     = _resumoDashboard ? parseFloat(_resumoDashboard.faturamento_total || 0) :
      appState.vendas.reduce((s, v) => s + parseFloat(v.valor_total || 0), 0);
    const confirmadas  = appState.vendas.filter((v) => v.status === 'CONFIRMADA' || v.status === 'FATURADA').length;
    conteudo.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:16px;padding:8px 0 16px">
        <div style="text-align:center;padding:16px;background:var(--surface-strong);border-radius:8px">
          <div style="font-size:1.6rem;font-weight:700;color:var(--primary)">${totalVendas}</div>
          <div style="font-size:.8rem;color:var(--muted)">Total de vendas</div>
        </div>
        <div style="text-align:center;padding:16px;background:var(--surface-strong);border-radius:8px">
          <div style="font-size:1.2rem;font-weight:700;color:var(--success)">${formatCurrency(totalFat)}</div>
          <div style="font-size:.8rem;color:var(--muted)">Faturamento acumulado</div>
        </div>
        <div style="text-align:center;padding:16px;background:var(--surface-strong);border-radius:8px">
          <div style="font-size:1.6rem;font-weight:700">${confirmadas}</div>
          <div style="font-size:.8rem;color:var(--muted)">Confirmadas (página atual)</div>
        </div>
      </div>`;
  }
}

// ─── ESTOQUE ───────────────────────────────────────────────────────────────────

function renderizarEstoque() {
  const tbody = document.getElementById('inventoryBody');
  if (!tbody) return;
  if (!appState.produtos.length) { tbody.innerHTML = '<tr><td colspan="5" class="empty">Nenhum produto cadastrado</td></tr>'; _atualizarResumoEstoque(); return; }
  tbody.innerHTML = appState.produtos.map((p) => {
    const s = parseFloat(p.saldo_atual||0), m = parseFloat(p.estoque_minimo||0);
    const cls  = s > m*2 ? 'success' : s > m ? 'warning' : 'danger';
    const txt  = s > m*2 ? 'Normal'  : s > m ? 'Atenção' : 'Crítico';
    return `<tr>
      <td>${escapeHtml(p.produto)}</td>
      <td>${escapeHtml(p.codigo_barras||'—')}</td>
      <td>${formatCurrency(p.preco_venda)}</td>
      <td>${escapeHtml(String(s))} un.<div class="progress"><div style="width:${Math.min((s/Math.max(m*3,1))*100,100)}%"></div></div></td>
      <td><span class="status ${cls}">${txt}</span></td>
      <td><button class="btn-icon" onclick="mostrarMovimentosEstoque(${p.id_produto})" title="Histórico de movimentos">📋 Kardex</button></td>
    </tr>`;
  }).join('');
  _atualizarResumoEstoque();
}

// ─── PRODUTOS (CRUD) ───────────────────────────────────────────────────────────

function renderizarProdutosTabela() {
  const tbody = document.getElementById('produtosBody');
  if (!tbody) return;
  if (!appState.produtos.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty">Nenhum produto cadastrado</td></tr>'; return; }
  const podeEditar = ['ADMIN','SUPERVISOR','ESTOQUE','COMPRAS'].includes(currentUser?.perfil);
  tbody.innerHTML = appState.produtos.map((p) => {
    const s = parseFloat(p.saldo_atual||0), m = parseFloat(p.estoque_minimo||0);
    const cls = s > m*2 ? 'success' : s > m ? 'warning' : 'danger';
    return `<tr>
      <td>${escapeHtml(p.produto)}</td>
      <td>${escapeHtml(p.unidade||'—')}</td>
      <td>${formatCurrency(p.preco_venda)}</td>
      <td><span class="status ${cls}" style="font-size:.75rem;padding:.2rem .5rem">${escapeHtml(String(s))}</span></td>
      <td>${escapeHtml(String(p.estoque_minimo||0))}</td>
      <td>${escapeHtml(p.status||'ATIVO')}</td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        ${podeEditar ? `<button class="btn-icon" onclick="editarProduto(${p.id_produto})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirProduto(${p.id_produto})">🗑 Apagar</button>` : ''}
      </td>
    </tr>`;
  }).join('');
  const pg = paginacao.produtos;
  renderizarPaginacao('produtos', 'produtosBody',
    () => mudarPaginaProdutos(pg.page - 1),
    () => mudarPaginaProdutos(pg.page + 1)
  );
  _atualizarResumoProdutos();
}

async function cadastrarProduto(event) {
  event.preventDefault();
  await withLoading(event, async () => {
    const dados = {
      produto:        document.getElementById('descProd').value,
      unidade:        document.getElementById('undProd').value,
      preco_venda:    parseFloat(document.getElementById('precoVendaProd').value||0),
      saldo_atual:    parseFloat(document.getElementById('saldoProdCad').value||0),
      estoque_minimo: parseFloat(document.getElementById('estoqueMinimoInput').value||0),
      codigo_barras:  document.getElementById('codBarrasProd').value || null,
      id_marca:       parseInt(document.getElementById('marcaProd')?.value||0) || null,
      id_grupo:       parseInt(document.getElementById('grupoProd')?.value||0) || null,
      status:         document.getElementById('statusProdutoForm').value,
    };
    try {
      await fetchJson(`${API_BASE_URL}/api/produtos`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('Produto cadastrado com sucesso!');
      fecharModalCadastroProduto();
      await carregarProdutos();
      renderizarProdutosTabela();
      renderizarEstoque();
      renderizarSelectProdutos();
      renderizarDashboard();
    } catch (err) { showToast(err.message || 'Erro ao cadastrar produto', 'error'); }
  });
}

async function excluirProduto(id_produto) {
  const p = appState.produtos.find((x) => x.id_produto === id_produto);
  if (!(await confirmarAcao(`Excluir produto "${p ? p.produto : id_produto}"? Esta ação não pode ser desfeita.`, 'Excluir Produto'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/produtos/${id_produto}`, { method: 'DELETE' });
    showToast('Produto removido!');
    await carregarProdutos();
    renderizarProdutosTabela();
    renderizarEstoque();
    renderizarSelectProdutos();
    renderizarDashboard();
  } catch (err) { showToast(err.message || 'Erro ao remover produto', 'error'); }
}

// ─── FORNECEDORES ──────────────────────────────────────────────────────────────

function renderizarFornecedores() {
  const tbody = document.getElementById('fornecedoresBody');
  if (!tbody) return;
  if (!appState.fornecedores.length) { tbody.innerHTML = '<tr><td colspan="5" class="empty">Nenhum fornecedor cadastrado</td></tr>'; return; }
  tbody.innerHTML = appState.fornecedores.map((f) => `
    <tr>
      <td>${escapeHtml(f.fornecedor)}</td>
      <td>${escapeHtml(f.cpf_cnpj||'—')}</td>
      <td>${escapeHtml(f.telefone||'—')}</td>
      <td>${escapeHtml(f.email||'—')}</td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="editarFornecedor(${f.id_fornecedor})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirFornecedor(${f.id_fornecedor})">🗑 Apagar</button>
      </td>
    </tr>`).join('');
  const pg = paginacao.fornecedores;
  renderizarPaginacao('fornecedores', 'fornecedoresBody',
    () => mudarPaginaFornecedores(pg.page - 1),
    () => mudarPaginaFornecedores(pg.page + 1)
  );
  _atualizarResumoFornecedores();
}

async function cadastrarFornecedor(event) {
  event.preventDefault();
  const emailForn = document.getElementById('emailFornecedor').value;
  const cepForn   = document.getElementById('cepFornecedor')?.value;
  if (!validarEmail(emailForn)) { showToast('E-mail inválido', 'error'); return; }
  if (!validarCEP(cepForn))     { showToast('CEP inválido — use formato 00000-000', 'error'); return; }
  await withLoading(event, async () => {
    const dados = {
      fornecedor:  document.getElementById('nomeFornecedor').value,
      cpf_cnpj:    document.getElementById('cnpjFornecedor').value,
      telefone:    document.getElementById('telefoneFornecedor').value,
      email:       document.getElementById('emailFornecedor').value,
      logradouro:  document.getElementById('enderFornecedor')?.value || null,
      bairro:      document.getElementById('bairroFornecedor')?.value || null,
      id_cidade:   parseInt(document.getElementById('cidadeFornecedor')?.value||'0') || null,
      cep:         (document.getElementById('cepFornecedor')?.value || '').replace(/\D/g, '') || null,
      status:      'ATIVO',
    };
    try {
      await fetchJson(`${API_BASE_URL}/api/fornecedores`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('Fornecedor cadastrado com sucesso!');
      fecharModalCadastroFornecedor();
      await carregarFornecedores();
    } catch (err) { showToast(err.message || 'Erro ao cadastrar fornecedor', 'error'); }
  });
}

async function excluirFornecedor(id_fornecedor) {
  const f = appState.fornecedores.find((x) => x.id_fornecedor === id_fornecedor);
  if (!(await confirmarAcao(`Excluir fornecedor "${f ? f.fornecedor : id_fornecedor}"? Esta ação não pode ser desfeita.`, 'Excluir Fornecedor'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/fornecedores/${id_fornecedor}`, { method: 'DELETE' });
    showToast('Fornecedor removido!');
    await carregarFornecedores();
  } catch (err) { showToast(err.message || 'Erro ao remover fornecedor', 'error'); }
}

// ─── CLIENTES ──────────────────────────────────────────────────────────────────

async function abrirModalCadastroCliente() {
  await (appState.estados?.length ? Promise.resolve() : carregarAuxiliares());

  const selEstado = document.getElementById('estadoCliente');
  if (selEstado) selEstado.innerHTML = '<option value="">Selecione o estado</option>' +
    (appState.estados || []).map((e) => `<option value="${e.id_estado}">${escapeHtml(e.estado || e.uf || '')}</option>`).join('');

  const selCidade = document.getElementById('cidadeCliente');
  if (selCidade) selCidade.innerHTML = '<option value="">Selecione a cidade</option>';

  document.getElementById('modalCadastroCliente').style.display = 'flex';
}

async function renderizarSelectCidadesCliente(id_estado) {
  const el = document.getElementById('cidadeCliente');
  if (!el) return;
  if (!id_estado) { el.innerHTML = '<option value="">Selecione a cidade</option>'; return; }
  try {
    const cidades = await fetchJson(`${API_BASE_URL}/api/cidades?id_estado=${encodeURIComponent(id_estado)}`);
    el.innerHTML = '<option value="">Selecione a cidade</option>' +
      cidades.map((c) => `<option value="${c.id_cidade}">${escapeHtml(c.cidade || '')}</option>`).join('');
  } catch { el.innerHTML = '<option value="">Erro ao carregar cidades</option>'; }
}

function fecharModalCadastroCliente() {
  document.getElementById('modalCadastroCliente').style.display = 'none';
  document.getElementById('modalCadastroCliente').querySelector('form').reset();
}

function _atualizarResumoClientes() {
  const total = paginacao.clientes.total ?? (appState.clientes || []).length;
  const tEl = document.getElementById('clientesTotalCount');
  if (tEl) tEl.textContent = total;
  // ativos/inativos — contados apenas na página atual (indicativo)
  const lista    = appState.clientes || [];
  const aEl = document.getElementById('clientesAtivosCount');
  const iEl = document.getElementById('clientesInativosCount');
  if (aEl) aEl.textContent = lista.filter((c) => c.status === 'ATIVO').length + (paginacao.clientes.page > 1 ? '+' : '');
  if (iEl) iEl.textContent = lista.filter((c) => c.status !== 'ATIVO').length + (paginacao.clientes.page > 1 ? '+' : '');
}

function renderizarClientesHistory() {
  const tbody = document.getElementById('clientesBody');
  if (!tbody) return;
  if (!appState.clientes.length) { tbody.innerHTML = '<tr><td colspan="4" class="empty">Nenhum cliente cadastrado</td></tr>'; return; }
  tbody.innerHTML = appState.clientes.map((c) => `
    <tr>
      <td>${escapeHtml(String(c.id_cliente))}</td>
      <td>${escapeHtml(c.cliente)}</td>
      <td><span style="padding:.2rem .6rem;border-radius:4px;font-size:.75rem;font-weight:600;${c.status==='ATIVO'?'background:rgba(34,197,94,.15);color:#16a34a':'background:rgba(239,68,68,.15);color:#dc2626'}">${escapeHtml(c.status||'ATIVO')}</span></td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="editarCliente(${c.id_cliente})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirCliente(${c.id_cliente})">🗑 Apagar</button>
      </td>
    </tr>`).join('');
  const pg = paginacao.clientes;
  renderizarPaginacao('clientes', 'clientesBody',
    () => mudarPaginaClientes(pg.page - 1),
    () => mudarPaginaClientes(pg.page + 1)
  );
  _atualizarResumoClientes();
}

async function cadastrarCliente(event) {
  event.preventDefault();
  const docVal   = document.getElementById('cpfCnpjCliente').value;
  const emailVal = document.getElementById('emailCliente').value;
  const foneVal  = document.getElementById('foneCliente').value;
  const cepVal   = document.getElementById('cepCliente').value;
  if (docVal && !validarCpfCnpj(docVal)) { showToast('CPF ou CNPJ inválido — verifique os dígitos', 'error'); return; }
  if (!validarEmail(emailVal))   { showToast('E-mail inválido', 'error'); return; }
  if (!validarTelefone(foneVal)) { showToast('Telefone inválido — use formato (XX) XXXXX-XXXX', 'error'); return; }
  if (!validarCEP(cepVal))       { showToast('CEP inválido — use formato 00000-000', 'error'); return; }
  await withLoading(event, async () => {
    const dados = {
      cliente:        document.getElementById('nomeCliente').value,
      tipo:       document.getElementById('tipoPessoaCliente').value,
      cpf_cnpj:   docVal,
      rg_ins_est: document.getElementById('rgInscricaoCliente').value || null,
      data_nascimento:document.getElementById('dataNascimentoCliente').value || null,
      email:          emailVal || null,
      telefone:       foneVal || null,
      logradouro:     document.getElementById('enderCliente').value || null,
      numero:         document.getElementById('numeroCliente').value || null,
      bairro:         document.getElementById('bairroCliente').value || null,
      cep:            cepVal.replace(/\D/g, '') || null,
      id_cidade:      parseInt(document.getElementById('cidadeCliente').value||'0') || null,
      status:         document.getElementById('statusCliente').value,
      observacoes:    document.getElementById('observacoesCliente').value || null,
    };
    try {
      await fetchJson(`${API_BASE_URL}/api/clientes`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('Cliente cadastrado com sucesso!');
      fecharModalCadastroCliente();
      await carregarClientes();
      renderizarClientesHistory();
      renderizarSelectClientes();
    } catch (err) { showToast(err.message || 'Erro ao cadastrar cliente', 'error'); }
  });
}

// ─── MODAIS — PRODUTO ──────────────────────────────────────────────────────────

async function abrirModalCadastroProduto() {
  document.getElementById('modalCadastroProduto').style.display = 'flex';
  await _popularSelectsMarcasGrupos();
}

async function _popularSelectsMarcasGrupos() {
  try {
    const [marcas, grupos] = await Promise.all([
      fetchJson(`${API_BASE_URL}/api/marcas`),
      fetchJson(`${API_BASE_URL}/api/grupos`),
    ]);
    const selM = document.getElementById('marcaProd');
    const selG = document.getElementById('grupoProd');
    if (selM && marcas?.length) {
      const cur = selM.value;
      selM.innerHTML = '<option value="">— Selecione —</option>' +
        marcas.map((m) => `<option value="${m.id_marca}">${escapeHtml(m.marca)}</option>`).join('');
      if (cur) selM.value = cur;
    }
    if (selG && grupos?.length) {
      const cur = selG.value;
      selG.innerHTML = '<option value="">— Selecione —</option>' +
        grupos.map((g) => `<option value="${g.id_grupo}">${escapeHtml(g.grupo)}</option>`).join('');
      if (cur) selG.value = cur;
    }
  } catch { /* silencioso — campos opcionais */ }
}
function fecharModalCadastroProduto() {
  document.getElementById('modalCadastroProduto').style.display = 'none';
  document.getElementById('modalCadastroProduto').querySelector('form').reset();
}
function _atualizarResumoProdutos() {
  const lista  = appState.produtos || [];
  const total  = paginacao.produtos.total ?? lista.length;
  const elT = document.getElementById('prodTotalCount');
  if (elT) elT.textContent = total;
  // ativos/inativos — indicativo da página atual
  const ativos = lista.filter((p) => (p.status || 'ATIVO') === 'ATIVO').length;
  const inat   = lista.filter((p) => p.status === 'INATIVO').length;
  const elA = document.getElementById('prodAtivosCount');
  const elI = document.getElementById('prodInativosCount');
  if (elA) elA.textContent = ativos + (paginacao.produtos.page > 1 ? '+' : '');
  if (elI) elI.textContent = inat   + (paginacao.produtos.page > 1 ? '+' : '');
}

// ─── MODAIS — FORNECEDOR ───────────────────────────────────────────────────────

async function abrirModalCadastroFornecedor() {
  await (appState.estados?.length ? Promise.resolve() : carregarAuxiliares());

  const selEstado = document.getElementById('estadoFornecedor');
  if (selEstado) selEstado.innerHTML = '<option value="">Selecione o estado</option>' +
    (appState.estados || []).map((e) => `<option value="${e.id_estado}">${escapeHtml(e.estado || e.uf || '')}</option>`).join('');

  const selCidade = document.getElementById('cidadeFornecedor');
  if (selCidade) selCidade.innerHTML = '<option value="">Selecione a cidade</option>';

  document.getElementById('modalCadastroFornecedor').style.display = 'flex';
}

async function renderizarSelectCidadesFornecedor(id_estado) {
  const el = document.getElementById('cidadeFornecedor');
  if (!el) return;
  if (!id_estado) { el.innerHTML = '<option value="">Selecione a cidade</option>'; return; }
  try {
    const cidades = await fetchJson(`${API_BASE_URL}/api/cidades?id_estado=${encodeURIComponent(id_estado)}`);
    el.innerHTML = '<option value="">Selecione a cidade</option>' +
      cidades.map((c) => `<option value="${c.id_cidade}">${escapeHtml(c.cidade || '')}</option>`).join('');
  } catch { el.innerHTML = '<option value="">Erro ao carregar cidades</option>'; }
}
function fecharModalCadastroFornecedor() {
  document.getElementById('modalCadastroFornecedor').style.display = 'none';
  document.getElementById('modalCadastroFornecedor').querySelector('form').reset();
}
function _atualizarResumoFornecedores() {
  const lista  = appState.fornecedores || [];
  const total  = paginacao.fornecedores.total ?? lista.length;
  const ultimo = lista.length ? (lista[0].fornecedor || '—') : '—';
  const elT = document.getElementById('fornTotalCount');
  const elU = document.getElementById('fornUltimoNome');
  if (elT) elT.textContent = total;
  if (elU) elU.textContent = ultimo;
}

// ─── MODAIS — VENDA ────────────────────────────────────────────────────────────

function abrirModalNovaVenda() {
  renderizarSelectClientes();
  renderizarSelectFuncionarios();
  _popularSelectCondicoesPagamento('condicaoPagamentoVenda');
  resetItensVenda();
  document.getElementById('modalNovaVenda').style.display = 'flex';
}

async function _popularSelectCondicoesPagamento(selectId) {
  const el = document.getElementById(selectId);
  if (!el) return;
  try {
    if (!appState.condicoesPagamento || !appState.condicoesPagamento.length) {
      appState.condicoesPagamento = await fetchJson(`${API_BASE_URL}/api/condicoes-pagamento`);
    }
    el.innerHTML = '<option value="">À vista (sem parcelas)</option>' +
      appState.condicoesPagamento.map((c) =>
        `<option value="${c.id_condicao_pagamento}">${escapeHtml(c.condicao_pagamento)}</option>`
      ).join('');
  } catch (e) { console.error('Erro ao carregar condições de pagamento:', e); }
}
function fecharModalNovaVenda() {
  document.getElementById('modalNovaVenda').style.display = 'none';
  const form = document.querySelector('#modalNovaVenda form');
  if (form) form.reset();
  resetItensVenda();
}
function _atualizarResumoVendas() {
  const lista  = appState.vendas || [];
  const total  = paginacao.vendas.total ?? lista.length;
  const fat    = lista.reduce((s, v) => s + parseFloat(v.valor_total || 0), 0);
  const ultima = lista.length ? formatDate(lista[0].data_venda) : '—';
  const elT = document.getElementById('vendasTotalCount');
  const elF = document.getElementById('vendasFaturamentoTotal');
  const elU = document.getElementById('vendasUltimaData');
  if (elT) elT.textContent = total;
  if (elF) elF.textContent = formatCurrency(fat);
  if (elU) elU.textContent = ultima;
}

// ─── MODAIS — ESTOQUE ──────────────────────────────────────────────────────────

function abrirModalAjusteEstoque() {
  const sel = document.getElementById('ajusteProduto');
  if (sel) sel.innerHTML = '<option value="">Selecione um produto</option>' +
    (appState.produtos || []).map((p) =>
      `<option value="${p.id_produto}">${escapeHtml(p.produto)} (${parseFloat(p.saldo_atual||0)} un.)</option>`
    ).join('');
  document.getElementById('modalAjusteEstoque').style.display = 'flex';
}
function fecharModalAjusteEstoque() {
  document.getElementById('modalAjusteEstoque').style.display = 'none';
  document.getElementById('modalAjusteEstoque').querySelector('form').reset();
}
function _atualizarResumoEstoque() {
  const lista  = appState.produtos || [];
  const total  = paginacao.produtos.total ?? lista.length;
  // Usa dados do dashboard (totais reais) quando disponíveis
  const critico = _resumoDashboard ? parseInt(_resumoDashboard.produtos_criticos || 0)
    : lista.filter((p) => parseFloat(p.saldo_atual||0) > 0 && parseFloat(p.saldo_atual||0) < parseFloat(p.estoque_minimo||0)).length;
  const zerado  = lista.filter((p) => parseFloat(p.saldo_atual||0) <= 0).length + (paginacao.produtos.page > 1 ? 0 : 0);
  const elT = document.getElementById('estTotalCount');
  const elC = document.getElementById('estCriticoCount');
  const elZ = document.getElementById('estZeradoCount');
  if (elT) elT.textContent = total;
  if (elC) elC.textContent = critico;
  if (elZ) elZ.textContent = zerado + (paginacao.produtos.page > 1 ? '+' : '');
}

async function cadastrarAjusteEstoque(event) {
  event.preventDefault();
  const id_produto     = parseInt(document.getElementById('ajusteProduto').value || '0');
  const tipo_movimento = document.getElementById('ajusteTipoMovimento').value;
  const quantidade     = parseFloat(document.getElementById('ajusteQuantidade').value || '0');
  const custo_unitario = parseFloat(document.getElementById('ajusteCusto').value || '0') || null;
  if (!id_produto) { showToast('Selecione um produto', 'error'); return; }
  if (!quantidade || quantidade <= 0) { showToast('Quantidade deve ser maior que zero', 'error'); return; }
  await withLoading(event, async () => {
    try {
      await fetchJson(`${API_BASE_URL}/api/estoque/ajuste`, {
        method: 'POST',
        body: JSON.stringify({ id_produto, quantidade, tipo_movimento, custo_unitario }),
      });
      showToast('Ajuste de estoque registrado!');
      fecharModalAjusteEstoque();
      await carregarProdutos();
      renderizarEstoque();
      renderizarProdutosTabela();
      renderizarDashboard();
    } catch (err) { showToast(err.message || 'Erro ao registrar ajuste', 'error'); }
  });
}

// ─── MODAIS — COLABORADOR ──────────────────────────────────────────────────────

async function abrirModalCadastroColaborador() {
  // Garante que estados e cargos estejam carregados antes de abrir
  await Promise.all([
    appState.estados?.length ? Promise.resolve() : carregarAuxiliares(),
    appState.cargos?.length  ? Promise.resolve() : carregarCargos(),
  ]);

  const selCargo = document.getElementById('idCargoColab');
  if (selCargo) selCargo.innerHTML = '<option value="">Selecione um cargo</option>' +
    (appState.cargos || []).map((c) => `<option value="${c.id_cargo}">${escapeHtml(c.cargo)}</option>`).join('');

  const selEstado = document.getElementById('estadoColab');
  if (selEstado) selEstado.innerHTML = '<option value="">Selecione o estado</option>' +
    (appState.estados || []).map((e) => `<option value="${e.id_estado}">${escapeHtml(e.estado || e.uf || '')}</option>`).join('');

  const selCidade = document.getElementById('cidadeColab');
  if (selCidade) selCidade.innerHTML = '<option value="">Selecione a cidade</option>';

  document.getElementById('modalCadastroColaborador').style.display = 'flex';
}
function fecharModalCadastroColaborador() {
  document.getElementById('modalCadastroColaborador').style.display = 'none';
  document.getElementById('modalCadastroColaborador').querySelector('form').reset();
}
function _atualizarResumoColaboradores() {
  const lista  = appState.funcionarios || [];
  const total  = paginacao.funcionarios.total ?? lista.length;
  const elT = document.getElementById('colabTotalCount');
  if (elT) elT.textContent = total;
  // ativos/inativos — indicativo da página atual
  const ativos = lista.filter((f) => (f.status || 'ATIVO') === 'ATIVO').length;
  const outros = lista.filter((f) => f.status === 'AFASTADO' || f.status === 'INATIVO').length;
  const elA = document.getElementById('colabAtivosCount');
  const elI = document.getElementById('colabInativosCount');
  if (elA) elA.textContent = ativos + (paginacao.funcionarios.page > 1 ? '+' : '');
  if (elI) elI.textContent = outros + (paginacao.funcionarios.page > 1 ? '+' : '');
}

async function excluirCliente(id_cliente) {
  const c = appState.clientes.find((x) => x.id_cliente === id_cliente);
  if (!(await confirmarAcao(`Excluir cliente "${c ? c.cliente : id_cliente}"? Esta ação não pode ser desfeita.`, 'Excluir Cliente'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/clientes/${id_cliente}`, { method: 'DELETE' });
    showToast('Cliente removido!');
    await carregarClientes();
    renderizarClientesHistory();
    renderizarSelectClientes();
  } catch (err) { showToast(err.message || 'Erro ao remover cliente', 'error'); }
}

// ─── VENDAS ────────────────────────────────────────────────────────────────────

function renderizarSalesHistory() {
  const tbody = document.getElementById('historyBody');
  if (!tbody) return;
  if (!appState.vendas.length) { tbody.innerHTML = '<tr><td colspan="6" class="empty">Nenhuma venda registrada</td></tr>'; return; }
  tbody.innerHTML = appState.vendas.map((v) => {
    const statusCls = v.status === 'CONFIRMADA' || v.status === 'FATURADA' ? 'success'
      : v.status === 'CANCELADA' ? 'danger' : 'warning';
    return `<tr>
      <td>#${escapeHtml(String(v.id_venda))}</td>
      <td>${formatDate(v.data_venda)}</td>
      <td>${escapeHtml(v.cliente||'—')}</td>
      <td>${formatCurrency(v.valor_total)}</td>
      <td><span class="status ${statusCls}" style="font-size:.75rem;padding:.2rem .5rem">${escapeHtml(v.status||'—')}</span></td>
      <td><button class="btn-icon" onclick="mostrarDetalheVenda(${v.id_venda})" title="Ver itens">👁 Ver</button></td>
    </tr>`;
  }).join('');
  const pg = paginacao.vendas;
  renderizarPaginacao('vendas', 'historyBody',
    () => mudarPaginaVendas(pg.page - 1),
    () => mudarPaginaVendas(pg.page + 1)
  );
  _atualizarResumoVendas();
}

async function salvarVenda(event) {
  event.preventDefault();
  const id_cliente          = document.getElementById('cliente')?.value;
  const id_funcionario      = document.getElementById('funcionarioVenda')?.value;
  const id_condicao_pagamento = parseInt(document.getElementById('condicaoPagamentoVenda')?.value || '0') || null;
  if (!id_cliente || !id_funcionario) { showToast('Selecione o cliente e o funcionário vendedor', 'error'); return; }
  const linhas = document.querySelectorAll('#itensVenda .item-venda');
  if (!linhas.length) { showToast('Adicione ao menos um item', 'error'); return; }

  await withLoading(event, async () => {
    const itens = [];
    let valor_bruto = 0;
    for (const linha of linhas) {
      const id_produto = parseInt(linha.querySelector('.item-produto').value || '0');
      const quantidade = parseFloat(linha.querySelector('.item-qtd').value || '0');
      if (!id_produto || !quantidade) { showToast('Preencha produto e quantidade em todos os itens', 'error'); return; }
      const prod = appState.produtos.find((p) => p.id_produto === id_produto);
      const preco_unitario_aplicado = parseFloat(prod?.preco_venda || 0);
      const subtotal = quantidade * preco_unitario_aplicado;
      valor_bruto += subtotal;
      itens.push({ id_produto, quantidade, preco_unitario_aplicado, valor_desconto: 0 });
    }
    try {
      const resultado = await fetchJson(`${API_BASE_URL}/api/vendas`, {
        method: 'POST',
        body: JSON.stringify({
          venda: {
            id_cliente:           parseInt(id_cliente),
            id_funcionario:       parseInt(id_funcionario),
            id_condicao_pagamento,
            status:               'CONFIRMADA',
            valor_bruto,
            valor_desconto:       0,
            valor_frete:          0,
            valor_total:          valor_bruto,
            observacoes:          document.getElementById('observacao')?.value || null,
          },
          itens
        })
      });
      showToast(`Venda #${resultado.id_venda} registrada! ${itens.length} item(s).`);
      fecharModalNovaVenda();
      const [resumo] = await Promise.all([
        fetchJson(`${API_BASE_URL}/api/dashboard/resumo`).catch(() => null),
        carregarProdutos(), carregarVendas()
      ]);
      _resumoDashboard = resumo;
      renderizarDashboard();
      renderizarEstoque();
      renderizarProdutosTabela();
      renderizarSalesHistory();
    } catch (err) { showToast(err.message || 'Erro ao registrar venda', 'error'); }
  });
}

// ─── MODAL DE DETALHES DA VENDA ────────────────────────────────────────────────

async function mostrarDetalheVenda(id_venda) {
  const overlay = document.getElementById('modalOverlay');
  const titulo  = document.getElementById('modalTitulo');
  const conteudo= document.getElementById('modalConteudo');
  if (!overlay) return;

  titulo.textContent = `Itens da Venda #${id_venda}`;
  conteudo.innerHTML = '<p style="text-align:center;color:var(--muted)">Carregando...</p>';
  overlay.style.display = 'flex';

  try {
    const venda = await fetchJson(`${API_BASE_URL}/api/vendas/${id_venda}`);
    const itens = venda.itens || [];
    if (!itens.length) { conteudo.innerHTML = '<p>Nenhum item encontrado.</p>'; return; }
    conteudo.innerHTML = `
      <table class="history-table" style="width:100%">
        <thead>
          <tr><th>Produto</th><th>Qtd</th><th>Vlr Unit.</th><th>Desconto</th><th>Total</th></tr>
        </thead>
        <tbody>
          ${itens.map((i) => {
            const total = (parseFloat(i.quantidade||0) * parseFloat(i.preco_unitario_aplicado||0)) - parseFloat(i.valor_desconto||0);
            return `<tr>
              <td>${escapeHtml(i.produto||String(i.id_produto))}</td>
              <td>${escapeHtml(String(i.quantidade))}</td>
              <td>${formatCurrency(i.preco_unitario_aplicado)}</td>
              <td>${formatCurrency(i.valor_desconto)}</td>
              <td><strong>${formatCurrency(total)}</strong></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>`;
  } catch (err) { conteudo.innerHTML = `<p style="color:var(--danger)">Erro: ${escapeHtml(err.message)}</p>`; }
}

function fecharModal() {
  const overlay = document.getElementById('modalOverlay');
  if (overlay) overlay.style.display = 'none';
}

async function mostrarMovimentosEstoque(id_produto) {
  const prod    = appState.produtos.find((p) => p.id_produto === id_produto);
  const overlay = document.getElementById('modalOverlay');
  const titulo  = document.getElementById('modalTitulo');
  const conteudo= document.getElementById('modalConteudo');
  if (!overlay) return;
  titulo.textContent = `Kardex — ${prod ? prod.produto : 'Produto #' + id_produto}`;
  conteudo.innerHTML = '<p style="text-align:center;padding:24px;color:var(--muted)">Carregando...</p>';
  overlay.style.display = 'flex';
  try {
    const movs = await fetchJson(`${API_BASE_URL}/api/estoque/${id_produto}/movimentos`);
    if (!movs.length) {
      conteudo.innerHTML = '<p style="padding:24px;color:var(--muted)">Nenhum movimento registrado para este produto.</p>';
      return;
    }
    conteudo.innerHTML = `
      <div style="padding:0 4px 4px">
        <table class="history-table" style="width:100%;font-size:.85rem">
          <thead>
            <tr><th>Data</th><th>Tipo</th><th>Origem</th><th>Quantidade</th><th>Custo Unit.</th></tr>
          </thead>
          <tbody>
            ${movs.map((m) => {
              const cls = m.tipo_movimento === 'SAIDA' ? 'danger' : 'success';
              const qty = m.tipo_movimento === 'SAIDA' ? '−' : '+';
              return `<tr>
                <td style="white-space:nowrap">${formatDate(m.data_inclusao)}</td>
                <td><span class="status ${cls}" style="font-size:.72rem;padding:.15rem .45rem">${escapeHtml(m.tipo_movimento)}</span></td>
                <td>${escapeHtml(m.origem || '—')}</td>
                <td style="font-weight:600;color:var(--${cls === 'danger' ? 'danger' : 'success'})">${qty}${escapeHtml(String(m.quantidade))}</td>
                <td>${m.custo_unitario ? formatCurrency(m.custo_unitario) : '—'}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  } catch (err) {
    conteudo.innerHTML = `<p style="padding:16px;color:var(--danger)">Erro: ${escapeHtml(err.message)}</p>`;
  }
}

// ─── SELECTS ───────────────────────────────────────────────────────────────────

function renderizarSelectProdutos() {
  // Popula selects de itens de venda dinâmicos
  document.querySelectorAll('#itensVenda .item-produto').forEach((sel) => populateItemSelect(sel));
}

function renderizarSelectClientes() {
  const el = document.getElementById('cliente');
  if (el) el.innerHTML = '<option value="">Selecione um cliente</option>' +
    appState.clientes.map((c) => `<option value="${c.id_cliente}">${escapeHtml(c.cliente)}</option>`).join('');
}

function renderizarSelectFornecedores() {
  // Select de fornecedores (kept for compatibility)
  const el = document.getElementById('fornecedor');
  if (el) el.innerHTML = '<option value="">Selecione um fornecedor</option>' +
    appState.fornecedores.map((f) => `<option value="${f.id_fornecedor}">${escapeHtml(f.fornecedor||f.nome_fantasia||String(f.id_fornecedor))}</option>`).join('');
}

function _preencherSelectCidades(selectId, lista) {
  const el = document.getElementById(selectId);
  if (!el) return;
  el.innerHTML = '<option value="">Selecione uma cidade</option>' +
    (lista || appState.cidades).map((c) => `<option value="${c.id_cidade}">${escapeHtml(c.cidade)}</option>`).join('');
}

function renderizarSelectCidades()         { _preencherSelectCidades('cidadeFornecedor'); }
function renderizarSelectCidadesClientes() { _preencherSelectCidades('cidadeCliente');    }

function getCidadeNome(id_cidade) {
  if (!id_cidade) return '—';
  const c = appState.cidades.find((x) => String(x.id_cidade) === String(id_cidade));
  return c ? c.cidade : String(id_cidade);
}

// ─── MODAL DE EDIÇÃO ───────────────────────────────────────────────────────────

function abrirModalEdicao(titulo, campos, onSalvar) {
  editCtx = { onSalvar };
  document.getElementById('editModalTitulo').textContent = titulo;
  document.getElementById('editModalCampos').innerHTML = campos;
  document.getElementById('editModalOverlay').style.display = 'flex';
}

function fecharModalEdicao() {
  document.getElementById('editModalOverlay').style.display = 'none';
  editCtx = null;
}

async function salvarEdicao(event) {
  event.preventDefault();
  if (!editCtx) return;
  try {
    await editCtx.onSalvar();
    fecharModalEdicao();
  } catch (err) { showToast(err.message || 'Erro ao salvar', 'error'); }
}

function campoEdit(label, id, value, type = 'text', extra = '') {
  return `<div class="field"><label>${escapeHtml(label)}</label>
    <input type="${type}" id="${id}" value="${escapeHtml(String(value ?? ''))}" ${extra} /></div>`;
}
function selectEdit(label, id, options, selected) {
  const opts = options.map(([v, l]) =>
    `<option value="${escapeHtml(v)}" ${String(selected) === String(v) ? 'selected' : ''}>${escapeHtml(l)}</option>`
  ).join('');
  return `<div class="field"><label>${escapeHtml(label)}</label><select id="${id}">${opts}</select></div>`;
}

function editarProduto(id_produto) {
  const p = appState.produtos.find((x) => x.id_produto === id_produto);
  if (!p) return;
  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div style="grid-column:1/-1">${campoEdit('Descrição', 'ep_descProd', p.produto, 'text', 'required')}</div>
      ${selectEdit('Unidade', 'ep_undProd', [['UN','Unidade'],['KG','Quilograma'],['CX','Caixa'],['LT','Litro'],['MT','Metro'],['PC','Peça']], p.unidade)}
      ${campoEdit('Preço de Venda', 'ep_precoVenda', p.preco_venda, 'number')}
      ${campoEdit('Estoque Mínimo', 'ep_estoqueMin', p.estoque_minimo, 'number')}
      ${campoEdit('Cód. de Barras', 'ep_codBarras', p.codigo_barras||'')}
      ${selectEdit('Status', 'ep_status', [['ATIVO','Ativo'],['INATIVO','Inativo']], p.status)}
    </div>
    <p style="font-size:.8rem;color:var(--muted);margin-top:8px">Para ajustar o saldo em estoque use a função <strong>Ajuste de Estoque</strong>.</p>`;
  abrirModalEdicao(`Editar Produto — ${p.produto}`, campos, async () => {
    const dados = {
      produto:        document.getElementById('ep_descProd').value,
      unidade:        document.getElementById('ep_undProd').value,
      preco_venda:    parseFloat(document.getElementById('ep_precoVenda').value||0),
      estoque_minimo: parseFloat(document.getElementById('ep_estoqueMin').value||0),
      codigo_barras:  document.getElementById('ep_codBarras').value || null,
      status:         document.getElementById('ep_status').value,
    };
    await fetchJson(`${API_BASE_URL}/api/produtos/${id_produto}`, { method: 'PUT', body: JSON.stringify(dados) });
    showToast('Produto atualizado!');
    await carregarProdutos();
    renderizarProdutosTabela();
    renderizarEstoque();
    renderizarSelectProdutos();
    renderizarDashboard();
  });
}

async function editarFornecedor(id_fornecedor) {
  const f = appState.fornecedores.find((x) => x.id_fornecedor === id_fornecedor);
  if (!f) return;
  await (appState.estados?.length ? Promise.resolve() : carregarAuxiliares());
  const estadoOptsHtml = (appState.estados || []).map(e =>
    `<option value="${e.id_estado}">${escapeHtml(e.estado || e.uf || '')}</option>`
  ).join('');
  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="field" style="grid-column:1/-1"><label>Razão Social / Nome</label>
        <input type="text" id="ef_razao" value="${escapeHtml(f.fornecedor||'')}" required /></div>
      ${campoEdit('Nome Fantasia', 'ef_fantasia', f.nome_fantasia||'')}
      ${campoEdit('CNPJ / Documento', 'ef_cnpj', f.cpf_cnpj||'')}
      ${campoEdit('Telefone', 'ef_fone', f.telefone||'')}
      ${campoEdit('E-mail', 'ef_email', f.email||'', 'email')}
      ${campoEdit('Contato Responsável', 'ef_contato', f.contato_responsavel||'')}
      ${campoEdit('Endereço', 'ef_ender', f.logradouro||'')}
      ${campoEdit('Número', 'ef_numero', f.numero||'')}
      ${campoEdit('Bairro', 'ef_bairro', f.bairro||'')}
      ${campoEdit('CEP', 'ef_cep', f.cep||'', 'text', 'onblur="buscarCepGenerico(this.value,\'ef_\')"')}
      <div class="field"><label>Estado</label>
        <select id="ef_estado" onchange="renderizarSelectCidadesGenerico(this.value,'ef_cidade')">
          <option value="">Selecione o estado</option>${estadoOptsHtml}
        </select></div>
      <div class="field"><label>Cidade</label>
        <select id="ef_cidade"><option value="">Selecione a cidade</option></select></div>
      ${selectEdit('Status', 'ef_status', [['ATIVO','Ativo'],['INATIVO','Inativo']], f.status||'ATIVO')}
    </div>`;
  abrirModalEdicao(`Editar Fornecedor — ${f.fornecedor}`, campos, async () => {
    const dados = {
      fornecedor:          document.getElementById('ef_razao').value,
      nome_fantasia:       document.getElementById('ef_fantasia').value || null,
      cpf_cnpj:            document.getElementById('ef_cnpj').value,
      telefone:            document.getElementById('ef_fone').value || null,
      email:               document.getElementById('ef_email').value || null,
      contato_responsavel: document.getElementById('ef_contato').value || null,
      logradouro:          document.getElementById('ef_ender').value || null,
      numero:              document.getElementById('ef_numero').value || null,
      bairro:              document.getElementById('ef_bairro').value || null,
      cep:                 (document.getElementById('ef_cep').value || '').replace(/\D/g, '') || null,
      id_cidade:           parseInt(document.getElementById('ef_cidade').value||'0') || null,
      status:              document.getElementById('ef_status').value,
    };
    await fetchJson(`${API_BASE_URL}/api/fornecedores/${id_fornecedor}`, { method: 'PUT', body: JSON.stringify(dados) });
    showToast('Fornecedor atualizado!');
    await carregarFornecedores();
  });
  if (f.id_cidade) {
    const cidadeObj = (appState.cidades || []).find(x => String(x.id_cidade) === String(f.id_cidade));
    if (cidadeObj) {
      const selEstado = document.getElementById('ef_estado');
      if (selEstado) selEstado.value = String(cidadeObj.id_estado);
      await renderizarSelectCidadesGenerico(cidadeObj.id_estado, 'ef_cidade');
      const selCidade = document.getElementById('ef_cidade');
      if (selCidade) selCidade.value = String(f.id_cidade);
    }
  }
}

async function editarCliente(id_cliente) {
  const c = appState.clientes.find((x) => x.id_cliente === id_cliente);
  if (!c) return;
  await (appState.estados?.length ? Promise.resolve() : carregarAuxiliares());
  const estadoOptsHtml = (appState.estados || []).map(e =>
    `<option value="${e.id_estado}">${escapeHtml(e.estado || e.uf || '')}</option>`
  ).join('');
  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="field" style="grid-column:1/-1"><label>Nome / Razão Social</label>
        <input type="text" id="ec_nome" value="${escapeHtml(c.cliente||'')}" required /></div>
      ${selectEdit('Tipo', 'ec_tipo', [['FISICA','Física'],['JURIDICA','Jurídica']], c.tipo)}
      ${campoEdit('CPF/CNPJ', 'ec_cpf', c.cpf_cnpj||'')}
      ${campoEdit('RG / Insc. Estadual', 'ec_rg', c.rg_ins_est||'')}
      ${campoEdit('Data Nascimento', 'ec_nasc', c.data_nascimento ? c.data_nascimento.split('T')[0] : '', 'date')}
      ${campoEdit('E-mail', 'ec_email', c.email||'', 'email')}
      ${campoEdit('Telefone', 'ec_fone', c.telefone||'')}
      ${campoEdit('Endereço', 'ec_ender', c.logradouro||'')}
      ${campoEdit('Número', 'ec_numero', c.numero||'')}
      ${campoEdit('Bairro', 'ec_bairro', c.bairro||'')}
      ${campoEdit('CEP', 'ec_cep', c.cep||'', 'text', 'onblur="buscarCepGenerico(this.value,\'ec_\')"')}
      <div class="field"><label>Estado</label>
        <select id="ec_estado" onchange="renderizarSelectCidadesGenerico(this.value,'ec_cidade')">
          <option value="">Selecione o estado</option>${estadoOptsHtml}
        </select></div>
      <div class="field"><label>Cidade</label>
        <select id="ec_cidade"><option value="">Selecione a cidade</option></select></div>
      ${selectEdit('Status', 'ec_status', [['ATIVO','Ativo'],['INATIVO','Inativo']], c.status||'ATIVO')}
    </div>`;
  abrirModalEdicao(`Editar Cliente — ${c.cliente}`, campos, async () => {
    const dados = {
      cliente:        document.getElementById('ec_nome').value,
      tipo:       document.getElementById('ec_tipo').value,
      cpf_cnpj:   document.getElementById('ec_cpf').value,
      rg_ins_est: document.getElementById('ec_rg').value || null,
      data_nascimento:document.getElementById('ec_nasc').value || null,
      email:          document.getElementById('ec_email').value || null,
      telefone:       document.getElementById('ec_fone').value || null,
      logradouro:     document.getElementById('ec_ender').value || null,
      numero:         document.getElementById('ec_numero').value || null,
      bairro:         document.getElementById('ec_bairro').value || null,
      cep:            (document.getElementById('ec_cep').value || '').replace(/\D/g, '') || null,
      id_cidade:      parseInt(document.getElementById('ec_cidade').value||'0') || null,
      status:         document.getElementById('ec_status').value,
    };
    await fetchJson(`${API_BASE_URL}/api/clientes/${id_cliente}`, { method: 'PUT', body: JSON.stringify(dados) });
    showToast('Cliente atualizado!');
    await carregarClientes();
    renderizarClientesHistory();
    renderizarSelectClientes();
  });
  if (c.id_cidade) {
    const cidadeObj = (appState.cidades || []).find(x => String(x.id_cidade) === String(c.id_cidade));
    if (cidadeObj) {
      const selEstado = document.getElementById('ec_estado');
      if (selEstado) selEstado.value = String(cidadeObj.id_estado);
      await renderizarSelectCidadesGenerico(cidadeObj.id_estado, 'ec_cidade');
      const selCidade = document.getElementById('ec_cidade');
      if (selCidade) selCidade.value = String(c.id_cidade);
    }
  }
}

// ─── ITENS DA VENDA (multi-produto) ────────────────────────────────────────────

function populateItemSelect(sel) {
  sel.innerHTML = '<option value="">Produto…</option>' +
    appState.produtos.map((p) =>
      `<option value="${p.id_produto}">${escapeHtml(p.produto)} (${parseFloat(p.saldo_atual||0)} em estoque)</option>`
    ).join('');
}

function adicionarItemVenda() {
  const container = document.getElementById('itensVenda');
  const idx = container.children.length;
  const div = document.createElement('div');
  div.className = 'item-venda';
  div.dataset.idx = idx;
  div.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:8px';
  div.innerHTML = `<select class="item-produto" style="flex:1" required><option value="">Produto…</option></select>
    <input class="item-qtd" type="number" min="1" value="1" style="width:80px" placeholder="Qtd" required />
    <button type="button" class="btn-icon btn-danger-icon" onclick="removerItemVenda(this)" title="Remover">✕</button>`;
  populateItemSelect(div.querySelector('.item-produto'));
  container.appendChild(div);
}

function removerItemVenda(btn) {
  const container = document.getElementById('itensVenda');
  if (container.children.length <= 1) { showToast('A venda deve ter ao menos 1 item', 'warning'); return; }
  btn.closest('.item-venda').remove();
}

function resetItensVenda() {
  const container = document.getElementById('itensVenda');
  container.innerHTML = '';
  adicionarItemVenda();
}

// ─── BUSCA EM TABELA (client-side) ─────────────────────────────────────────────

function filtrarTabela(input, tbodyId) {
  const busca = input.value.toLowerCase().trim();
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  Array.from(tbody.querySelectorAll('tr')).forEach((row) => {
    row.style.display = !busca || row.textContent.toLowerCase().includes(busca) ? '' : 'none';
  });
}

// ─── INTEGRAÇÃO VIACEP ─────────────────────────────────────────────────────────

async function buscarCep(cep, tipo) {
  const cepLimpo = cep.replace(/\D/g, '');
  if (cepLimpo.length !== 8) return;

  try {
    const response = await fetch(`https://viacep.com.br/ws/${cepLimpo}/json/`);
    const data = await response.json();

    if (data.erro) {
      showToast('CEP não encontrado', 'warning');
      return;
    }

    const set = (id, val) => { const el = document.getElementById(id); if (el && val) el.value = val; };
    set(`ender${tipo}`, data.logradouro);
    set(`bairro${tipo}`, data.bairro);

    // Encontra estado pela UF
    const estado = appState.estados.find((e) =>
      (e.uf || e.sigla || '').toUpperCase() === (data.uf || '').toUpperCase()
    );
    if (!estado) return;

    if (tipo === 'Colab') {
      const selEstado = document.getElementById('estadoColab');
      if (selEstado) selEstado.value = estado.id_estado;
      await renderizarSelectCidadesColab(estado.id_estado);
    } else if (tipo === 'Cliente') {
      const selEstado = document.getElementById('estadoCliente');
      if (selEstado) selEstado.value = estado.id_estado;
      await renderizarSelectCidadesCliente(estado.id_estado);
    } else if (tipo === 'Fornecedor') {
      const selEstado = document.getElementById('estadoFornecedor');
      if (selEstado) selEstado.value = estado.id_estado;
      await renderizarSelectCidadesFornecedor(estado.id_estado);
    }

    const cidadeSelectId = `cidade${tipo}`;
    const cidadeSelect = document.getElementById(cidadeSelectId);
    if (!cidadeSelect) return;

    const nomeBuscado = (data.localidade || '').toLowerCase();
    const opt = Array.from(cidadeSelect.options).find(
      (o) => o.text.toLowerCase() === nomeBuscado
    );
    if (opt) cidadeSelect.value = opt.value;
  } catch (err) {
    console.error('Erro ao buscar CEP:', err);
  }
}

// ─── FUNCIONÁRIOS (era: colaboradores) ─────────────────────────────────────────

async function carregarFuncionarios(page) {
  try {
    if (page !== undefined) paginacao.funcionarios.page = page;
    const { page: p, limit } = paginacao.funcionarios;
    const search = document.getElementById('buscaColaborador')?.value.trim() || '';
    const params = new URLSearchParams({ page: p, limit });
    if (search) params.set('search', search);
    const res = await fetchJson(`${API_BASE_URL}/api/funcionarios?${params}`);
    appState.funcionarios = res.data;
    paginacao.funcionarios.total = res.total;
    renderizarFuncionarios();
    renderizarSelectFuncionarios();
  } catch (e) { console.error('Erro ao carregar funcionários:', e); }
}

async function mudarPaginaFuncionarios(pg) {
  await carregarFuncionarios(pg);
}

function renderizarFuncionarios() {
  const tbody = document.getElementById('colaboradoresBody');
  if (!tbody) return;
  if (!appState.funcionarios.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty">Nenhum funcionário cadastrado</td></tr>';
    return;
  }
  tbody.innerHTML = appState.funcionarios.map((f) => `
    <tr>
      <td>${escapeHtml(f.funcionario)}</td>
      <td>${escapeHtml(f.cpf_cnpj || '—')}</td>
      <td>${escapeHtml(f.nome_cargo || '—')}</td>
      <td>${escapeHtml(f.email || '—')}</td>
      <td>${escapeHtml(f.telefone || '—')}</td>
      <td>${escapeHtml(f.status || 'ATIVO')}</td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="editarFuncionario(${f.id_funcionario})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirFuncionario(${f.id_funcionario})">🗑 Apagar</button>
      </td>
    </tr>`).join('');
  const pg = paginacao.funcionarios;
  renderizarPaginacao('funcionarios', 'colaboradoresBody',
    () => mudarPaginaFuncionarios(pg.page - 1),
    () => mudarPaginaFuncionarios(pg.page + 1)
  );
  _atualizarResumoColaboradores();
}

async function editarFuncionario(id_funcionario) {
  const f = appState.funcionarios.find((x) => x.id_funcionario === id_funcionario);
  if (!f) return;
  await (appState.estados?.length ? Promise.resolve() : carregarAuxiliares());
  const cargoOpts = (appState.cargos || []).map(c => [String(c.id_cargo), c.cargo]);
  const estadoOptsHtml = (appState.estados || []).map(e =>
    `<option value="${e.id_estado}">${escapeHtml(e.estado || e.uf || '')}</option>`
  ).join('');
  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div style="grid-column:1/-1">${campoEdit('Nome Completo', 'ef2_nome', f.funcionario, 'text', 'required')}</div>
      ${campoEdit('CPF', 'ef2_doc', f.cpf_cnpj||'')}
      ${campoEdit('RG', 'ef2_rg', f.registro_geral||'')}
      ${cargoOpts.length ? selectEdit('Cargo', 'ef2_cargo', cargoOpts, String(f.id_cargo||'')) : campoEdit('Cargo (ID)', 'ef2_cargo', f.id_cargo||'', 'number')}
      ${campoEdit('Salário (R$)', 'ef2_salario', f.salario||'', 'number')}
      ${campoEdit('Data Nascimento', 'ef2_nascimento', f.data_nascimento ? f.data_nascimento.split('T')[0] : '', 'date')}
      ${campoEdit('Data Contratado', 'ef2_admissao', f.data_contratado ? f.data_contratado.split('T')[0] : '', 'date')}
      ${campoEdit('Data Demitido', 'ef2_demissao', f.data_demitido ? f.data_demitido.split('T')[0] : '', 'date')}
      ${campoEdit('E-mail', 'ef2_email', f.email||'', 'email')}
      ${campoEdit('Telefone', 'ef2_fone', f.telefone||'')}
      ${campoEdit('Endereço', 'ef2_ender', f.logradouro||'')}
      ${campoEdit('Número', 'ef2_numero', f.numero||'')}
      ${campoEdit('Bairro', 'ef2_bairro', f.bairro||'')}
      ${campoEdit('CEP', 'ef2_cep', f.cep||'', 'text', 'onblur="buscarCepGenerico(this.value,\'ef2_\')"')}
      <div class="field"><label>Estado</label>
        <select id="ef2_estado" onchange="renderizarSelectCidadesGenerico(this.value,'ef2_cidade')">
          <option value="">Selecione o estado</option>${estadoOptsHtml}
        </select></div>
      <div class="field"><label>Cidade</label>
        <select id="ef2_cidade"><option value="">Selecione a cidade</option></select></div>
      ${selectEdit('Status', 'ef2_status', [['ATIVO','Ativo'],['AFASTADO','Afastado'],['INATIVO','Inativo']], f.status||'ATIVO')}
    </div>`;
  abrirModalEdicao(`Editar Funcionário — ${f.funcionario}`, campos, async () => {
    const dados = {
      funcionario:    document.getElementById('ef2_nome').value,
      cpf_cnpj:       document.getElementById('ef2_doc').value,
      registro_geral: document.getElementById('ef2_rg').value || null,
      id_cargo:       parseInt(document.getElementById('ef2_cargo').value||'0') || undefined,
      salario:        parseFloat(document.getElementById('ef2_salario').value||'0') || null,
      data_nascimento:document.getElementById('ef2_nascimento').value || null,
      data_contratado:document.getElementById('ef2_admissao').value || null,
      data_demitido:  document.getElementById('ef2_demissao').value || null,
      email:          document.getElementById('ef2_email').value || null,
      telefone:       document.getElementById('ef2_fone').value || null,
      logradouro:     document.getElementById('ef2_ender').value || null,
      numero:         document.getElementById('ef2_numero').value || null,
      bairro:         document.getElementById('ef2_bairro').value || null,
      cep:            (document.getElementById('ef2_cep').value || '').replace(/\D/g, '') || null,
      id_cidade:      parseInt(document.getElementById('ef2_cidade').value||'0') || null,
      status:         document.getElementById('ef2_status').value,
    };
    await fetchJson(`${API_BASE_URL}/api/funcionarios/${id_funcionario}`, { method: 'PUT', body: JSON.stringify(dados) });
    showToast('Funcionário atualizado!');
    await carregarFuncionarios();
    renderizarSelectFuncionarios();
  });
  if (f.id_cidade) {
    const cidadeObj = (appState.cidades || []).find(x => String(x.id_cidade) === String(f.id_cidade));
    if (cidadeObj) {
      const selEstado = document.getElementById('ef2_estado');
      if (selEstado) selEstado.value = String(cidadeObj.id_estado);
      await renderizarSelectCidadesGenerico(cidadeObj.id_estado, 'ef2_cidade');
      const selCidade = document.getElementById('ef2_cidade');
      if (selCidade) selCidade.value = String(f.id_cidade);
    }
  }
}

async function cadastrarFuncionario(event) {
  event.preventDefault();
  const cpfVal   = document.getElementById('cpfColab').value;
  const emailVal = document.getElementById('emailColab').value;
  const cepVal   = document.getElementById('cepColab').value;
  if (cpfVal && !validarCPF(cpfVal.replace(/\D/g, ''))) { showToast('CPF inválido — verifique os dígitos', 'error'); return; }
  if (!validarEmail(emailVal)) { showToast('E-mail inválido', 'error'); return; }
  if (!validarCEP(cepVal))     { showToast('CEP inválido — use formato 00000-000', 'error'); return; }
  const idCargo = parseInt(document.getElementById('idCargoColab')?.value || '0');
  if (!idCargo) { showToast('Selecione um cargo para o funcionário', 'error'); return; }
  await withLoading(event, async () => {
    const dados = {
      funcionario:    document.getElementById('nomeColab').value,
      cpf_cnpj:       cpfVal.replace(/\D/g, ''),
      registro_geral: document.getElementById('rgColab').value || null,
      data_nascimento:document.getElementById('dataNascColab').value || null,
      sexo:           document.getElementById('sexoColab').value || null,
      id_cargo:       idCargo,
      salario:        parseFloat(document.getElementById('salarioColab').value || '0') || null,
      data_contratado:document.getElementById('admissaoColab').value || null,
      email:          emailVal || null,
      telefone:       document.getElementById('foneColab').value || null,
      logradouro:     document.getElementById('enderColab').value || null,
      numero:         document.getElementById('numColab').value || null,
      complemento:    document.getElementById('complColab').value || null,
      bairro:         document.getElementById('bairroColab').value || null,
      cep:            cepVal.replace(/\D/g, '') || null,
      id_cidade:      parseInt(document.getElementById('cidadeColab').value || '0') || null,
      status:         document.getElementById('statusColab')?.value || 'ATIVO',
    };
    try {
      await fetchJson(`${API_BASE_URL}/api/funcionarios`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('Funcionário cadastrado com sucesso!');
      fecharModalCadastroColaborador();
      await carregarFuncionarios();
    } catch (err) { showToast(err.message || 'Erro ao cadastrar funcionário', 'error'); }
  });
}

async function excluirFuncionario(id_funcionario) {
  const f = appState.funcionarios.find((x) => x.id_funcionario === id_funcionario);
  if (!(await confirmarAcao(`Excluir funcionário "${f ? f.funcionario : id_funcionario}"? Esta ação não pode ser desfeita.`, 'Excluir Funcionário'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/funcionarios/${id_funcionario}`, { method: 'DELETE' });
    showToast('Funcionário removido!');
    await carregarFuncionarios();
  } catch (err) { showToast(err.message || 'Erro ao remover funcionário', 'error'); }
}

function renderizarSelectFuncionarios() {
  // Popula select de funcionário na venda
  const elVenda = document.getElementById('funcionarioVenda');
  if (elVenda) elVenda.innerHTML = '<option value="">Selecione o vendedor</option>' +
    (appState.funcionarios || []).map((f) => `<option value="${f.id_funcionario}">${escapeHtml(f.funcionario)}</option>`).join('');
  // Popula select de funcionário na criação de usuário
  const elColab = document.getElementById('colabUsuario');
  if (elColab) elColab.innerHTML = '<option value="">Nenhum (opcional)</option>' +
    (appState.funcionarios || []).map((f) => `<option value="${f.id_funcionario}">${escapeHtml(f.funcionario)}</option>`).join('');
}

async function renderizarSelectCidadesColab(id_estado) {
  const el = document.getElementById('cidadeColab');
  if (!el) return;
  if (!id_estado) { el.innerHTML = '<option value="">Selecione um estado primeiro</option>'; return; }
  try {
    const cidades = await fetchJson(`${API_BASE_URL}/api/cidades?id_estado=${encodeURIComponent(id_estado)}`);
    el.innerHTML = '<option value="">Selecione a cidade</option>' +
      cidades.map((c) => `<option value="${c.id_cidade}">${escapeHtml(c.cidade || '')}</option>`).join('');
  } catch (e) { el.innerHTML = '<option value="">Erro ao carregar cidades</option>'; }
}

async function buscarCepGenerico(cep, prefix) {
  const cepLimpo = cep.replace(/\D/g, '');
  if (cepLimpo.length !== 8) return;
  try {
    const resp = await fetch(`https://viacep.com.br/ws/${cepLimpo}/json/`);
    const data = await resp.json();
    if (data.erro) { showToast('CEP não encontrado', 'warning'); return; }
    const set = (id, val) => { const el = document.getElementById(id); if (el && val) el.value = val; };
    set(`${prefix}ender`, data.logradouro);
    set(`${prefix}bairro`, data.bairro);
    const estado = (appState.estados || []).find(e => (e.uf || '').toUpperCase() === (data.uf || '').toUpperCase());
    if (!estado) return;
    const selEstado = document.getElementById(`${prefix}estado`);
    if (selEstado) selEstado.value = estado.id_estado;
    await renderizarSelectCidadesGenerico(estado.id_estado, `${prefix}cidade`);
    const selCidade = document.getElementById(`${prefix}cidade`);
    if (!selCidade) return;
    const nomeBuscado = (data.localidade || '').toLowerCase();
    const opt = Array.from(selCidade.options).find(o => o.text.toLowerCase() === nomeBuscado);
    if (opt) selCidade.value = opt.value;
  } catch { /* silencia erro de rede */ }
}

async function renderizarSelectCidadesGenerico(id_estado, selectId) {
  const el = document.getElementById(selectId);
  if (!el) return;
  if (!id_estado) { el.innerHTML = '<option value="">Selecione a cidade</option>'; return; }
  try {
    const cidades = await fetchJson(`${API_BASE_URL}/api/cidades?id_estado=${encodeURIComponent(id_estado)}`);
    el.innerHTML = '<option value="">Selecione a cidade</option>' +
      cidades.map((c) => `<option value="${c.id_cidade}">${escapeHtml(c.cidade || '')}</option>`).join('');
  } catch { el.innerHTML = '<option value="">Erro ao carregar cidades</option>'; }
}

// ─── USUÁRIOS ──────────────────────────────────────────────────────────────────

function abrirModalCadastroUsuario() {
  renderizarSelectFuncionarios();
  carregarPerfis();
  document.getElementById('modalCadastroUsuario').style.display = 'flex';
}

function fecharModalCadastroUsuario() {
  document.getElementById('modalCadastroUsuario').style.display = 'none';
  document.getElementById('modalCadastroUsuario').querySelector('form').reset();
}

function _atualizarResumoUsuarios(users) {
  const lista = users || [];
  const total = lista.length;
  const ativos = lista.filter((u) => u.status === 'ATIVO').length;
  const inativos = lista.filter((u) => u.status !== 'ATIVO').length;
  const elT = document.getElementById('userTotalCount');
  const elA = document.getElementById('userAtivosCount');
  const elI = document.getElementById('userInativosCount');
  if (elT) elT.textContent = total;
  if (elA) elA.textContent = ativos;
  if (elI) elI.textContent = inativos;
}

async function carregarUsuarios() {
  try {
    const users = await fetchJson(`${API_BASE_URL}/api/usuarios`);
    renderizarUsuarios(users);
  } catch (e) { console.error('Erro ao carregar usuários:', e); }
}

function renderizarUsuarios(users) {
  const tbody = document.getElementById('usuariosBody');
  if (!tbody) return;
  if (!users || !users.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty">Nenhum usuário cadastrado</td></tr>';
    _atualizarResumoUsuarios([]);
    return;
  }
  tbody.innerHTML = users.map((u) => `
    <tr>
      <td>${escapeHtml(u.login)}</td>
      <td>${escapeHtml(u.nome_funcionario || '—')}</td>
      <td>${escapeHtml(u.perfil || '—')}</td>
      <td><span style="padding:.2rem .6rem;border-radius:4px;font-size:.75rem;font-weight:600;${u.status==='ATIVO'?'background:rgba(34,197,94,.15);color:#16a34a':'background:rgba(239,68,68,.15);color:#dc2626'}">${escapeHtml(u.status||'—')}</span></td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon"
          data-id="${u.id_usuario}" data-login="${escapeHtml(u.login)}" data-perfil="${escapeHtml(u.perfil)}" data-status="${escapeHtml(u.status)}"
          onclick="editarUsuario(+this.dataset.id,this.dataset.login,this.dataset.perfil,this.dataset.status)">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon"
          data-id="${u.id_usuario}" data-login="${escapeHtml(u.login)}"
          onclick="excluirUsuario(+this.dataset.id,this.dataset.login)">🗑 Apagar</button>
      </td>
    </tr>`).join('');
  _atualizarResumoUsuarios(users);
}

async function cadastrarUsuario(event) {
  event.preventDefault();
  const senha = document.getElementById('senhaUsuario').value;
  const confirmar = document.getElementById('confirmarSenha').value;
  if (senha !== confirmar) { showToast('As senhas não conferem', 'error'); return; }
  await withLoading(event, async () => {
    const perfil = document.getElementById('perfilUsuario').value;
    if (!perfil) { showToast('Selecione um perfil de acesso', 'error'); return; }
    const dados = {
      login:         document.getElementById('loginUsuario').value,
      senha,
      perfil,
      email_login:   document.getElementById('emailUsuario').value || null,
      id_funcionario:parseInt(document.getElementById('colabUsuario').value||'0') || null,
      status:        document.getElementById('statusUsuario').value || 'ATIVO',
    };
    try {
      await fetchJson(`${API_BASE_URL}/api/usuarios`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('Usuário criado com sucesso!');
      fecharModalCadastroUsuario();
      await carregarUsuarios();
      await carregarFuncionarios();
    } catch (err) { showToast(err.message || 'Erro ao criar usuário', 'error'); }
  });
}

async function excluirUsuario(id_usuario, login) {
  if (!(await confirmarAcao(`Excluir o usuário "${login || id_usuario}"? O acesso ao sistema será revogado.`, 'Excluir Usuário'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/usuarios/${id_usuario}`, { method: 'DELETE' });
    showToast('Usuário removido!');
    await carregarUsuarios();
  } catch (err) { showToast(err.message || 'Erro ao remover usuário', 'error'); }
}

function editarUsuario(id_usuario, login, perfil, status) {
  const perfilOpts = (appState.perfis || []).length
    ? appState.perfis.map(p => [p.nome_perfil, p.nome_perfil])
    : [['ADMIN','ADMIN'],['SUPERVISOR','SUPERVISOR'],['FINANCEIRO','FINANCEIRO'],
       ['ESTOQUE','ESTOQUE'],['COMPRAS','COMPRAS'],['VENDAS','VENDAS'],['ATENDENTE','ATENDENTE']];
  const perfilAtual = perfil || '';

  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      ${campoEdit('Login', 'eu_login', login, 'text', 'required')}
      ${campoEdit('E-mail', 'eu_email', '', 'email')}
      ${selectEdit('Perfil', 'eu_perfil', perfilOpts, String(perfilAtual))}
      ${selectEdit('Status', 'eu_status', [['ATIVO','Ativo'],['INATIVO','Inativo']], status)}
      <div style="grid-column:1/-1">${campoEdit('Nova Senha (deixe em branco para manter)', 'eu_senha', '', 'password')}</div>
    </div>`;
  abrirModalEdicao(`Editar Usuário — ${login}`, campos, async () => {
    const senha = document.getElementById('eu_senha').value;
    const perfil = document.getElementById('eu_perfil').value || undefined;
    const dados = {
      login:      document.getElementById('eu_login').value,
      email_login:document.getElementById('eu_email').value || undefined,
      status:     document.getElementById('eu_status').value,
    };
    if (perfil) dados.perfil = perfil;
    if (senha) {
      if (senha.length < 6) throw new Error('A senha deve ter ao menos 6 caracteres');
      dados.senha = senha;
    }
    await fetchJson(`${API_BASE_URL}/api/usuarios/${id_usuario}`, { method: 'PUT', body: JSON.stringify(dados) });
    showToast('Usuário atualizado!');
    await carregarUsuarios();
  });
}

async function carregarPerfis() {
  const el = document.getElementById('perfilUsuario');
  if (!el) return;
  try {
    if (!appState.perfis || !appState.perfis.length) {
      appState.perfis = await fetchJson(`${API_BASE_URL}/api/perfis`);
    }
    el.innerHTML = '<option value="">Selecione um perfil</option>' +
      appState.perfis.map((p) => `<option value="${escapeHtml(p.nome_perfil)}">${escapeHtml(p.nome_perfil)}</option>`).join('');
  } catch {
    el.innerHTML = '<option value="">Erro ao carregar perfis</option>';
  }
}

// ─── CONTAS A PAGAR ────────────────────────────────────────────────────────────

async function carregarContasPagar() {
  try {
    const dados = await fetchJson(`${API_BASE_URL}/api/contas-pagar`);
    _dadosContasPagar = dados;
    _ativarFiltroCp('cpFiltroTodas');
    renderizarContasPagar(dados);
    atualizarResumoContasPagar(dados);
  } catch (e) { console.error('Erro ao carregar contas a pagar:', e); }
}

function _ativarFiltroCp(idAtivo) {
  ['cpFiltroTodas','cpFiltroAbertas','cpFiltroVencidas','cpFiltroPagas'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.style.background = id === idAtivo ? 'var(--primary)' : ''; el.style.color = id === idAtivo ? '#fff' : ''; }
  });
}

function _ativarFiltroCr(idAtivo) {
  ['crFiltroTodas','crFiltroAbertas','crFiltroVencidas','crFiltroRecebidas'].forEach(id => {
    const el = document.getElementById(id);
    if (el) { el.style.background = id === idAtivo ? 'var(--primary)' : ''; el.style.color = id === idAtivo ? '#fff' : ''; }
  });
}

function atualizarResumoContasPagar(dados) {
  // Backend retorna: status (ABERTA/PAGA), valor, vencimento, data_pagamento
  const abertas = dados.filter((p) => p.status === 'ABERTA');
  const totalAberto = abertas.reduce((s, p) => s + parseFloat(p.valor || 0), 0);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const vencidas = abertas.filter((p) => p.vencimento && new Date(p.vencimento) < hoje);
  const totalVencido = vencidas.reduce((s, p) => s + parseFloat(p.valor || 0), 0);
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set('cpTotalAberto', formatCurrency(totalAberto));
  set('cpQtdAberto',   abertas.length);
  set('cpQtdVencidas', vencidas.length);
  set('cpTotalVencido', formatCurrency(totalVencido));
}

function renderizarContasPagar(dados) {
  const tbody = document.getElementById('contasPagarBody');
  if (!tbody) return;
  if (!dados || !dados.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty">Nenhuma conta a pagar</td></tr>';
    return;
  }
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  tbody.innerHTML = dados.map((p) => {
    const venc = p.vencimento ? new Date(p.vencimento) : null;
    const vencida = venc && venc < hoje && p.status === 'ABERTA';
    const statusCls = p.status === 'PAGA' ? 'success' : vencida ? 'danger' : 'warning';
    return `<tr>
      <td title="ID interno: ${p.id_nfe}">${escapeHtml(String(p.numero_nfe || p.id_nfe || ''))}</td>
      <td>${escapeHtml(String(p.numero_parcela || 1))}</td>
      <td>${escapeHtml(p.fornecedor || '—')}</td>
      <td>${escapeHtml(p.forma_pagamento || '—')}</td>
      <td>${formatCurrency(p.valor)}</td>
      <td>${formatDate(p.vencimento)}</td>
      <td>${formatDate(p.data_pagamento)}</td>
      <td><span class="status ${statusCls}" style="font-size:.75rem">${escapeHtml(p.status||'—')}</span></td>
      <td style="white-space:nowrap">
        ${p.status !== 'PAGA'
          ? `<button class="btn btn-secondary" style="font-size:.75rem;padding:.25rem .6rem" onclick="pagarParcela(${p.id_nfe},${p.numero_parcela})">Pagar</button>`
          : '—'}
      </td>
    </tr>`;
  }).join('');
}

async function pagarParcela(id_nfe, numero_parcela) {
  if (!(await confirmarAcao('Marcar esta parcela como PAGA?', 'Confirmar Pagamento'))) return;
  const hoje = new Date().toISOString().split('T')[0];
  try {
    await fetchJson(`${API_BASE_URL}/api/contas-pagar/${id_nfe}/${numero_parcela}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'PAGA', data_pagamento: hoje })
    });
    showToast('Parcela marcada como paga!');
    await carregarContasPagar();
    filtrarContasPagar('ABERTA');
    // Atualiza dashboard
    fetchJson(`${API_BASE_URL}/api/dashboard/resumo`).then((r) => { _resumoDashboard = r; renderizarDashboard(); }).catch(() => {});
  } catch (e) { showToast(e.message || 'Erro ao registrar pagamento', 'error'); }
}

// ─── CONTAS A RECEBER ──────────────────────────────────────────────────────────

async function carregarContasReceber() {
  setTableLoading('contasReceberBody', 9);
  try {
    const dados = await fetchJson(`${API_BASE_URL}/api/contas-receber`);
    _dadosContasReceber = dados;
    _ativarFiltroCr('crFiltroTodas');
    renderizarContasReceber(dados);
  } catch (e) { showToast(e.message || 'Erro ao carregar contas a receber', 'error'); }
}

function renderizarContasReceber(dados) {
  const tbody = document.getElementById('contasReceberBody');
  if (!tbody) return;
  if (!dados || !dados.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="empty">Nenhuma conta a receber</td></tr>';
    _atualizarResumoContasReceber([]);
    return;
  }
  _atualizarResumoContasReceber(dados);
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  tbody.innerHTML = dados.map((p) => {
    const venc = p.vencimento ? new Date(p.vencimento) : null;
    const vencida = venc && venc < hoje && p.status === 'ABERTA';
    const statusCls = p.status === 'RECEBIDA' ? 'success' : vencida ? 'danger' : 'warning';
    return `<tr>
      <td>${escapeHtml(String(p.id_venda || ''))}</td>
      <td>${escapeHtml(p.cliente || '—')}</td>
      <td>${escapeHtml(String(p.numero_parcela || 1))}</td>
      <td>${escapeHtml(p.forma_pagamento || '—')}</td>
      <td>${formatCurrency(p.valor)}</td>
      <td>${formatDate(p.vencimento)}</td>
      <td>${formatDate(p.data_recebimento)}</td>
      <td><span class="status ${statusCls}" style="font-size:.75rem">${escapeHtml(p.status||'—')}</span></td>
      <td style="white-space:nowrap">
        ${p.status !== 'RECEBIDA'
          ? `<button class="btn btn-secondary" style="font-size:.75rem;padding:.25rem .6rem" onclick="receberParcela(${p.id_venda},${p.numero_parcela})">Receber</button>`
          : '—'}
      </td>
    </tr>`;
  }).join('');
}

function _atualizarResumoContasReceber(dados) {
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const abertas  = dados.filter((p) => p.status === 'ABERTA');
  const vencidas = abertas.filter((p) => p.vencimento && new Date(p.vencimento) < hoje);
  const total    = abertas.reduce((s, p) => s + parseFloat(p.valor || 0), 0);
  const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setEl('crQtdAberto',  abertas.length);
  setEl('crQtdVencidas', vencidas.length);
  setEl('crTotalAberto', formatCurrency(total));
}

async function receberParcela(id_venda, numero_parcela) {
  if (!(await confirmarAcao('Marcar esta parcela como RECEBIDA?', 'Confirmar Recebimento'))) return;
  const hoje = new Date().toISOString().split('T')[0];
  try {
    await fetchJson(`${API_BASE_URL}/api/contas-receber/${id_venda}/${numero_parcela}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'RECEBIDA', data_recebimento: hoje })
    });
    showToast('Parcela marcada como recebida!');
    await carregarContasReceber();
    filtrarContasReceber('ABERTA');
    fetchJson(`${API_BASE_URL}/api/dashboard/resumo`).then((r) => { _resumoDashboard = r; renderizarDashboard(); }).catch(() => {});
  } catch (e) { showToast(e.message || 'Erro ao registrar recebimento', 'error'); }
}

// ─── FILTROS CONTAS A PAGAR / RECEBER ─────────────────────────────────────────

let _dadosContasPagar   = [];
let _dadosContasReceber = [];

function filtrarContasPagar(filtro) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const idMap = { TODAS:'cpFiltroTodas', ABERTA:'cpFiltroAbertas', VENCIDA:'cpFiltroVencidas', PAGA:'cpFiltroPagas' };
  _ativarFiltroCp(idMap[filtro] || 'cpFiltroTodas');
  const dados = filtro === 'TODAS' ? _dadosContasPagar
    : filtro === 'VENCIDA' ? _dadosContasPagar.filter(p => p.status === 'ABERTA' && p.vencimento && new Date(p.vencimento) < hoje)
    : _dadosContasPagar.filter(p => p.status === filtro);
  renderizarContasPagar(dados);
}

function filtrarContasReceber(filtro) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const idMap = { TODAS:'crFiltroTodas', ABERTA:'crFiltroAbertas', VENCIDA:'crFiltroVencidas', RECEBIDA:'crFiltroRecebidas' };
  _ativarFiltroCr(idMap[filtro] || 'crFiltroTodas');
  const dados = filtro === 'TODAS' ? _dadosContasReceber
    : filtro === 'VENCIDA' ? _dadosContasReceber.filter(p => p.status === 'ABERTA' && p.vencimento && new Date(p.vencimento) < hoje)
    : _dadosContasReceber.filter(p => p.status === filtro);
  renderizarContasReceber(dados);
}

// ─── EXPORTAÇÃO CSV ────────────────────────────────────────────────────────────

async function exportarCSV(url, filename) {
  try {
    const response = await fetch(url, { headers: { ...getAuthHeaders() } });
    if (!response.ok) { showToast('Erro ao exportar. Verifique suas permissões.', 'error'); return; }
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
    showToast(`${filename} exportado!`);
  } catch (e) { showToast('Erro ao exportar arquivo', 'error'); }
}

function exportarClientes() { exportarCSV(`${API_BASE_URL}/api/clientes/export.csv`, 'clientes.csv'); }
function exportarVendas()   { exportarCSV(`${API_BASE_URL}/api/vendas/export.csv`,   'vendas.csv');   }
function exportarLogs()     { exportarCSV(`${API_BASE_URL}/api/logs/export.csv`,      'logs.csv');     }

// ─── LOGS ──────────────────────────────────────────────────────────────────────

const logsState       = { offset: 0, limit: 50, total: 0 };
const atividadesState = { offset: 0, limit: 30, total: 0 };
let _logDebounceTimer = null;
function atualizarAbaLogs() { carregarAtividades(); }

function abrirLogsTecnicosNovaGuia() {
  window.open(kanekoResolveRoot('pages/logs-tecnico.html'), '_blank', 'noopener');
}

function abrirBancoDadosNovaGuia() {
  window.open(kanekoResolveRoot('pages/banco-dados.html'), '_blank', 'noopener');
}

async function carregarAtividades(offsetOverride) {
  if (offsetOverride !== undefined) atividadesState.offset = offsetOverride;
  const params = new URLSearchParams({ limit: atividadesState.limit, offset: atividadesState.offset });
  const lista = document.getElementById('atividadesLista');
  if (lista) lista.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-muted)">Carregando...</div>';
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/logs/atividades?${params}`);
    atividadesState.total = res.total;
    renderizarAtividades(res.data);
    renderizarPaginacaoAtividades();
  } catch (e) {
    if (lista) lista.innerHTML = '<div style="text-align:center;padding:40px;color:var(--danger)">Erro ao carregar atividades</div>';
  }
}

function _iconeAtividade(tipo, metodo, statusCode) {
  if (tipo === 'AUTH')     return statusCode >= 400 ? '&#9888;' : '&#128272;';
  if (tipo === 'ERRO')     return '&#10060;';
  if (metodo === 'POST')   return '&#43;';
  if (metodo === 'PUT')    return '&#9998;';
  if (metodo === 'DELETE') return '&#128465;';
  return '&#128203;';
}

function _traduzirAcao(tipo, metodo, rota, statusCode, usuario, mensagem) {
  const quem = usuario ? ` por <strong>${escapeHtml(usuario)}</strong>` : '';
  const rotaBase = (rota || '').replace(/\/\d+/g, '/:id').replace(/\?.*/,'').replace(/\/export\.csv$/, '');

  if (tipo === 'AUTH') {
    if (statusCode >= 400 || (mensagem && /falha|inv[aá]lid/i.test(mensagem)))
      return `Tentativa de login falhou${quem}`;
    return `Login realizado${quem}`;
  }

  if (tipo === 'ERRO') {
    return `Erro ${statusCode || ''} em <code style="font-size:.8rem">${escapeHtml(rota || '?')}</code>${quem}`;
  }

  const entMap = {
    '/api/clientes':      ['um cliente',       'cliente'],
    '/api/fornecedores':  ['um fornecedor',    'fornecedor'],
    '/api/produtos':      ['um produto',       'produto'],
    '/api/funcionarios':  ['um funcionário',   'funcionário'],
    '/api/usuarios':      ['um usuário',       'usuário'],
    '/api/vendas':        ['uma venda',        'venda'],
    '/api/contas-pagar':  ['uma conta a pagar','conta a pagar'],
  };
  const key = rotaBase.replace('/:id', '');
  const [artigo, entidade] = entMap[key] || [null, rotaBase];

  if (metodo === 'POST')   return `Cadastrou ${artigo || escapeHtml(rotaBase)}${quem}`;
  if (metodo === 'PUT')    return `Atualizou <strong>${entidade || escapeHtml(rotaBase)}</strong>${quem}`;
  if (metodo === 'DELETE') return `Removeu <strong>${entidade || escapeHtml(rotaBase)}</strong>${quem}`;
  return `${escapeHtml(metodo || '')} ${escapeHtml(rota || '')}${quem}`;
}

function renderizarAtividades(atividades) {
  const lista = document.getElementById('atividadesLista');
  if (!lista) return;
  if (!atividades || !atividades.length) {
    lista.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-muted)">Nenhuma atividade registrada</div>';
    return;
  }
  lista.innerHTML = atividades.map(a => {
    // Backend retorna data_inclusao (não criado_em) e status_code (não statusCode)
    const dt = new Date(a.data_inclusao);
    const dataHora = isNaN(dt) ? escapeHtml(a.data_inclusao) :
      dt.toLocaleDateString('pt-BR') + ' às ' + dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const icone = _iconeAtividade(a.tipo, a.metodo, a.status_code);
    const acao  = _traduzirAcao(a.tipo, a.metodo, a.rota, a.status_code, a.usuario, a.mensagem);
    const statusCls = a.status_code >= 500 ? 'danger' : a.status_code >= 400 ? 'warning' : a.status_code >= 200 ? 'success' : '';
    return `<div style="display:flex;align-items:flex-start;gap:12px;padding:10px 4px;border-bottom:1px solid var(--border)">
      <span style="font-size:1.2rem;min-width:26px;text-align:center;line-height:1.3">${icone}</span>
      <div style="flex:1;min-width:0">
        <div style="font-size:.9rem;line-height:1.5">${acao}</div>
        <div style="font-size:.75rem;color:var(--text-muted);margin-top:2px">${escapeHtml(dataHora)}${a.ip ? ' &middot; ' + escapeHtml(a.ip) : ''}</div>
      </div>
      ${a.status_code ? `<span class="status ${statusCls}" style="font-size:.7rem;padding:.15rem .4rem;white-space:nowrap;align-self:center">${a.status_code}</span>` : ''}
    </div>`;
  }).join('');
}

function renderizarPaginacaoAtividades() {
  const container = document.getElementById('atividadesPaginacao');
  if (!container) return;
  const { offset, limit, total } = atividadesState;
  const pagAtual  = Math.floor(offset / limit) + 1;
  const totalPags = Math.ceil(total / limit) || 1;
  if (totalPags <= 1) { container.innerHTML = ''; return; }
  const start = Math.max(1, pagAtual - 2);
  const end   = Math.min(totalPags, pagAtual + 2);
  const numBtns = Array.from({ length: end - start + 1 }, (_, i) => {
    const pg  = start + i;
    const off = (pg - 1) * limit;
    const active = pg === pagAtual ? 'background:var(--primary);color:#fff;' : '';
    return `<button class="btn btn-secondary" style="min-width:36px;${active}" onclick="carregarAtividades(${off})">${pg}</button>`;
  }).join('');
  container.innerHTML = `
    <button class="btn btn-secondary" onclick="carregarAtividades(${offset - limit})" ${offset <= 0 ? 'disabled' : ''}>&#8592;</button>
    ${numBtns}
    <button class="btn btn-secondary" onclick="carregarAtividades(${offset + limit})" ${offset + limit >= total ? 'disabled' : ''}>&#8594;</button>
    <span style="font-size:.8rem;color:var(--text-muted);margin-left:4px">de ${totalPags} pág.</span>`;
}

function debounceCarregarLogs() {
  clearTimeout(_logDebounceTimer);
  _logDebounceTimer = setTimeout(() => { logsState.offset = 0; carregarLogs(); }, 350);
}

async function carregarLogs(offsetOverride) {
  if (offsetOverride !== undefined) logsState.offset = offsetOverride;
  const btnLimpar = document.getElementById('btnLimparLogs');
  if (btnLimpar) btnLimpar.style.display = currentUser?.perfil === 'ADMIN' ? '' : 'none';
  const tipo   = document.getElementById('filtroTipoLog')?.value  || 'TODOS';
  const nivel  = document.getElementById('filtroNivelLog')?.value || 'TODOS';
  const search = document.getElementById('buscaLog')?.value.trim() || '';
  const params = new URLSearchParams({ limit: logsState.limit, offset: logsState.offset });
  if (tipo   !== 'TODOS') params.set('tipo',   tipo);
  if (nivel  !== 'TODOS') params.set('nivel',  nivel);
  if (search)             params.set('search', search);

  try {
    const res = await fetchJson(`${API_BASE_URL}/api/logs?${params}`);
    logsState.total = res.total;
    renderizarLogs(res.data);
    renderizarPaginacaoLogs();
    const el = document.getElementById('logTotal');
    if (el) el.textContent = `${res.total} registro${res.total !== 1 ? 's' : ''}`;
  } catch (e) {
    const tbody = document.getElementById('logsBody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="10" class="empty">${escapeHtml(e.message || 'Erro ao carregar logs')}</td></tr>`;
  }
}

function renderizarLogs(logs) {
  const tbody = document.getElementById('logsBody');
  if (!tbody) return;
  if (!logs || !logs.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="empty">Nenhum log encontrado</td></tr>';
    return;
  }

  const tipoClasse  = { ACESSO: 'success', AUTH: 'info', AVISO: 'warning', ERRO: 'danger' };
  const nivelClasse = { INFO: 'success', WARN: 'warning', ERROR: 'danger' };

  tbody.innerHTML = logs.map((l) => {
    // Backend retorna data_inclusao e status_code
    const dt = new Date(l.data_inclusao);
    const dataHora = isNaN(dt) ? escapeHtml(l.data_inclusao) :
      dt.toLocaleDateString('pt-BR') + ' ' + dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const statusCls = l.status_code >= 500 ? 'danger' : l.status_code >= 400 ? 'warning' : l.status_code >= 200 ? 'success' : '';
    return `<tr>
      <td style="white-space:nowrap;font-size:.75rem">${dataHora}</td>
      <td><span class="status ${tipoClasse[l.tipo] || ''}" style="font-size:.7rem;padding:.15rem .4rem">${escapeHtml(l.tipo)}</span></td>
      <td><span class="status ${nivelClasse[l.nivel] || ''}" style="font-size:.7rem;padding:.15rem .4rem">${escapeHtml(l.nivel)}</span></td>
      <td style="font-weight:600;font-size:.75rem">${escapeHtml(l.metodo || '—')}</td>
      <td style="font-family:monospace;font-size:.75rem;word-break:break-all">${escapeHtml(l.rota || '—')}</td>
      <td><span class="status ${statusCls}" style="font-size:.7rem;padding:.15rem .4rem">${l.status_code ?? '—'}</span></td>
      <td style="font-size:.75rem;white-space:nowrap">${l.duracao_ms != null ? l.duracao_ms + ' ms' : '—'}</td>
      <td style="font-size:.75rem">${escapeHtml(l.usuario || '—')}</td>
      <td style="font-size:.75rem;font-family:monospace">${escapeHtml(l.ip || '—')}</td>
      <td style="font-size:.75rem;max-width:220px;word-break:break-word">${escapeHtml(l.mensagem || '—')}</td>
    </tr>`;
  }).join('');
}

function renderizarPaginacaoLogs() {
  const container = document.getElementById('logsPaginacao');
  if (!container) return;
  const { offset, limit, total } = logsState;
  const pagAtual  = Math.floor(offset / limit) + 1;
  const totalPags = Math.ceil(total / limit) || 1;

  const start = Math.max(1, pagAtual - 2);
  const end   = Math.min(totalPags, start + 4);
  const numBtns = Array.from({ length: end - start + 1 }, (_, i) => {
    const pg = start + i;
    const off = (pg - 1) * limit;
    const active = pg === pagAtual ? 'background:var(--primary);color:#fff;' : '';
    return `<button class="btn btn-secondary" style="min-width:36px;${active}" onclick="carregarLogs(${off})">${pg}</button>`;
  }).join('');

  container.innerHTML = `
    <button class="btn btn-secondary" onclick="carregarLogs(${offset - limit})" ${offset <= 0 ? 'disabled' : ''}>&#8592;</button>
    ${numBtns}
    <button class="btn btn-secondary" onclick="carregarLogs(${offset + limit})" ${offset + limit >= total ? 'disabled' : ''}>&#8594;</button>
    <span style="font-size:.8rem;color:var(--text-muted);margin-left:4px">de ${totalPags} pág.</span>`;
}

async function limparLogs() {
  if (!(await confirmarAcao('Apagar TODOS os logs permanentemente? Esta ação não pode ser desfeita.', 'Limpar Logs'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/logs`, { method: 'DELETE' });
    showToast('Logs apagados!');
    logsState.offset = 0;
    await carregarLogs();
  } catch (e) { showToast(e.message || 'Erro ao limpar logs', 'error'); }
}

// ─── TOAST ─────────────────────────────────────────────────────────────────────

function showToast(message, type = 'success') {
  /* empilha toasts: move os existentes para cima */
  document.querySelectorAll('.toast.show').forEach((t) => {
    t.style.bottom = (parseInt(t.style.bottom || '22') + 60) + 'px';
  });
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.style.bottom = '22px';
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.classList.add('show'), 10);
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, 3800);
}

function confirmarAcao(mensagem, titulo = 'Confirmar') {
  return new Promise((resolve) => {
    const modal  = document.getElementById('modalConfirmar');
    const msgEl  = document.getElementById('modalConfirmarMsg');
    const titEl  = document.getElementById('modalConfirmarTitulo');
    const simBtn = document.getElementById('modalConfirmarSim');
    const naoBtn = document.getElementById('modalConfirmarNao');
    if (!modal) { resolve(window.confirm(mensagem)); return; }
    titEl.textContent = titulo;
    msgEl.textContent = mensagem;
    modal.style.display = 'flex';
    const fechar = (result) => {
      modal.style.display = 'none';
      simBtn.onclick = null;
      naoBtn.onclick = null;
      resolve(result);
    };
    simBtn.onclick = () => fechar(true);
    naoBtn.onclick = () => fechar(false);
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORTAÇÃO PDF
// ═══════════════════════════════════════════════════════════════════════════════

function exportarPDF(titulo, tbodyId, colunas) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  const rows = Array.from(tbody.querySelectorAll('tr:not(.skeleton-row)'));
  if (!rows.length) { showToast('Nenhum dado para exportar', 'warning'); return; }

  const header = `<tr>${colunas.map(c => `<th>${c}</th>`).join('')}</tr>`;
  const body = rows.map(r => {
    const cells = Array.from(r.querySelectorAll('td'));
    const htmlCells = cells.slice(0, colunas.length).map(td => {
      const text = td.innerText.trim().replace(/\n+/g, ' ');
      return `<td>${text}</td>`;
    });
    return `<tr>${htmlCells.join('')}</tr>`;
  }).join('');

  const now = new Date().toLocaleString('pt-BR');
  const empresa = 'RQShop';

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
<title>${titulo} — ${empresa}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: Arial, sans-serif; font-size: 11px; color: #111; padding: 20px; }
  h1 { font-size: 16px; margin-bottom: 4px; }
  .sub { font-size: 10px; color: #666; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #c41a1a; color: #fff; padding: 6px 8px; text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; }
  td { padding: 5px 8px; border-bottom: 1px solid #e5e5e5; vertical-align: top; }
  tr:nth-child(even) td { background: #f9f9f9; }
  .footer { margin-top: 12px; font-size: 9px; color: #999; }
  @page { margin: 1.5cm; }
</style></head>
<body>
<h1>${empresa} — ${titulo}</h1>
<div class="sub">Emitido em ${now}</div>
<table><thead>${header}</thead><tbody>${body}</tbody></table>
<div class="footer">${empresa} &middot; Relatório gerado automaticamente &middot; ${now}</div>
<script>window.onload = function(){ window.print(); setTimeout(function(){ window.close(); }, 500); }<\/script>
</body></html>`;

  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) { showToast('Permita pop-ups para exportar PDF', 'warning'); return; }
  win.document.write(html);
  win.document.close();
}

function exportarEstoqueCritico() {
  const criticos = appState.produtos.filter(p => {
    const s = parseFloat(p.saldo_atual || 0), m = parseFloat(p.estoque_minimo || 0);
    return s <= m;
  });
  if (!criticos.length) { showToast('Nenhum produto em situação crítica', 'info'); return; }

  const now = new Date().toLocaleString('pt-BR');
  const colunas = ['Produto', 'Unidade', 'Preço', 'Saldo', 'Mínimo', 'Situação'];
  const header = `<tr>${colunas.map(c => `<th>${c}</th>`).join('')}</tr>`;
  const body = criticos.map(p => {
    const s = parseFloat(p.saldo_atual || 0), m = parseFloat(p.estoque_minimo || 0);
    const sit = s <= 0 ? 'SEM ESTOQUE' : 'CRÍTICO';
    const cor = s <= 0 ? '#c41a1a' : '#b45309';
    return `<tr>
      <td>${escapeHtml(p.produto)}</td>
      <td>${escapeHtml(p.unidade || '—')}</td>
      <td>${formatCurrency(p.preco_venda)}</td>
      <td style="font-weight:700;color:${cor}">${s}</td>
      <td>${m}</td>
      <td style="font-weight:700;color:${cor}">${sit}</td>
    </tr>`;
  }).join('');

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">
<title>Estoque Crítico — RQShop</title>
<style>
  * { margin:0;padding:0;box-sizing:border-box }
  body { font-family:Arial,sans-serif;font-size:11px;color:#111;padding:20px }
  h1 { font-size:16px;margin-bottom:4px }
  .sub { font-size:10px;color:#666;margin-bottom:14px }
  .alert { background:#fef2f2;border:1px solid #fca5a5;padding:8px 12px;border-radius:6px;margin-bottom:14px;font-size:10px;color:#991b1b }
  table { width:100%;border-collapse:collapse }
  th { background:#c41a1a;color:#fff;padding:6px 8px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.04em }
  td { padding:5px 8px;border-bottom:1px solid #e5e5e5;vertical-align:top }
  tr:nth-child(even) td { background:#fef9f9 }
  .footer { margin-top:12px;font-size:9px;color:#999 }
  @page { margin:1.5cm }
</style></head>
<body>
<h1>RQShop — Relatório de Estoque Crítico</h1>
<div class="sub">Emitido em ${now}</div>
<div class="alert">⚠ ${criticos.length} produto(s) abaixo do estoque mínimo ou zerados. Providencie reposição.</div>
<table><thead>${header}</thead><tbody>${body}</tbody></table>
<div class="footer">RQShop &middot; Relatório gerado automaticamente &middot; ${now}</div>
<script>window.onload=function(){window.print();setTimeout(function(){window.close()},500)}<\/script>
</body></html>`;

  const win = window.open('', '_blank', 'width=900,height=700');
  if (!win) { showToast('Permita pop-ups para exportar PDF', 'warning'); return; }
  win.document.write(html);
  win.document.close();
}

// ═══════════════════════════════════════════════════════════════════════════════
// NOTIFICAÇÕES INTERNAS
// ═══════════════════════════════════════════════════════════════════════════════

let _notifPollTimer = null;

async function carregarContagemNotificacoes() {
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/notificacoes/nao-lidas`);
    const badge = document.getElementById('notifBadge');
    if (!badge) return;
    if (res.total > 0) {
      badge.textContent = res.total > 99 ? '99+' : res.total;
      badge.style.display = 'flex';
    } else {
      badge.style.display = 'none';
    }
  } catch { /* silencioso */ }
}

async function toggleNotificacoes() {
  const panel = document.getElementById('notifDropdown');
  if (panel) {
    panel.remove();
    return;
  }

  const btn = document.querySelector('[onclick="toggleNotificacoes()"]');
  const wrap = btn?.closest('.topbar-icon-btn')?.parentElement || document.body;

  const dropdown = document.createElement('div');
  dropdown.id = 'notifDropdown';
  dropdown.className = 'notif-dropdown';
  dropdown.innerHTML = `<div class="notif-dropdown-header">
    <span>Notificações</span>
    <button class="btn btn-secondary" style="font-size:.72rem;padding:2px 8px" onclick="marcarTodasLidas()">Marcar todas</button>
  </div>
  <div id="notifLista" style="max-height:340px;overflow-y:auto">
    <div style="text-align:center;padding:30px;color:var(--muted)">Carregando...</div>
  </div>`;

  if (btn) {
    const rect = btn.getBoundingClientRect();
    dropdown.style.position = 'fixed';
    dropdown.style.top = (rect.bottom + 8) + 'px';
    dropdown.style.right = (window.innerWidth - rect.right) + 'px';
  }

  document.body.appendChild(dropdown);
  document.addEventListener('click', _fecharNotifFora, { once: true });

  await _carregarListaNotificacoes();
}

function _fecharNotifFora(e) {
  const d = document.getElementById('notifDropdown');
  if (d && !d.contains(e.target)) d.remove();
}

async function _carregarListaNotificacoes() {
  const lista = document.getElementById('notifLista');
  if (!lista) return;
  try {
    const data = await fetchJson(`${API_BASE_URL}/api/notificacoes`);

    // Também mostra alertas de estoque crítico baseados em appState
    const criticos = (appState.produtos || []).filter(p =>
      parseFloat(p.saldo_atual) <= parseFloat(p.estoque_minimo || 0)
    );

    if (!data.length && !criticos.length) {
      lista.innerHTML = '<div style="text-align:center;padding:30px;color:var(--muted)">Nenhuma notificação</div>';
      return;
    }

    const stockAlerts = criticos.slice(0, 5).map(p => ({
      id: null, tipo: 'ESTOQUE', lida: 0,
      titulo: 'Estoque crítico',
      mensagem: `${p.produto}: ${p.saldo_atual} unid. (mín: ${p.estoque_minimo})`,
      criado_em: null,
    }));

    const all = [...stockAlerts, ...data];

    lista.innerHTML = all.map(n => `
      <div class="notif-item ${n.lida ? 'notif-lida' : ''}" data-id="${n.id || ''}">
        <span class="notif-tipo notif-tipo-${(n.tipo || 'SISTEMA').toLowerCase()}">${_notifEmoji(n.tipo)}</span>
        <div class="notif-content">
          <div class="notif-titulo">${escapeHtml(n.titulo)}</div>
          ${n.mensagem ? `<div class="notif-msg">${escapeHtml(n.mensagem)}</div>` : ''}
          ${n.criado_em ? `<div class="notif-time">${new Date(n.criado_em).toLocaleString('pt-BR', { dateStyle:'short', timeStyle:'short' })}</div>` : ''}
        </div>
        ${n.id && !n.lida ? `<button class="notif-ler-btn" title="Marcar como lida" onclick="marcarNotifLida(${n.id},this)">✓</button>` : ''}
      </div>
    `).join('');

    await carregarContagemNotificacoes();
  } catch (e) {
    if (lista) lista.innerHTML = `<div style="text-align:center;padding:20px;color:var(--muted)">${escapeHtml(e.message)}</div>`;
  }
}

function _notifEmoji(tipo) {
  const m = { ESTOQUE: '📦', FINANCEIRO: '💰', SISTEMA: '⚙️', VENDA: '🧾' };
  return m[tipo] || '🔔';
}

async function marcarNotifLida(id, btn) {
  try {
    await fetchJson(`${API_BASE_URL}/api/notificacoes/${id}/lida`, { method: 'PUT' });
    const item = btn?.closest('.notif-item');
    if (item) { item.classList.add('notif-lida'); btn.remove(); }
    await carregarContagemNotificacoes();
  } catch (e) { showToast(e.message, 'error'); }
}

async function marcarTodasLidas() {
  try {
    await fetchJson(`${API_BASE_URL}/api/notificacoes/lidas-todas`, { method: 'PUT' });
    document.querySelectorAll('.notif-item').forEach(i => i.classList.add('notif-lida'));
    document.querySelectorAll('.notif-ler-btn').forEach(b => b.remove());
    await carregarContagemNotificacoes();
  } catch (e) { showToast(e.message, 'error'); }
}

function iniciarPollingNotificacoes() {
  carregarContagemNotificacoes();
  clearInterval(_notifPollTimer);
  _notifPollTimer = setInterval(carregarContagemNotificacoes, 120_000);
}

// ═══════════════════════════════════════════════════════════════════════════════
// METAS / KPIs
// ═══════════════════════════════════════════════════════════════════════════════

async function carregarMetas() {
  const container = document.getElementById('metasContainer');
  if (!container) return;
  container.innerHTML = '<div style="text-align:center;padding:30px;color:var(--muted)">Carregando...</div>';
  try {
    const metas = await fetchJson(`${API_BASE_URL}/api/metas`);
    if (!metas.length) {
      const podeAdicionar = ['ADMIN','SUPERVISOR'].includes(currentUser?.perfil);
      container.innerHTML = `<div style="text-align:center;padding:40px;color:var(--muted)">
        ${podeAdicionar ? 'Nenhuma meta cadastrada. Clique em <strong>+ Nova Meta</strong> para começar.' : 'Nenhuma meta cadastrada.'}
      </div>`;
      return;
    }
    renderizarMetas(metas);
  } catch (e) {
    if (container) container.innerHTML = `<div style="text-align:center;padding:30px;color:var(--danger)">${escapeHtml(e.message)}</div>`;
  }
}

function renderizarMetas(metas) {
  const container = document.getElementById('metasContainer');
  if (!container) return;
  const tipoLabel = { FATURAMENTO: 'Faturamento (R$)', VENDAS: 'Nº de Vendas', CLIENTES_NOVOS: 'Clientes Novos', ESTOQUE: 'Produtos em Estoque OK' };
  const tipoEmoji = { FATURAMENTO: '💰', VENDAS: '🧾', CLIENTES_NOVOS: '👥', ESTOQUE: '📦' };
  const podeEditar = ['ADMIN','SUPERVISOR'].includes(currentUser?.perfil);
  const podeExcluir = currentUser?.perfil === 'ADMIN';

  container.innerHTML = metas.map(m => {
    const pct = m.percentual ?? 0;
    const atingida = pct >= 100;
    const fmt = m.tipo === 'FATURAMENTO'
      ? (v) => 'R$ ' + parseFloat(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 })
      : (v) => parseFloat(v).toLocaleString('pt-BR');
    const inicio = m.periodo_inicio ? new Date(m.periodo_inicio + 'T00:00:00').toLocaleDateString('pt-BR') : '—';
    const fim    = m.periodo_fim    ? new Date(m.periodo_fim    + 'T00:00:00').toLocaleDateString('pt-BR') : '—';
    return `
      <div class="kpi-card ${atingida ? 'kpi-atingida' : ''}">
        <div class="kpi-header">
          <span class="kpi-emoji">${tipoEmoji[m.tipo] || '🎯'}</span>
          <div class="kpi-info">
            <div class="kpi-titulo">${escapeHtml(m.titulo)}</div>
            <div class="kpi-subtitulo">${tipoLabel[m.tipo] || m.tipo} &middot; ${inicio} a ${fim}</div>
          </div>
          <div class="kpi-pct ${atingida ? 'kpi-pct-ok' : ''}">${pct}%</div>
        </div>
        <div class="kpi-progress-track">
          <div class="kpi-progress-bar ${atingida ? 'kpi-bar-ok' : ''}" style="width:${Math.min(pct,100)}%"></div>
        </div>
        <div class="kpi-valores">
          <span>${fmt(m.valor_atual)} realizado</span>
          <span>${fmt(m.valor_meta)} meta</span>
        </div>
        ${podeEditar || podeExcluir ? `<div class="kpi-actions">
          ${podeEditar ? `<button class="btn btn-secondary" style="font-size:.76rem;padding:3px 10px" onclick='editarMeta(${JSON.stringify(m)})'>Editar</button>` : ''}
          ${podeExcluir ? `<button class="btn btn-secondary" style="font-size:.76rem;padding:3px 10px;color:var(--danger)" onclick="excluirMeta(${m.id_meta})">Excluir</button>` : ''}
        </div>` : ''}
      </div>`;
  }).join('');
}

function abrirModalMeta(meta = null) {
  document.getElementById('modalMeta').style.display = 'flex';
  document.getElementById('modalMetaTitulo').textContent = meta ? 'Editar Meta' : 'Nova Meta';
  document.getElementById('btnSalvarMeta').textContent = meta ? 'Salvar Alterações' : 'Salvar';
  document.getElementById('metaTitulo').value  = meta?.titulo || '';
  document.getElementById('metaTipo').value    = meta?.tipo   || 'FATURAMENTO';
  document.getElementById('metaValor').value   = meta?.valor_meta || '';
  document.getElementById('metaInicio').value  = meta?.periodo_inicio?.split('T')[0] || '';
  document.getElementById('metaFim').value     = meta?.periodo_fim?.split('T')[0]    || '';
  document.getElementById('metaId').value      = meta?.id_meta || '';
}

function editarMeta(meta) { abrirModalMeta(meta); }

function fecharModalMeta() {
  document.getElementById('modalMeta').style.display = 'none';
}

async function salvarMeta(event) {
  event.preventDefault();
  const id     = document.getElementById('metaId').value;
  const body   = {
    titulo:         document.getElementById('metaTitulo').value.trim(),
    tipo:           document.getElementById('metaTipo').value,
    valor_meta:     parseFloat(document.getElementById('metaValor').value),
    periodo_inicio: document.getElementById('metaInicio').value,
    periodo_fim:    document.getElementById('metaFim').value,
  };
  try {
    if (id) {
      await fetchJson(`${API_BASE_URL}/api/metas/${id}`, { method: 'PUT', body: JSON.stringify(body) });
      showToast('Meta atualizada!');
    } else {
      await fetchJson(`${API_BASE_URL}/api/metas`, { method: 'POST', body: JSON.stringify(body) });
      showToast('Meta criada!');
    }
    fecharModalMeta();
    carregarMetas();
  } catch (e) { showToast(e.message, 'error'); }
}

async function excluirMeta(id) {
  if (!(await confirmarAcao('Excluir esta meta permanentemente?', 'Excluir Meta'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/metas/${id}`, { method: 'DELETE' });
    showToast('Meta excluída');
    carregarMetas();
  } catch (e) { showToast(e.message, 'error'); }
}

// ═══════════════════════════════════════════════════════════════════════════════
// TOKENS DE API
// ═══════════════════════════════════════════════════════════════════════════════

async function carregarTokens() {
  const tbody = document.getElementById('tokensBody');
  if (!tbody) return;
  setTableLoading('tokensBody', 6, 3);
  try {
    const tokens = await fetchJson(`${API_BASE_URL}/api/tokens`);
    if (!tokens.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty">Nenhum token gerado</td></tr>';
      return;
    }
    tbody.innerHTML = tokens.map(t => {
      const expira = t.expira_em ? new Date(t.expira_em + 'T00:00:00').toLocaleDateString('pt-BR') : '—';
      const criado = t.criado_em ? new Date(t.criado_em).toLocaleDateString('pt-BR') : '—';
      const escopoCls = { LEITURA: 'success', ESCRITA: 'warning', TOTAL: 'danger' };
      return `<tr>
        <td style="font-weight:600">${escapeHtml(t.nome)}</td>
        <td><span class="status ${escopoCls[t.escopo] || ''}" style="font-size:.72rem;padding:.15rem .5rem">${escapeHtml(t.escopo)}</span></td>
        <td>${escapeHtml(t.usuario_login || '—')}</td>
        <td style="font-size:.8rem">${criado}</td>
        <td style="font-size:.8rem">${expira}</td>
        <td>
          <button class="btn btn-secondary" style="font-size:.76rem;padding:3px 8px;color:var(--danger)"
            data-id="${t.id}" data-nome="${escapeHtml(t.nome)}"
            onclick="revogarToken(+this.dataset.id,this.dataset.nome)">Revogar</button>
        </td>
      </tr>`;
    }).join('');
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty">${escapeHtml(e.message)}</td></tr>`;
  }
}

function abrirModalGerarToken() {
  document.getElementById('modalToken').style.display = 'flex';
  document.getElementById('formToken').style.display = 'grid';
  document.getElementById('tokenGeradoBox').style.display = 'none';
  document.getElementById('tokenNome').value   = '';
  document.getElementById('tokenExpira').value = '';
  document.getElementById('tokenEscopo').value = 'LEITURA';
}

function fecharModalToken() {
  document.getElementById('modalToken').style.display = 'none';
}

async function gerarToken(event) {
  event.preventDefault();
  const body = {
    nome:     document.getElementById('tokenNome').value.trim(),
    escopo:   document.getElementById('tokenEscopo').value,
    expira_em: document.getElementById('tokenExpira').value || null,
  };
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/tokens`, { method: 'POST', body: JSON.stringify(body) });
    document.getElementById('formToken').style.display = 'none';
    document.getElementById('tokenGeradoBox').style.display = 'block';
    document.getElementById('tokenGeradoValor').textContent = res.token;
    showToast('Token gerado com sucesso!');
    carregarTokens();
  } catch (e) { showToast(e.message, 'error'); }
}

function copiarToken() {
  const val = document.getElementById('tokenGeradoValor').textContent;
  navigator.clipboard.writeText(val).then(() => showToast('Token copiado!')).catch(() => {
    document.getElementById('tokenGeradoValor').select?.();
    showToast('Copie manualmente o token acima', 'info');
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// ORÇAMENTOS
// ═══════════════════════════════════════════════════════════════════════════════

const _paginacaoOrc = { page: 1, limit: 20, total: 0 };

async function carregarOrcamentos(page) {
  if (page) _paginacaoOrc.page = page;
  setTableLoading('orcamentosBody', 7, 4);
  const search = document.getElementById('buscaOrcamento')?.value.trim() || '';
  const params = new URLSearchParams({ page: _paginacaoOrc.page, limit: _paginacaoOrc.limit });
  if (search) params.set('search', search);
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/orcamentos?${params}`);
    _paginacaoOrc.total = res.total;
    // Atualiza stats
    const todos = res.data;
    const el = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    el('orcTotalCount', res.total);
    el('orcAprovadosCount', todos.filter(o => o.status === 'APROVADO' || o.status === 'CONVERTIDO').length);
    el('orcAbertosCount', todos.filter(o => o.status === 'ABERTO').length);
    renderizarOrcamentos(res.data);
    _renderPagOrc();
  } catch (e) {
    const tb = document.getElementById('orcamentosBody');
    if (tb) tb.innerHTML = `<tr><td colspan="7" class="empty">${escapeHtml(e.message)}</td></tr>`;
  }
}

const _STATUS_ORC_CLS = { ABERTO: 'info', APROVADO: 'success', RECUSADO: 'danger', CONVERTIDO: 'success', EXPIRADO: 'warning' };

function renderizarOrcamentos(data) {
  const tbody = document.getElementById('orcamentosBody');
  if (!tbody) return;
  if (!data.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty">Nenhum orçamento encontrado</td></tr>'; return; }
  const fmt = v => parseFloat(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  tbody.innerHTML = data.map(o => {
    const val = o.validade ? new Date(o.validade + 'T00:00:00').toLocaleDateString('pt-BR') : '—';
    const cls = _STATUS_ORC_CLS[o.status] || '';
    const podeConverter = o.status === 'ABERTO' || o.status === 'APROVADO';
    return `<tr>
      <td style="font-weight:700">#${o.numero}</td>
      <td>${escapeHtml(o.cliente)}</td>
      <td>${escapeHtml(o.vendedor || '—')}</td>
      <td style="font-size:.8rem">${val}</td>
      <td>${fmt(o.valor_total)}</td>
      <td><span class="status ${cls}" style="font-size:.72rem;padding:.15rem .5rem">${o.status}</span></td>
      <td style="white-space:nowrap;display:flex;gap:6px">
        ${podeConverter ? `<button class="btn btn-secondary" style="font-size:.74rem;padding:3px 8px"
          data-id="${o.id_orcamento}" data-num="${o.numero}" data-cliente="${escapeHtml(o.cliente)}"
          onclick="abrirConverterOrcamento(+this.dataset.id,+this.dataset.num,this.dataset.cliente)">Converter</button>` : ''}
        <button class="btn btn-secondary" style="font-size:.74rem;padding:3px 8px;color:var(--danger)" onclick="excluirOrcamento(${o.id_orcamento},${o.numero})">Excluir</button>
      </td>
    </tr>`;
  }).join('');
}

function _renderPagOrc() {
  const el = document.getElementById('orcamentosPaginacao');
  if (!el) return;
  const { page, limit, total } = _paginacaoOrc;
  const totalPags = Math.ceil(total / limit) || 1;
  if (totalPags <= 1) { el.innerHTML = ''; return; }
  const start = Math.max(1, page - 2), end = Math.min(totalPags, page + 2);
  const nums = Array.from({ length: end - start + 1 }, (_, i) => {
    const pg = start + i;
    const act = pg === page ? 'background:var(--primary);color:#fff;' : '';
    return `<button class="btn btn-secondary" style="min-width:36px;${act}" onclick="carregarOrcamentos(${pg})">${pg}</button>`;
  }).join('');
  el.innerHTML = `<button class="btn btn-secondary" onclick="carregarOrcamentos(${page-1})" ${page<=1?'disabled':''}>←</button>${nums}<button class="btn btn-secondary" onclick="carregarOrcamentos(${page+1})" ${page>=totalPags?'disabled':''}>→</button>`;
}

function abrirModalNovoOrcamento() {
  document.getElementById('modalNovoOrcamento').style.display = 'flex';
  document.getElementById('modalOrcTitulo').textContent = 'Novo Orçamento';
  document.getElementById('orcObservacoes').value = '';
  document.getElementById('orcValidade').value = '';
  document.getElementById('itensOrcamento').innerHTML = '';
  document.getElementById('orcTotaisArea').style.display = 'none';
  _orcItemIdx = 0;
  const selC = document.getElementById('orcCliente');
  const selV = document.getElementById('orcVendedor');
  selC.innerHTML = '<option value="">Selecione o cliente</option>' + appState.clientes.map(c => `<option value="${c.id_cliente}">${escapeHtml(c.cliente)}</option>`).join('');
  selV.innerHTML = '<option value="">Selecione o vendedor</option>' + appState.funcionarios.map(f => `<option value="${f.id_funcionario}">${escapeHtml(f.funcionario)}</option>`).join('');
  adicionarItemOrcamento();
}

function fecharModalNovoOrcamento() {
  document.getElementById('modalNovoOrcamento').style.display = 'none';
}

let _orcItemIdx = 0;
function adicionarItemOrcamento() {
  const container = document.getElementById('itensOrcamento');
  const idx = _orcItemIdx++;
  const opts = appState.produtos.map(p => `<option value="${p.id_produto}" data-preco="${p.preco_venda || 0}">${escapeHtml(p.produto)}</option>`).join('');
  const row = document.createElement('div');
  row.className = 'item-venda-row';
  row.dataset.idx = idx;
  row.innerHTML = `
    <select class="orc-prod" onchange="_orcProdChange(${idx})" style="flex:2;min-width:180px">
      <option value="">Selecione o produto</option>${opts}
    </select>
    <input type="number" class="orc-qtd" placeholder="Qtd" value="1" min="0.001" step="0.001" style="width:80px" oninput="_recalcOrc()"/>
    <input type="number" class="orc-preco" placeholder="Preço unit." min="0" step="0.01" style="width:110px" oninput="_recalcOrc()"/>
    <input type="number" class="orc-desc" placeholder="Desconto" min="0" step="0.01" style="width:100px" oninput="_recalcOrc()"/>
    <button type="button" class="btn btn-secondary" style="padding:4px 10px;color:var(--danger)" onclick="this.closest('[data-idx]').remove();_recalcOrc()">✕</button>`;
  container.appendChild(row);
}

function _orcProdChange(idx) {
  const row = document.querySelector(`[data-idx="${idx}"]`);
  if (!row) return;
  const sel = row.querySelector('.orc-prod');
  const opt = sel.options[sel.selectedIndex];
  const preco = parseFloat(opt?.dataset?.preco || 0);
  row.querySelector('.orc-preco').value = preco.toFixed(2);
  _recalcOrc();
}

function _recalcOrc() {
  let subtotal = 0, descTotal = 0;
  document.querySelectorAll('#itensOrcamento .item-venda-row').forEach(row => {
    const qtd   = parseFloat(row.querySelector('.orc-qtd')?.value || 0);
    const preco = parseFloat(row.querySelector('.orc-preco')?.value || 0);
    const desc  = parseFloat(row.querySelector('.orc-desc')?.value || 0);
    subtotal += qtd * preco;
    descTotal += desc;
  });
  const total = subtotal - descTotal;
  const fmt = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  document.getElementById('orcSubtotal').textContent = fmt(subtotal);
  document.getElementById('orcDesconto').textContent = fmt(descTotal);
  document.getElementById('orcTotal').textContent = fmt(total);
  document.getElementById('orcTotaisArea').style.display = subtotal > 0 ? '' : 'none';
}

async function salvarOrcamento(event) {
  event.preventDefault();
  const itensEls = document.querySelectorAll('#itensOrcamento .item-venda-row');
  const itens = [];
  let subtotal = 0, descTotal = 0;
  for (const row of itensEls) {
    const id_produto    = row.querySelector('.orc-prod')?.value;
    const quantidade    = parseFloat(row.querySelector('.orc-qtd')?.value || 0);
    const preco_unitario = parseFloat(row.querySelector('.orc-preco')?.value || 0);
    const valor_desconto = parseFloat(row.querySelector('.orc-desc')?.value || 0);
    if (!id_produto || quantidade <= 0) continue;
    itens.push({ id_produto, quantidade, preco_unitario, valor_desconto });
    subtotal  += quantidade * preco_unitario;
    descTotal += valor_desconto;
  }
  if (!itens.length) { showToast('Adicione ao menos um item válido', 'warning'); return; }
  const body = {
    id_cliente:    document.getElementById('orcCliente').value,
    id_funcionario: document.getElementById('orcVendedor').value || null,
    validade:      document.getElementById('orcValidade').value || null,
    observacoes:   document.getElementById('orcObservacoes').value.trim() || null,
    valor_bruto:   subtotal,
    valor_desconto: descTotal,
    valor_total:   subtotal - descTotal,
    itens,
  };
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/orcamentos`, { method: 'POST', body: JSON.stringify(body) });
    showToast(`Orçamento #${res.numero} criado com sucesso!`);
    fecharModalNovoOrcamento();
    carregarOrcamentos(1);
  } catch (e) { showToast(e.message, 'error'); }
}

function abrirConverterOrcamento(id, numero, cliente) {
  document.getElementById('orcIdConv').value = id;
  document.getElementById('orcNumConv').textContent = '#' + numero;
  document.getElementById('orcClienteConv').textContent = cliente;
  // Popula condições de pagamento
  const sel = document.getElementById('orcCondicaoPag');
  const conds = appState.condicoesPagamento || [];
  sel.innerHTML = '<option value="">À vista</option>' + conds.map(c => `<option value="${c.id_condicao_pagamento}">${escapeHtml(c.condicao_pagamento)}</option>`).join('');
  document.getElementById('modalConverterOrcamento').style.display = 'flex';
}

function fecharModalConverterOrcamento() {
  document.getElementById('modalConverterOrcamento').style.display = 'none';
}

async function confirmarConverterOrcamento() {
  const id = document.getElementById('orcIdConv').value;
  const id_condicao_pagamento = document.getElementById('orcCondicaoPag').value || null;
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/orcamentos/${id}/converter`, {
      method: 'POST', body: JSON.stringify({ id_condicao_pagamento }),
    });
    showToast(`Venda #${res.id_venda} criada!`);
    fecharModalConverterOrcamento();
    carregarOrcamentos(1);
  } catch (e) { showToast(e.message, 'error'); }
}

async function excluirOrcamento(id, numero) {
  if (!(await confirmarAcao(`Excluir orçamento #${numero}?`, 'Excluir Orçamento'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/orcamentos/${id}`, { method: 'DELETE' });
    showToast('Orçamento excluído');
    carregarOrcamentos();
  } catch (e) { showToast(e.message, 'error'); }
}

// ═══════════════════════════════════════════════════════════════════════════════
// PEDIDOS DE COMPRA
// ═══════════════════════════════════════════════════════════════════════════════

const _paginacaoPC = { page: 1, limit: 20, total: 0 };

async function carregarPedidosCompra(page) {
  if (page) _paginacaoPC.page = page;
  setTableLoading('pedidosCompraBody', 6, 4);
  const search = document.getElementById('buscaPedidoCompra')?.value.trim() || '';
  const params = new URLSearchParams({ page: _paginacaoPC.page, limit: _paginacaoPC.limit });
  if (search) params.set('search', search);
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/pedidos-compra?${params}`);
    _paginacaoPC.total = res.total;
    const el = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    el('pcTotalCount', res.total);
    el('pcPendentesCount', res.data.filter(p => ['ENVIADO','PARCIAL'].includes(p.status)).length);
    el('pcRecebidosCount', res.data.filter(p => p.status === 'RECEBIDO').length);
    renderizarPedidosCompra(res.data);
    _renderPagPC();
  } catch (e) {
    const tb = document.getElementById('pedidosCompraBody');
    if (tb) tb.innerHTML = `<tr><td colspan="6" class="empty">${escapeHtml(e.message)}</td></tr>`;
  }
}

const _STATUS_PC_CLS = { RASCUNHO: '', ENVIADO: 'info', PARCIAL: 'warning', RECEBIDO: 'success', CANCELADO: 'danger' };

function renderizarPedidosCompra(data) {
  const tbody = document.getElementById('pedidosCompraBody');
  if (!tbody) return;
  if (!data.length) { tbody.innerHTML = '<tr><td colspan="6" class="empty">Nenhum pedido encontrado</td></tr>'; return; }
  const fmt = v => parseFloat(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  tbody.innerHTML = data.map(p => {
    const prev = p.data_prevista ? new Date(p.data_prevista + 'T00:00:00').toLocaleDateString('pt-BR') : '—';
    const cls = _STATUS_PC_CLS[p.status] || '';
    const podeReceber = ['RASCUNHO','ENVIADO','PARCIAL'].includes(p.status);
    return `<tr>
      <td style="font-weight:700">#${p.numero}</td>
      <td>${escapeHtml(p.fornecedor)}</td>
      <td style="font-size:.8rem">${prev}</td>
      <td>${fmt(p.valor_total)}</td>
      <td><span class="status ${cls}" style="font-size:.72rem;padding:.15rem .5rem">${p.status}</span></td>
      <td style="white-space:nowrap;display:flex;gap:6px">
        ${podeReceber ? `<button class="btn btn-secondary" style="font-size:.74rem;padding:3px 8px" onclick="abrirReceberPedido(${p.id_pedido})">Receber</button>` : ''}
        <button class="btn btn-secondary" style="font-size:.74rem;padding:3px 8px;color:var(--danger)" onclick="excluirPedidoCompra(${p.id_pedido},${p.numero})">Excluir</button>
      </td>
    </tr>`;
  }).join('');
}

function _renderPagPC() {
  const el = document.getElementById('pedidosCompraPaginacao');
  if (!el) return;
  const { page, limit, total } = _paginacaoPC;
  const totalPags = Math.ceil(total / limit) || 1;
  if (totalPags <= 1) { el.innerHTML = ''; return; }
  const start = Math.max(1, page - 2), end = Math.min(totalPags, page + 2);
  const nums = Array.from({ length: end - start + 1 }, (_, i) => {
    const pg = start + i;
    return `<button class="btn btn-secondary" style="min-width:36px;${pg===page?'background:var(--primary);color:#fff;':''}" onclick="carregarPedidosCompra(${pg})">${pg}</button>`;
  }).join('');
  el.innerHTML = `<button class="btn btn-secondary" onclick="carregarPedidosCompra(${page-1})" ${page<=1?'disabled':''}>←</button>${nums}<button class="btn btn-secondary" onclick="carregarPedidosCompra(${page+1})" ${page>=totalPags?'disabled':''}>→</button>`;
}

function abrirModalNovoPedidoCompra() {
  document.getElementById('modalNovoPedidoCompra').style.display = 'flex';
  document.getElementById('pcObservacoes').value = '';
  document.getElementById('pcPrevista').value = '';
  document.getElementById('itensPedidoCompra').innerHTML = '';
  document.getElementById('pcTotaisArea').style.display = 'none';
  _pcItemIdx = 0;
  const sel = document.getElementById('pcFornecedor');
  sel.innerHTML = '<option value="">Selecione o fornecedor</option>' + appState.fornecedores.map(f => `<option value="${f.id_fornecedor}">${escapeHtml(f.fornecedor)}</option>`).join('');
  adicionarItemPedidoCompra();
}

function fecharModalNovoPedidoCompra() {
  document.getElementById('modalNovoPedidoCompra').style.display = 'none';
}

let _pcItemIdx = 0;
function adicionarItemPedidoCompra() {
  const container = document.getElementById('itensPedidoCompra');
  const idx = _pcItemIdx++;
  const opts = appState.produtos.map(p => `<option value="${p.id_produto}">${escapeHtml(p.produto)}</option>`).join('');
  const row = document.createElement('div');
  row.className = 'item-venda-row';
  row.dataset.idx = idx;
  row.innerHTML = `
    <select class="pc-prod" style="flex:2;min-width:180px"><option value="">Selecione o produto</option>${opts}</select>
    <input type="number" class="pc-qtd" placeholder="Qtd" value="1" min="0.001" step="0.001" style="width:80px" oninput="_recalcPC()"/>
    <input type="number" class="pc-preco" placeholder="Custo unit." min="0" step="0.01" style="width:110px" oninput="_recalcPC()"/>
    <button type="button" class="btn btn-secondary" style="padding:4px 10px;color:var(--danger)" onclick="this.closest('[data-idx]').remove();_recalcPC()">✕</button>`;
  container.appendChild(row);
}

function _recalcPC() {
  let total = 0;
  document.querySelectorAll('#itensPedidoCompra .item-venda-row').forEach(row => {
    total += parseFloat(row.querySelector('.pc-qtd')?.value || 0) * parseFloat(row.querySelector('.pc-preco')?.value || 0);
  });
  document.getElementById('pcTotal').textContent = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  document.getElementById('pcTotaisArea').style.display = total > 0 ? '' : 'none';
}

async function salvarPedidoCompra(event) {
  event.preventDefault();
  const itensEls = document.querySelectorAll('#itensPedidoCompra .item-venda-row');
  const itens = [];
  for (const row of itensEls) {
    const id_produto    = row.querySelector('.pc-prod')?.value;
    const quantidade    = parseFloat(row.querySelector('.pc-qtd')?.value || 0);
    const preco_unitario = parseFloat(row.querySelector('.pc-preco')?.value || 0);
    if (!id_produto || quantidade <= 0) continue;
    itens.push({ id_produto, quantidade, preco_unitario });
  }
  if (!itens.length) { showToast('Adicione ao menos um item válido', 'warning'); return; }
  const body = {
    id_fornecedor:  document.getElementById('pcFornecedor').value,
    data_prevista:  document.getElementById('pcPrevista').value || null,
    observacoes:    document.getElementById('pcObservacoes').value.trim() || null,
    itens,
  };
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/pedidos-compra`, { method: 'POST', body: JSON.stringify(body) });
    showToast(`Pedido #${res.numero} criado!`);
    fecharModalNovoPedidoCompra();
    carregarPedidosCompra(1);
  } catch (e) { showToast(e.message, 'error'); }
}

async function abrirReceberPedido(id) {
  try {
    const pc = await fetchJson(`${API_BASE_URL}/api/pedidos-compra/${id}`);
    document.getElementById('recPedidoId').value = id;
    document.getElementById('recPedidoNum').textContent = '#' + pc.numero;
    document.getElementById('recPedidoForn').textContent = pc.fornecedor;
    const container = document.getElementById('recItensContainer');
    container.innerHTML = pc.itens.map(it => {
      const pedido   = parseFloat(it.quantidade);
      const recebido = parseFloat(it.qtd_recebida || 0);
      const pendente = pedido - recebido;
      const pct      = pedido > 0 ? Math.min((recebido / pedido) * 100, 100) : 0;
      const cor      = pct >= 100 ? '#22c55e' : pct > 0 ? '#f59e0b' : '#ef4444';
      const label    = pct >= 100 ? 'Completo' : pct > 0 ? 'Parcial' : 'Pendente';
      return `<div style="padding:10px 0;border-bottom:1px solid var(--border)">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">
          <span style="flex:1;font-size:.85rem;font-weight:600">${escapeHtml(it.produto)}</span>
          <span style="font-size:.7rem;font-weight:700;padding:2px 8px;border-radius:4px;background:${cor}22;color:${cor}">${label}</span>
        </div>
        <div style="height:5px;background:var(--border);border-radius:3px;margin-bottom:6px;overflow:hidden">
          <div style="height:100%;width:${pct}%;background:${cor};border-radius:3px;transition:width .3s"></div>
        </div>
        <div style="display:flex;align-items:center;gap:10px">
          <span style="font-size:.73rem;color:var(--muted)">Pedido: <b>${pedido}</b> &nbsp;|&nbsp; Rec: <b>${recebido}</b> &nbsp;|&nbsp; Pendente: <b>${pendente.toFixed(3)}</b></span>
          <input type="number" class="rec-qtd" data-item-id="${it.id}" placeholder="Qtd a receber"
                 min="0" max="${pendente}" step="0.001" value="${pendente > 0 ? pendente : 0}"
                 style="width:120px;padding:4px 8px;background:var(--surface-strong);border:1px solid var(--border);border-radius:6px;color:var(--text);font-size:.83rem;margin-left:auto"
                 ${pendente <= 0 ? 'disabled' : ''} />
        </div>
      </div>`;
    }).join('');
    document.getElementById('modalReceberPedido').style.display = 'flex';
  } catch (e) { showToast(e.message, 'error'); }
}

function fecharModalReceberPedido() {
  document.getElementById('modalReceberPedido').style.display = 'none';
}

async function confirmarRecebimento() {
  const id = document.getElementById('recPedidoId').value;
  const recebimentos = Array.from(document.querySelectorAll('.rec-qtd')).map(inp => ({
    id_item: inp.dataset.itemId,
    qtd_recebida: parseFloat(inp.value || 0),
  })).filter(r => r.qtd_recebida > 0);
  if (!recebimentos.length) { showToast('Informe ao menos uma quantidade', 'warning'); return; }
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/pedidos-compra/${id}/receber`, {
      method: 'POST', body: JSON.stringify({ recebimentos }),
    });
    showToast(`Recebimento registrado — Status: ${res.status}`);
    fecharModalReceberPedido();
    carregarPedidosCompra();
  } catch (e) { showToast(e.message, 'error'); }
}

async function excluirPedidoCompra(id, numero) {
  if (!(await confirmarAcao(`Excluir pedido #${numero}?`, 'Excluir Pedido'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/pedidos-compra/${id}`, { method: 'DELETE' });
    showToast('Pedido excluído');
    carregarPedidosCompra();
  } catch (e) { showToast(e.message, 'error'); }
}

// ═══════════════════════════════════════════════════════════════════════════════
// DRE + FLUXO DE CAIXA
// ═══════════════════════════════════════════════════════════════════════════════

function _inicDreSelects() {
  const selMes = document.getElementById('dreMes');
  const selAno = document.getElementById('dreAno');
  if (!selMes || !selAno) return;
  const now = new Date();
  selMes.value = now.getMonth() + 1;
  if (!selAno.children.length) {
    for (let a = now.getFullYear(); a >= now.getFullYear() - 3; a--) {
      const opt = document.createElement('option');
      opt.value = a; opt.textContent = a;
      selAno.appendChild(opt);
    }
  }
}

async function carregarDRE() {
  const mes = document.getElementById('dreMes')?.value || (new Date().getMonth() + 1);
  const ano = document.getElementById('dreAno')?.value || new Date().getFullYear();
  const container = document.getElementById('dreContainer');
  if (!container) return;
  container.innerHTML = '<div style="text-align:center;padding:30px;color:var(--muted)">Calculando...</div>';
  try {
    const d = await fetchJson(`${API_BASE_URL}/api/dre?mes=${mes}&ano=${ano}`);
    const fmt = v => parseFloat(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const linha = (label, valor, cls = '', bold = false, pct = null) => `
      <tr class="${cls}">
        <td style="padding:9px 12px;${bold ? 'font-weight:700' : ''}">${label}</td>
        <td style="padding:9px 12px;text-align:right;${bold ? 'font-weight:700' : ''}">${fmt(valor)}</td>
        <td style="padding:9px 12px;text-align:right;font-size:.8rem;color:var(--muted)">${pct !== null ? pct + '%' : ''}</td>
      </tr>`;
    const r = d.receita_liquida > 0;
    const pct = v => r ? ((v / d.receita_liquida) * 100).toFixed(1) : '—';
    container.innerHTML = `
      <table id="dreTabela" style="width:100%;border-collapse:collapse">
        <thead><tr style="background:var(--surface-strong)">
          <th style="padding:9px 12px;text-align:left;font-size:.78rem;text-transform:uppercase;letter-spacing:.05em">Item</th>
          <th style="padding:9px 12px;text-align:right;font-size:.78rem;text-transform:uppercase;letter-spacing:.05em">Valor</th>
          <th style="padding:9px 12px;text-align:right;font-size:.78rem;text-transform:uppercase;letter-spacing:.05em">%</th>
        </tr></thead>
        <tbody>
          ${linha('Receita Bruta', d.receita_bruta, '', false, '100%')}
          ${linha('(-) Descontos', -d.descontos, 'dre-neg')}
          ${linha('= Receita Líquida', d.receita_liquida, 'dre-sep', true, '100%')}
          ${linha('(-) CMV — Custo das Mercadorias', -d.cmv, 'dre-neg', false, pct(d.cmv))}
          ${linha('= Margem Bruta', d.margem_bruta, d.margem_bruta >= 0 ? 'dre-pos' : 'dre-neg', true, d.margem_bruta_pct + '%')}
          ${linha('(-) Despesas Operacionais (Contas a Pagar)', -d.despesas_operacionais, 'dre-neg', false, pct(d.despesas_operacionais))}
          ${linha('= Resultado Operacional', d.resultado_operacional, d.resultado_operacional >= 0 ? 'dre-pos dre-total' : 'dre-neg dre-total', true, pct(d.resultado_operacional))}
        </tbody>
      </table>
      <div style="display:flex;gap:20px;flex-wrap:wrap;padding:16px 0 4px;font-size:.83rem;color:var(--muted)">
        <span>Vendas no período: <strong style="color:var(--text)">${d.qtd_vendas}</strong></span>
        <span>Período: <strong style="color:var(--text)">${d.periodo.inicio} a ${d.periodo.fim}</strong></span>
      </div>`;
  } catch (e) {
    container.innerHTML = `<div style="text-align:center;padding:30px;color:var(--danger)">${escapeHtml(e.message)}</div>`;
  }
}

async function carregarFluxoCaixa() {
  const meses = document.getElementById('fluxoMeses')?.value || 3;
  const container = document.getElementById('fluxoContainer');
  if (!container) return;
  container.innerHTML = '<div style="text-align:center;padding:30px;color:var(--muted)">Carregando...</div>';
  try {
    const { entradas, saidas } = await fetchJson(`${API_BASE_URL}/api/fluxo-caixa?meses=${meses}`);
    const meses_set = new Set([...entradas.map(e => e.mes), ...saidas.map(s => s.mes)]);
    const meses_arr = [...meses_set].sort();
    const fmt = v => parseFloat(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const _mes = m => { const [a, mo] = m.split('-'); return new Date(a, mo - 1).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }); };

    if (!meses_arr.length) {
      container.innerHTML = '<div style="text-align:center;padding:30px;color:var(--muted)">Nenhum movimento no período</div>';
      return;
    }

    container.innerHTML = `<div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;min-width:520px">
        <thead><tr style="background:var(--surface-strong)">
          <th style="padding:9px 12px;text-align:left;font-size:.78rem;text-transform:uppercase">Mês</th>
          <th style="padding:9px 12px;text-align:right;font-size:.78rem;text-transform:uppercase;color:#22c55e">Entradas</th>
          <th style="padding:9px 12px;text-align:right;font-size:.78rem;text-transform:uppercase;color:#e53e3e">Saídas</th>
          <th style="padding:9px 12px;text-align:right;font-size:.78rem;text-transform:uppercase">Saldo</th>
          <th style="padding:9px 12px;text-align:right;font-size:.78rem;text-transform:uppercase;color:var(--muted)">A Receber</th>
          <th style="padding:9px 12px;text-align:right;font-size:.78rem;text-transform:uppercase;color:var(--muted)">A Pagar</th>
        </tr></thead>
        <tbody>
          ${meses_arr.map(mes => {
            const e = entradas.find(x => x.mes === mes) || {};
            const s = saidas.find(x => x.mes === mes) || {};
            const entTotal = parseFloat(e.recebido || 0);
            const saiTotal = parseFloat(s.pago || 0);
            const saldo = entTotal - saiTotal;
            const cls = saldo >= 0 ? 'color:#22c55e' : 'color:#e53e3e';
            return `<tr style="border-bottom:1px solid var(--border)">
              <td style="padding:9px 12px;font-weight:600">${_mes(mes)}</td>
              <td style="padding:9px 12px;text-align:right;color:#22c55e">${fmt(entTotal)}</td>
              <td style="padding:9px 12px;text-align:right;color:#e53e3e">${fmt(saiTotal)}</td>
              <td style="padding:9px 12px;text-align:right;font-weight:700;${cls}">${fmt(saldo)}</td>
              <td style="padding:9px 12px;text-align:right;font-size:.8rem;color:var(--muted)">${fmt(e.pendente)}</td>
              <td style="padding:9px 12px;text-align:right;font-size:.8rem;color:var(--muted)">${fmt(s.pendente)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
  } catch (e) {
    container.innerHTML = `<div style="text-align:center;padding:30px;color:var(--danger)">${escapeHtml(e.message)}</div>`;
  }
}
