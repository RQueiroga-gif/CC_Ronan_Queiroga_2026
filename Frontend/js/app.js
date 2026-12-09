// Mesma lógica e mesma constante de auth.js (carregado antes deste arquivo) — ver o
// comentário lá para o porquê do fallback de porta.
const API_BASE_URL = (() => {
  const { protocol, hostname, port } = window.location;
  if (protocol === 'file:' || port === '5500' || port === '5501') {
    return `http://${hostname || 'localhost'}:${KANEKO_BACKEND_FALLBACK_PORT}`;
  }
  return window.location.origin;
})();
const authStorageKey  = 'ronanshopAuth';
const tokenStorageKey = 'ronanshopToken';
const themeKey        = 'ronanshopTheme';

let currentUser = null;
const appState = {
  produtos: [], fornecedores: [], clientes: [], vendas: [],
  funcionarios: [], paises: [], estados: [], cidades: [],
  cargos: [], perfis: [], usuarios: [], metas: [],
  marcas: [], grupos: []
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
  aplicarMascarasCadastro();
  const resetToken = new URLSearchParams(window.location.search).get('resetToken');
  if (resetToken) {
    _resetTokenPendente = resetToken;
    document.getElementById('modalRedefinirSenha').style.display = 'flex';
    window.history.replaceState({}, document.title, window.location.pathname);
  }
  checkAuth();
}

let _resetTokenPendente = null;

function abrirModalEsqueciSenha() {
  document.getElementById('modalEsqueciSenha').style.display = 'flex';
}
function fecharModalEsqueciSenha() {
  document.getElementById('modalEsqueciSenha').style.display = 'none';
}

async function solicitarResetSenha(event) {
  event.preventDefault();
  const login = document.getElementById('esqueciLogin').value.trim();
  try {
    const res = await fetch(`${API_BASE_URL}/auth/esqueci-senha`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login }),
    });
    const body = await res.json().catch(() => ({}));
    showToast(body.mensagem || 'Se o login existir, um e-mail foi enviado.', 'success');
    fecharModalEsqueciSenha();
  } catch {
    showToast('Não foi possível conectar ao backend.', 'error');
  }
}

async function confirmarResetSenha(event) {
  event.preventDefault();
  const novaSenha = document.getElementById('redefLinkSenha').value;
  const confirmar = document.getElementById('redefLinkConfirmar').value;
  if (novaSenha !== confirmar) { showToast('As senhas não coincidem', 'error'); return; }
  try {
    const res = await fetch(`${API_BASE_URL}/auth/resetar-senha`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: _resetTokenPendente, nova_senha: novaSenha }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(body.error || 'Erro ao redefinir senha', 'error'); return; }
    showToast(body.mensagem || 'Senha redefinida! Faça login.', 'success');
    document.getElementById('modalRedefinirSenha').style.display = 'none';
    _resetTokenPendente = null;
  } catch {
    showToast('Não foi possível conectar ao backend.', 'error');
  }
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
  } catch (err) {
    // Falha de conectividade (servidor fora do ar, rede instável) não é o mesmo que sessão
    // inválida — não apaga o token local, senão um blip de rede derruba o usuário à toa.
    if (String(err?.message || '').startsWith('Não foi possível conectar')) {
      showToast(err.message, 'error');
      showLoginScreen();
      return;
    }
    logout();
    showLoginScreen();
  }
}

let _tempToken2FA = null;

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
    if (body.requiresTwoFactor) {
      _tempToken2FA = body.tempToken;
      document.getElementById('loginStep1').style.display = 'none';
      document.getElementById('loginStep2FA').style.display = '';
      const codigo = document.getElementById('login2FACodigo');
      codigo.value = '';
      codigo.focus();
      return;
    }
    _entrarComSessao(body);
  } catch { showToast('Erro ao autenticar', 'error'); }
}

async function confirmarCodigo2FA(event) {
  event.preventDefault();
  const code = document.getElementById('login2FACodigo').value.trim();
  if (!code) { showToast('Digite o código', 'warning'); return; }
  try {
    const response = await fetch(`${API_BASE_URL}/auth/login/2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tempToken: _tempToken2FA, code })
    });
    const body = await response.json();
    if (!response.ok) { showToast(body.error || 'Código incorreto', 'error'); return; }
    _entrarComSessao(body);
  } catch { showToast('Erro ao verificar código', 'error'); }
}

function cancelarLogin2FA() {
  _tempToken2FA = null;
  document.getElementById('loginStep2FA').style.display = 'none';
  document.getElementById('loginStep1').style.display = '';
  document.getElementById('loginSenha').value = '';
}

function _entrarComSessao(body) {
  currentUser = body.user;
  localStorage.setItem(authStorageKey, JSON.stringify(currentUser));
  localStorage.setItem(tokenStorageKey, body.token);
  showMainApp();
  carregarDados();
  const _sec = new URLSearchParams(window.location.search).get('section');
  if (_sec) setTimeout(() => _navegarParaSecao(_sec), 500);
}

function logout() {
  localStorage.removeItem(authStorageKey);
  localStorage.removeItem(tokenStorageKey);
  currentUser = null;
  const s = document.getElementById('loginSenha');
  if (s) s.type = 'password';
  const t = document.getElementById('togglePasswordBtn');
  if (t) t.textContent = 'Mostrar';
  cancelarLogin2FA();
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
  /* Monta (ou reexibe) o menu lateral ANTES do RBAC — os itens dele são filtrados ali. */
  const _sb = document.getElementById('kSidebarEl');
  if (_sb) { _sb.style.display = ''; document.body.classList.add('k-has-sidebar'); }
  else if (typeof kanekoMontarSidebar === 'function') kanekoMontarSidebar();
  aplicarRBAC();
  kanekoMontarDashboardsTopnav();
  iniciarAvisoSessao();
  iniciarPollingNotificacoes();
  /* Veio de uma página de dashboard pelo menu lateral (Sistema_RQShop.html#secao=vendas). */
  const secaoUrl = (window.location.hash.match(/secao=([A-Za-z]+)/) || [])[1];
  if (secaoUrl) {
    history.replaceState(null, '', window.location.pathname + window.location.search);
    setTimeout(() => _navegarParaSecao(secaoUrl), 0);
  }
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
    _kpAtualizar2FA(_kpData);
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
    _kpAtualizar2FA(_kpData);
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
  if (!silent && !isDados) {
    _kpVerificarAdmin();
    if (_kpData) _kpAtualizar2FA(_kpData);
  }
}

function _kpVerificarAdmin() {
  const isAdmin = (currentUser?.perfil ?? '').toUpperCase() === 'ADMIN';
  const note = document.getElementById('kpAdminNote');
  const form = document.getElementById('kpFormSenha');
  if (note) note.style.display = isAdmin ? 'flex' : 'none';
  if (form) form.style.display = isAdmin ? 'none' : 'flex';
}

// O usuário super-admin do .env não tem linha em `usuarios`, então 2FA não se aplica a ele —
// esconde a seção inteira nesse caso (mesmo critério que o backend usa: ausência de id_usuario).
function _kpAtualizar2FA(data) {
  const section = document.getElementById('kp2FASection');
  if (!section) return;
  if (!currentUser?.id_usuario) { section.style.display = 'none'; return; }
  section.style.display = '';
  const ativo = !!data.two_factor_enabled;
  document.getElementById('kp2FADesligado').style.display = ativo ? 'none' : '';
  document.getElementById('kp2FAAtivo').style.display     = ativo ? '' : 'none';
  document.getElementById('kp2FASetup').style.display     = 'none';
}

async function kpIniciarAtivacao2FA() {
  try {
    const res = await fetchJson(`${API_BASE_URL}/auth/2fa/setup`, { method: 'POST' });
    document.getElementById('kp2FAQrCode').src = res.qrCodeDataUrl;
    document.getElementById('kp2FASecretTexto').textContent = res.secret;
    document.getElementById('kp2FACodigoConfirmar').value = '';
    document.getElementById('kp2FADesligado').style.display = 'none';
    document.getElementById('kp2FASetup').style.display = '';
  } catch (e) { showToast(e.message || 'Erro ao iniciar ativação do 2FA', 'error'); }
}

function kpCancelarSetup2FA() {
  document.getElementById('kp2FASetup').style.display = 'none';
  document.getElementById('kp2FADesligado').style.display = '';
}

async function kpConfirmarAtivacao2FA() {
  const code = document.getElementById('kp2FACodigoConfirmar').value.trim();
  if (!code) { showToast('Digite o código gerado pelo app', 'warning'); return; }
  try {
    await fetchJson(`${API_BASE_URL}/auth/2fa/confirmar`, { method: 'POST', body: JSON.stringify({ code }) });
    showToast('2FA ativado com sucesso! Faça login novamente.', 'success');
    // Ativar o 2FA invalida o token atual no servidor (token_version) — desloga pra evitar
    // que a próxima ação falhe com uma mensagem confusa de "sessão expirada".
    setTimeout(() => logout(), 1200);
  } catch (e) { showToast(e.message || 'Código incorreto', 'error'); }
}

async function kpDesativar2FA() {
  // A API exige a senha atual (uma sessão roubada não consegue tirar o 2FA).
  const senha = await confirmarAcaoComSenha('Desativar a autenticação em dois fatores da sua conta?', 'Desativar 2FA');
  if (!senha) return;
  try {
    await fetchJson(`${API_BASE_URL}/auth/2fa/desativar`, { method: 'POST', body: JSON.stringify({ senha }) });
    showToast('2FA desativado. Faça login novamente.', 'success');
    setTimeout(() => logout(), 1200);
  } catch (e) { showToast(e.message || 'Erro ao desativar 2FA', 'error'); }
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
  // Trocar o e-mail de recuperação de senha exige a senha atual (a API confere).
  let senha_atual;
  if ((email || '') !== ((_kpData ?? currentUser)?.email || currentUser?.email_login || '')) {
    senha_atual = await confirmarAcaoComSenha('O e-mail é usado para recuperar a senha. Confirme sua senha para alterá-lo.', 'Alterar e-mail');
    if (!senha_atual) return;
  }
  btn.disabled = true; btn.textContent = 'Salvando…';
  try {
    await fetchJson(`${API_BASE_URL}/api/me`, {
      method: 'PUT',
      body: JSON.stringify({ nome, email, senha_atual }),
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

const _modalFormBaselines = {};

function _serializarFormularioModal(modalId) {
  const modal = document.getElementById(modalId);
  const form = modal?.querySelector('form');
  if (!form) return '';
  return Array.from(form.elements)
    .filter((el) => el.name || el.id)
    .map((el) => {
      const key = el.name || el.id;
      if (el.type === 'checkbox' || el.type === 'radio') return `${key}:${el.checked ? '1' : '0'}`;
      return `${key}:${el.value ?? ''}`;
    })
    .join('|');
}

function marcarModalComoLimpo(modalId) {
  _modalFormBaselines[modalId] = _serializarFormularioModal(modalId);
}

function modalTemAlteracoes(modalId) {
  const atual = _serializarFormularioModal(modalId);
  if (!atual) return false;
  return atual !== (_modalFormBaselines[modalId] ?? '');
}

async function podeDescartarModal(modalId) {
  if (!modalTemAlteracoes(modalId)) return true;
  if (typeof confirmarAcao === 'function') {
    return confirmarAcao('Você tem dados preenchidos neste cadastro. Deseja descartar e fechar?', 'Descartar Cadastro');
  }
  return window.confirm('Você tem dados preenchidos neste cadastro. Deseja descartar e fechar?');
}

async function fecharModalFormulario(modalId, { reset = true, force = false, afterReset } = {}) {
  const modal = document.getElementById(modalId);
  if (!modal) return false;
  if (!force && !(await podeDescartarModal(modalId))) return false;
  modal.style.display = 'none';
  const form = modal.querySelector('form');
  if (reset && form) form.reset();
  if (typeof afterReset === 'function') afterReset();
  marcarModalComoLimpo(modalId);
  return true;
}

function fecharModalAtivoComProtecao() {
  // Popup de permissões extras aberto: ESC fecha só ele.
  if (document.querySelector('.pmx-select.open')) { pmxFechar(); return true; }
  const fechadores = [
    ['modalConfirmar', null],
    ['modalMotivo', null],
    // Cadeia de busca em cascata (Cidade → Estado → País) — checar do mais aninhado
    // (país) para o menos aninhado (cidade), pois pode haver vários abertos "por trás".
    ['modalBuscaPais', () => fecharModalBuscaPais()],
    ['modalCadastroPais', () => fecharModalCadastroPais()],
    ['modalBuscaEstado', () => fecharModalBuscaEstado()],
    ['modalCadastroEstado', () => fecharModalCadastroEstado()],
    ['modalBuscaCidade', () => fecharModalBuscaCidade()],
    ['modalBuscaCondicaoPagamento', () => fecharModalBuscaCondicaoPagamento()],
    ['modalBuscaProduto', () => fecharModalBuscaProduto()],
    ['modalCadastroCidade', () => fecharModalCadastroCidade()],
    // Modal rápido de Forma de Pagamento abre em cima do modal de Condição de Pagamento.
    ['modalCadastroFormaPagamento', () => fecharModalCadastroFormaPagamento()],
    ['modalCadastroCondicaoPagamento', () => fecharModalCadastroCondicaoPagamento()],
    ['modalCadastroUsuario', () => fecharModalCadastroUsuario()],
    ['modalCadastroCliente', () => fecharModalCadastroCliente()],
    // Lupa de Marca/Grupo abre em cima do modal de Produto — checar do mais aninhado.
    ['modalBuscaMarca', () => fecharModalBuscaMarca()],
    ['modalCadastroMarca', () => fecharModalCadastroMarca()],
    ['modalBuscaGrupo', () => fecharModalBuscaGrupo()],
    ['modalCadastroGrupo', () => fecharModalCadastroGrupo()],
    ['modalCadastroProduto', () => fecharModalCadastroProduto()],
    ['modalCadastroFornecedor', () => fecharModalCadastroFornecedor()],
    ['modalNovaVenda', () => fecharModalNovaVenda()],
    ['modalCadastroColaborador', () => fecharModalCadastroColaborador()],
    ['modalAjusteEstoque', () => fecharModalAjusteEstoque()],
    ['modalNovoOrcamento', () => fecharModalNovoOrcamento()],
    ['modalNovoPedidoCompra', () => fecharModalNovoPedidoCompra()],
    ['modalDetalheCompra', () => fecharModalDetalheCompra()],
    ['modalNovaCompra', () => fecharModalNovaCompra()],
    ['modalMeta', () => fecharModalMeta()],
    ['modalToken', () => fecharModalToken()],
    ['editModalOverlay', () => fecharModalEdicao()],
    ['modalAreaRestrita', () => fecharAreaRestrita()],
    ['modalOverlay', () => fecharModal()],
    ['modalPerfilUsuario', () => fecharPerfilUsuario()],
  ];
  for (const [id, fechar] of fechadores) {
    const modal = document.getElementById(id);
    if (modal && modal.style.display !== 'none') {
      if (fechar) fechar();
      return true;
    }
  }
  return false;
}

window.fecharModalAtivoComProtecao = fecharModalAtivoComProtecao;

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
    showToast('Senha alterada com sucesso! Faça login novamente.', 'success');
    kpResetarFormSenha();
    // Trocar a senha invalida o token atual no servidor — desloga para evitar
    // que a próxima ação falhe com uma mensagem confusa de "sessão expirada".
    setTimeout(() => logout(), 1200);
  } catch (e) {
    showToast(e.message || 'Erro ao alterar senha', 'error');
  } finally {
    btn.disabled = false; btn.textContent = 'Alterar Senha';
  }
}

// O fechamento com Esc é tratado em um único listener global no final do
// Sistema_RQShop.html (fecha modal + dropdowns do topnav + user menu).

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
    'menu-link-condicoesPagamento': isFinanceiro,
    'menu-link-fornecedores': isCompras,
    'menu-link-produtos':     isEstoque,
    'menu-link-estoque':      isEstoque,
    'menu-link-vendas':       isVendas,
    'menu-link-clientes':     isVendas,
    'menu-link-paises':       isSupervisor,
    'menu-link-estados':      isSupervisor,
    'menu-link-cidades':      isSupervisor,
    'menu-item-backup':       isAdmin,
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

  /* Menu lateral: grupo sem nenhum item visível some. */
  document.querySelectorAll('#kSidebarEl .k-group').forEach((g) => {
    const algumVisivel = Array.from(g.querySelectorAll('.k-sub-item')).some((it) => it.style.display !== 'none');
    g.style.display = algumVisivel ? '' : 'none';
  });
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

// Browsers suspendem timers (setTimeout) de abas em segundo plano — o refresh agendado em
// iniciarAvisoSessao pode não disparar se o usuário deixar o ERP aberto e minimizado. Ao voltar
// o foco, reavaliamos o token: se já expirou, desloga; se está perto de expirar, renova na hora.
let _revalidandoSessao = false;
async function _revalidarSessaoAoFocar() {
  if (document.visibilityState !== 'visible' || _revalidandoSessao) return;
  const token = localStorage.getItem(tokenStorageKey);
  if (!token) return;
  _revalidandoSessao = true;
  try {
    const { exp } = JSON.parse(atob(token.split('.')[1]));
    const restanteMs = exp * 1000 - Date.now();
    if (restanteMs <= 0) { logout(); return; }
    if (restanteMs < 10 * 60 * 1000) { // menos de 10 min restantes: renova imediatamente
      const res = await fetchJson(`${API_BASE_URL}/auth/refresh`, { method: 'POST' });
      if (res.token) { localStorage.setItem(tokenStorageKey, res.token); iniciarAvisoSessao(); }
    }
  } catch { /* token malformado ou refresh falhou — o próximo request trata o 401 */ }
  finally { _revalidandoSessao = false; }
}
document.addEventListener('visibilitychange', _revalidarSessaoAoFocar);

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

// Quantidades vêm do banco como DECIMAL com 3 casas ("20.000") — exibidas cruas, viravam
// "vinte mil" para quem lê em pt-BR. Mostra só as casas que existem: 20, 1,5, 0,25.
function formatQtd(v) {
  return Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
}

// Percentual com vírgula decimal (pt-BR): 2,50% — toFixed() gerava "2.50%".
function formatPct(v, casas = 2) {
  return `${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;
}

// Data "AAAA-MM-DD" (coluna DATE) como meia-noite LOCAL. new Date("AAAA-MM-DD") seria meia-noite
// UTC — no Brasil, 21h do dia anterior: uma conta vencendo hoje apareceria como vencida.
function _dataLocal(v) {
  if (!v) return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [a, m, d] = v.split('-').map(Number);
    return new Date(a, m - 1, d);
  }
  return new Date(v);
}

function formatDate(v) {
  if (!v) return '—';
  // Datas "puras" (YYYY-MM-DD, sem horário) são interpretadas pelo JS como UTC meia-noite;
  // em fusos negativos (Brasil) isso mostra o dia anterior. Forçamos meia-noite LOCAL nesse caso.
  const d = typeof v === 'string' && !v.includes('T') ? new Date(`${v}T00:00:00`) : new Date(v);
  return isNaN(d.getTime()) ? escapeHtml(v) : d.toLocaleDateString('pt-BR');
}

// "AAAA-MM-DD" do dia LOCAL do navegador (toISOString() converteria para UTC e, à noite no
// Brasil, já devolveria o dia seguinte).
const _hojeLocalISO = () => new Date().toLocaleDateString('sv-SE');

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

// Timeout padrão das chamadas à API. Sem isto, uma request que "pendura" (backend travado,
// rede caída sem RST) deixa o botão em "Aguarde..." para sempre — o withLoading só libera
// no finally de uma Promise que nunca resolve.
const FETCH_TIMEOUT_MS = 15000;

// fetch com AbortController — aborta após timeoutMs e traduz o AbortError numa mensagem clara.
async function fetchComTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('O servidor demorou a responder. Tente novamente.');
    throw new Error('Não foi possível conectar ao backend. Verifique se o servidor está rodando.');
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...getAuthHeaders(), ...(options.headers || {}) };
  const response = await fetchComTimeout(url, { ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) { logout(); throw new Error('Sessão expirada. Faça login novamente.'); }
    if (response.status === 403) throw new Error(body.error || 'Acesso negado: seu perfil não tem permissão para esta ação.');
    throw new Error(body.error || response.statusText || 'Erro de rede');
  }
  return body;
}

// Upload de arquivo via multipart/form-data — não usa fetchJson porque o Content-Type
// (com o boundary do multipart) precisa ser definido automaticamente pelo browser.
// Timeout maior: upload de CSV grande pode legitimamente demorar mais que uma request normal.
async function uploadArquivo(url, file, campo = 'arquivo') {
  const formData = new FormData();
  formData.append(campo, file);
  const response = await fetchComTimeout(url, { method: 'POST', headers: getAuthHeaders(), body: formData }, 60000);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) { logout(); throw new Error('Sessão expirada. Faça login novamente.'); }
    throw new Error(body.error || response.statusText || 'Erro de rede');
  }
  return body;
}

function _mostrarResultadoImportacao(res) {
  const msg = `${res.importados} registro(s) importado(s)` + (res.erros.length ? ` — ${res.erros.length} com erro (veja o console)` : '');
  showToast(msg, res.erros.length ? 'warning' : 'success');
  if (res.erros.length) console.warn('Erros na importação CSV:', res.erros);
  // Saldo da planilha ignorado (só supervisor lança saldo inicial, como inventário no Kardex).
  if (res.avisos?.length) {
    showToast(`${res.avisos.length} produto(s) importado(s) com saldo 0 — o saldo da planilha só é aceito de um supervisor (inventário)`, 'warning');
    console.warn('Avisos da importação CSV:', res.avisos);
  }
}

function importarProdutosCsv(inputEl) {
  const file = inputEl.files[0];
  if (!file) return;
  uploadArquivo(`${API_BASE_URL}/api/produtos/importar-csv`, file)
    .then((res) => {
      _mostrarResultadoImportacao(res);
      inputEl.value = '';
      carregarProdutos().then(() => { renderizarProdutosTabela(); renderizarEstoque(); });
    })
    .catch((e) => showToast(e.message, 'error'));
}

function importarClientesCsv(inputEl) {
  const file = inputEl.files[0];
  if (!file) return;
  uploadArquivo(`${API_BASE_URL}/api/clientes/importar-csv`, file)
    .then((res) => {
      _mostrarResultadoImportacao(res);
      inputEl.value = '';
      carregarClientes().then(() => renderizarClientesHistory());
    })
    .catch((e) => showToast(e.message, 'error'));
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

function somenteDigitos(valor, max = Infinity) {
  return String(valor ?? '').replace(/\D/g, '').slice(0, max);
}

function formatarCPF(valor) {
  const n = somenteDigitos(valor, 11);
  return n
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/^(\d{3})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3-$4');
}

function formatarCNPJ(valor) {
  const n = somenteDigitos(valor, 14);
  return n
    .replace(/^(\d{2})(\d)/, '$1.$2')
    .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/^(\d{2})\.(\d{3})\.(\d{3})(\d)/, '$1.$2.$3/$4')
    .replace(/^(\d{2})\.(\d{3})\.(\d{3})\/(\d{4})(\d)/, '$1.$2.$3/$4-$5');
}

function formatarCpfCnpj(valor) {
  const n = somenteDigitos(valor, 14);
  if (!n) return '';
  return n.length <= 11 ? formatarCPF(n) : formatarCNPJ(n);
}

function formatarCEP(valor) {
  const n = somenteDigitos(valor, 8);
  return n.replace(/^(\d{5})(\d)/, '$1-$2');
}

function formatarTelefone(valor) {
  const n = somenteDigitos(valor, 11);
  if (n.length <= 10) {
    return n
      .replace(/^(\d{2})(\d)/, '($1) $2')
      .replace(/^(\(\d{2}\) \d{4})(\d)/, '$1-$2');
  }
  return n
    .replace(/^(\d{2})(\d)/, '($1) $2')
    .replace(/^(\(\d{2}\) \d{5})(\d)/, '$1-$2');
}

function _aplicarMascaraInput(id, formatter, maxLength) {
  const el = document.getElementById(id);
  if (!el || el.dataset.maskBound === 'true') return;
  el.maxLength = maxLength;
  el.value = formatter(el.value);
  el.addEventListener('input', () => {
    el.value = formatter(el.value);
  });
  el.dataset.maskBound = 'true';
}

// CPF ou CNPJ conforme o select de tipo de pessoa do mesmo formulário (sem select, decide
// pela quantidade de dígitos). Pessoa física nunca recebe um número formatado como CNPJ.
function _formatarDocPorTipo(tipoId, valor) {
  const tipo = document.getElementById(tipoId)?.value;
  if (tipo === 'JURIDICA') return formatarCNPJ(valor);
  if (tipo === 'FISICA') return formatarCPF(valor);
  return formatarCpfCnpj(valor);
}

function aplicarMascarasCadastro() {
  [
    ['cpfCnpjCliente', 'tipoPessoaCliente'],
    ['cnpjFornecedor', 'tipoFornecedor'],
    ['ec_cpf', 'ec_tipo'],
  ].forEach(([id, tipoId]) => _aplicarMascaraInput(id, (v) => _formatarDocPorTipo(tipoId, v), 18));

  [
    ['cpfColab', formatarCPF, 14],
    ['ef2_doc', formatarCPF, 14],
  ].forEach(([id, fn, max]) => _aplicarMascaraInput(id, fn, max));

  [
    ['cepCliente', formatarCEP, 9],
    ['cepFornecedor', formatarCEP, 9],
    ['cepColab', formatarCEP, 9],
    ['ec_cep', formatarCEP, 9],
    ['ef2_cep', formatarCEP, 9],
  ].forEach(([id, fn, max]) => _aplicarMascaraInput(id, fn, max));

  // Códigos numéricos: só dígitos, no tamanho exato que o backend valida.
  [
    ['cnhColab', 11], ['ef2_cnh', 11],
    ['cidadeCodigoIbge', 7], ['ecid_ibge', 7],
    ['cidadeDdd', 2], ['ecid_ddd', 2],
    ['estadoCodigoIbge', 2], ['ee_ibge', 2],
    ['paisDdi', 3], ['ep_ddi', 3],
    ['paisCodigoIbge', 4], ['ep_ibge', 4],
  ].forEach(([id, max]) => _aplicarMascaraInput(id, (v) => somenteDigitos(v, max), max));

  // Siglas: só letras, em maiúsculas (UF "PR", país "BRA", moeda "BRL").
  [
    ['estadoUf', 2], ['ee_uf', 2],
    ['paisSigla', 3], ['ep_sigla', 3],
    ['paisMoeda', 3], ['ep_moeda', 3],
  ].forEach(([id, max]) => _aplicarMascaraInput(id, (v) => String(v ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, max), max));

  [
    ['foneCliente', formatarTelefone, 15],
    ['celularCliente', formatarTelefone, 15],
    ['telefoneFornecedor', formatarTelefone, 15],
    ['foneColab', formatarTelefone, 15],
    ['ec_fone', formatarTelefone, 15],
    ['ec_celular', formatarTelefone, 15],
    ['ef2_fone', formatarTelefone, 15],
  ].forEach(([id, fn, max]) => _aplicarMascaraInput(id, fn, max));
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
  marcas: 'Marcas', grupos: 'Grupos / Categorias',
  clientes: 'Clientes', fornecedores: 'Fornecedores',
  colaboradores: 'Colaboradores', usuarios: 'Usuários',
  paises: 'Países', estados: 'Estados', cidades: 'Cidades',
  contasPagar: 'Contas a Pagar', contasReceber: 'Contas a Receber', relatorios: 'Relatórios',
  condicoesPagamento: 'Condições de Pagamento',
  orcamentos: 'Orçamentos', pedidosCompra: 'Pedidos de Compra', compras: 'Compras (Notas de Entrada)',
  backup: 'Backup',
};

// Permissões por seção — [grupo, subitem] para kanekoTemTopbar
const _PERM_SECAO = {
  clientes:      ['cadastros',  'clientes'],
  fornecedores:  ['cadastros',  'fornecedores'],
  colaboradores: ['sistema',    'colaboradores'],
  produtos:      ['cadastros',  'produtos'],
  marcas:        ['cadastros',  'produtos'],
  grupos:        ['cadastros',  'produtos'],
  paises:        ['cadastros',  'localidades'],
  estados:       ['cadastros',  'localidades'],
  cidades:       ['cadastros',  'localidades'],
  vendas:        ['operacoes',  'vendas'],
  estoque:       ['operacoes',  'estoque'],
  contasPagar:   ['financeiro', 'contasPagar'],
  contasReceber: ['financeiro', 'contasReceber'],
  condicoesPagamento: ['financeiro', 'condicoesPagamento'],
  relatorios:    ['sistema',    'relatorios'],
  usuarios:      ['sistema',    'usuarios'],
  orcamentos:    ['operacoes',  'orcamentos'],
  pedidosCompra: ['operacoes',  'pedidosCompra'],
  compras:       ['operacoes',  'compras'],
};

const _SECAO_GRUPO = {
  clientes: 'cadastros', fornecedores: 'cadastros', produtos: 'cadastros', marcas: 'cadastros', grupos: 'cadastros',
  paises: 'cadastros', estados: 'cadastros', cidades: 'cadastros',
  vendas: 'operacoes', estoque: 'operacoes', orcamentos: 'operacoes', pedidosCompra: 'operacoes', compras: 'operacoes',
  contasPagar: 'financeiro', contasReceber: 'financeiro', condicoesPagamento: 'financeiro',
  colaboradores: 'sistema', relatorios: 'sistema', usuarios: 'sistema',
};

function toggleGrupo(id) {
  const sub  = document.getElementById('grupo-' + id);
  const btn  = sub && sub.previousElementSibling;
  if (!sub) return;
  const aberto = sub.classList.toggle('aberto');
  if (btn) btn.classList.toggle('aberto', aberto);
}

function _setMenuAtivo(secao) {
  // Topbar: só "Painel Principal" é desta página (os outros dashboards são páginas próprias).
  document.getElementById('menu-link-dashboard')?.classList.toggle('active', !secao || secao === 'dashboard');
  // Menu lateral: marca o item e abre o grupo dele.
  if (typeof kanekoMarcarItemSidebar === 'function') kanekoMarcarItemSidebar(secao);
}

// Dashboards no topbar: mostra só os que o perfil pode ver.
function kanekoMontarDashboardsTopnav() {
  const perfil = currentUser?.perfil;
  document.querySelectorAll('#topnav [data-dashboard]').forEach((a) => {
    a.style.display = kanekoTemDashboard(perfil, a.dataset.dashboard) ? '' : 'none';
  });
}

function _setTopbarSecao(nome) {
  const el = document.getElementById('topbarSecaoNome');
  if (el) el.textContent = nome || '';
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
    paises:        () => carregarLocalidades(),
    estados:       () => carregarLocalidades(),
    cidades:       () => carregarLocalidades(),
    usuarios:      () => { carregarFuncionarios(); carregarPerfis(); carregarUsuarios(); },
    contasPagar:   () => carregarContasPagar(),
    contasReceber: () => carregarContasReceber(),
    condicoesPagamento: () => { carregarFormasPagamento(); carregarCondicoesPagamento(); },
    relatorios:    () => { carregarAtividades(); carregarAuditoria(); carregarRelatorioVendas(); },
    orcamentos:    () => carregarOrcamentos(),
    pedidosCompra: () => carregarPedidosCompra(),
    compras:       () => carregarCompras(),
    estoque:       () => carregarProdutos().then(renderizarEstoque),
    produtos:      () => { carregarUnidadesMedida(); return carregarProdutos().then(() => { renderizarProdutosTabela(); renderizarEstoque(); }); },
    marcas:        () => carregarMarcasGrupos(),
    grupos:        () => carregarMarcasGrupos(),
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
  setTableLoading('inventoryBody', 4);
  setTableLoading('produtosBody', 6);
  setTableLoading('fornecedoresBody', 8);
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
  // Zero clientes é um número válido — antes caía no '—' e parecia dado faltando.
  const totalCli      = r ? parseInt(r.total_clientes || 0) : (paginacao.clientes?.total ?? appState.clientes?.length ?? 0);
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

  // ── M5: Contas a Pagar × a Receber (rosca) ───────────────────────────────
  const pagarTotal   = parseFloat(r?.contas_pagar_pendentes?.total || 0);
  const receberTotal = parseFloat(r?.contas_receber_pendentes?.total || 0);
  const segContas = [
    { value: pagarTotal,   color: 'var(--danger)',  label: 'A Pagar' },
    { value: receberTotal, color: 'var(--success)', label: 'A Receber' },
  ];
  const donutContasEl = document.getElementById('donutContas');
  if (donutContasEl) donutContasEl.innerHTML = _drawDonut(segContas, 100, 16);
  const legendaContasEl = document.getElementById('legendaContas');
  if (legendaContasEl) legendaContasEl.innerHTML = _legendaDonut(segContas, formatCurrency);

  // ── M6: Vendas por categoria (barras) ────────────────────────────────────
  const chartGrupoEl = document.getElementById('chartVendasGrupo');
  if (chartGrupoEl) {
    const porGrupo = (r?.vendas_por_grupo || []).map((g) => ({ v: parseFloat(g.total || 0), label: g.grupo }));
    chartGrupoEl.innerHTML = porGrupo.length ? _drawBars(porGrupo, 300, 90) : '';
  }

  // ── M7: Estoque por status (rosca) ───────────────────────────────────────
  const zerados   = appState.produtos.filter((p) => parseFloat(p.saldo_atual || 0) <= 0).length;
  const criticosEstoque = appState.produtos.filter((p) => {
    const saldo = parseFloat(p.saldo_atual || 0);
    return saldo > 0 && saldo <= parseFloat(p.estoque_minimo || 0);
  }).length;
  const saudaveis = Math.max(0, appState.produtos.length - zerados - criticosEstoque);
  const segEstoque = [
    { value: saudaveis,      color: 'var(--success)', label: 'Saudável' },
    { value: criticosEstoque, color: 'var(--warning)', label: 'Crítico' },
    { value: zerados,        color: 'var(--danger)',  label: 'Zerado' },
  ];
  const donutEstoqueEl = document.getElementById('donutEstoque');
  if (donutEstoqueEl) donutEstoqueEl.innerHTML = _drawDonut(segEstoque, 100, 16);
  const legendaEstoqueEl = document.getElementById('legendaEstoque');
  if (legendaEstoqueEl) legendaEstoqueEl.innerHTML = _legendaDonut(segEstoque, (v) => `${v} un.`);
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

// Gráfico de rosca (donut) em SVG puro — mesma técnica dos gauges do dashboard
// (círculos concêntricos com stroke-dasharray), só que com vários segmentos coloridos
// em vez de um único valor percentual.
function _drawDonut(segments, size = 100, strokeWidth = 16) {
  const total = segments.reduce((s, seg) => s + Math.max(0, seg.value), 0);
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const cx = size / 2, cy = size / 2;
  if (total <= 0) {
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" style="stroke:var(--border)" stroke-width="${strokeWidth}"/>`;
  }
  let acumulado = 0;
  const arcos = segments.filter((seg) => seg.value > 0).map((seg) => {
    const frac = seg.value / total;
    const dash = (frac * circ).toFixed(1);
    const offset = (-acumulado * circ).toFixed(1);
    acumulado += frac;
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" style="stroke:${seg.color}" stroke-width="${strokeWidth}"
      stroke-dasharray="${dash} ${circ.toFixed(1)}" stroke-dashoffset="${offset}"
      transform="rotate(-90 ${cx} ${cy})"><title>${escapeHtml(seg.label)}</title></circle>`;
  });
  return arcos.join('');
}

// Legenda simples (bolinha colorida + rótulo + valor) para acompanhar um _drawDonut.
function _legendaDonut(segments, formatarValor) {
  const total = segments.reduce((s, seg) => s + Math.max(0, seg.value), 0);
  return segments.map((seg) => {
    const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0;
    return `<div class="dash-legend-item">
      <span class="dash-legend-dot" style="background:${seg.color}"></span>
      <span class="dash-legend-label">${escapeHtml(seg.label)}</span>
      <span class="dash-legend-val">${formatarValor ? formatarValor(seg.value) : seg.value} (${pct}%)</span>
    </div>`;
  }).join('');
}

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
        <p style="margin:0 0 12px;font-size:.85rem;color:var(--muted)">Margem média geral: <strong style="color:var(--text)">${formatPct(mediaGeral, 1)}</strong> — baseado em ${comMargem.length} produto(s) com custo cadastrado</p>
        <table class="history-table" style="width:100%;font-size:.85rem">
          <thead><tr><th>Produto</th><th>Preço Venda</th><th>Custo Médio</th><th>Margem</th></tr></thead>
          <tbody>
            ${comMargem.slice(0, 15).map((p) => {
              const cls = p.margem >= 30 ? 'success' : p.margem >= 10 ? 'warning' : 'danger';
              return `<tr>
                <td>${escapeHtml(p.produto)}</td>
                <td>${formatCurrency(p.preco_venda)}</td>
                <td>${formatCurrency(p.custo_medio)}</td>
                <td><span class="status ${cls}" style="font-size:.75rem">${formatPct(p.margem, 1)}</span></td>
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
  // Produto com baixa dada (INATIVO) não deve aparecer na tela de Estoque — ela é sobre
  // o inventário ativo; para vê-lo/reativá-lo, use a tela de Produtos.
  const lista = (appState.produtos || []).filter((p) => p.status !== 'INATIVO');
  if (!lista.length) { tbody.innerHTML = '<tr><td colspan="4" class="empty">Nenhum produto ativo em estoque</td></tr>'; _atualizarResumoEstoque(); return; }
  tbody.innerHTML = lista.map((p) => {
    const s = parseFloat(p.saldo_atual||0), m = parseFloat(p.estoque_minimo||0);
    const cls  = s > m*2 ? 'success' : s > m ? 'warning' : 'danger';
    const txt  = s > m*2 ? 'Normal'  : s > m ? 'Atenção' : 'Crítico';
    return `<tr>
      <td>${escapeHtml(p.produto)}</td>
      <td>${formatCurrency(p.preco_venda)}</td>
      <td>${escapeHtml(String(s))} un.<div class="progress"><div style="width:${Math.min((s/Math.max(m*3,1))*100,100)}%"></div></div></td>
      <td><span class="status ${cls}">${txt}</span></td>
    </tr>`;
  }).join('');
  _atualizarResumoEstoque();
}

// ─── PRODUTOS (CRUD) ───────────────────────────────────────────────────────────

function renderizarProdutosTabela() {
  const tbody = document.getElementById('produtosBody');
  if (!tbody) return;
  if (!appState.produtos.length) { tbody.innerHTML = '<tr><td colspan="6" class="empty">Nenhum produto cadastrado</td></tr>'; return; }
  const podeEditar = ['ADMIN','SUPERVISOR','ESTOQUE','COMPRAS'].includes(currentUser?.perfil);
  // Kardex: a API só libera para quem trabalha com estoque.
  const podeKardex = kanekoTemTopbar(currentUser?.perfil, 'operacoes', 'estoque');
  // Sem coluna de botões: clicar na linha abre a edição (Kardex, Dar Baixa e Apagar ficam
  // dentro dela). Quem não edita mas consulta estoque abre direto o Kardex.
  const abrir = podeEditar ? 'editarProduto' : podeKardex ? 'mostrarMovimentosEstoque' : null;
  const dica  = podeEditar ? 'Clique para editar' : 'Clique para ver o Kardex';
  tbody.innerHTML = appState.produtos.map((p) => {
    const s = parseFloat(p.saldo_atual||0), m = parseFloat(p.estoque_minimo||0);
    const cls = s > m*2 ? 'success' : s > m ? 'warning' : 'danger';
    const clique = abrir
      ? ` class="linha-clicavel" tabindex="0" title="${dica}" onclick="${abrir}(${p.id_produto})"
          onkeydown="if(event.key==='Enter'){event.preventDefault();${abrir}(${p.id_produto})}"`
      : '';
    return `<tr${clique}>
      <td>${escapeHtml(p.produto)}</td>
      <td>${escapeHtml(p.unidade||'—')}</td>
      <td>${formatCurrency(p.preco_venda)}</td>
      <td><span class="status ${cls}" style="font-size:.75rem;padding:.2rem .5rem">${escapeHtml(String(s))}</span></td>
      <td>${formatQtd(p.estoque_minimo)}</td>
      <td>${escapeHtml(p.status||'ATIVO')}</td>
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
  // Preços são opcionais (podem ser definidos depois); vazio é gravado como 0.
  const estoqueMinVal = document.getElementById('estoqueMinimoInput').value;
  if (!estoqueMinVal) { showToast('Estoque Mínimo é obrigatório', 'error'); return; }
  await withLoading(event, async () => {
    const dados = {
      produto:        document.getElementById('descProd').value,
      unidade:        document.getElementById('undProd').value,
      preco_venda:    parseFloat(document.getElementById('precoVendaProd').value||0),
      custo_medio:    parseFloat(document.getElementById('precoCustoProd').value||0),
      estoque_minimo: parseFloat(document.getElementById('estoqueMinimoInput').value||0),
      id_marca:       parseInt(document.getElementById('marcaProd')?.value||0) || null,
      id_grupo:       parseInt(document.getElementById('grupoProd')?.value||0) || null,
      status:         document.getElementById('statusProdutoForm').value,
    };
    try {
      const criado = await fetchJson(`${API_BASE_URL}/api/produtos`, { method: 'POST', body: JSON.stringify(dados) });
      const aposCadastrar = _aposCadastrarProduto;
      _aposCadastrarProduto = null;
      if (aposCadastrar) {
        showToast('Produto cadastrado e incluído na compra.');
        await aposCadastrar(criado.id_produto);
      } else {
        showToast('Produto cadastrado! A entrada no estoque vem pela Compra ou por Estoque → Ajuste de Estoque.');
      }
      fecharModalCadastroProduto(true);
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
  const senha = await confirmarAcaoComSenha(`Excluir produto "${p ? p.produto : id_produto}"? Esta ação não pode ser desfeita.`, 'Excluir Produto');
  if (!senha) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/produtos/${id_produto}`, { method: 'DELETE', body: JSON.stringify({ senha }) });
    showToast('Produto removido!');
    await carregarProdutos();
    renderizarProdutosTabela();
    renderizarEstoque();
    renderizarSelectProdutos();
    renderizarDashboard();
  } catch (err) { showToast(err.message || 'Erro ao remover produto', 'error'); }
}

// "Dar baixa": alternativa a excluir quando o produto já tem histórico (venda,
// estoque, pedido de compra) e por isso não pode ser removido de verdade — inativa
// o produto (some das telas de venda/orçamento/estoque), preservando o histórico.
async function darBaixaProduto(id_produto) {
  const p = appState.produtos.find((x) => x.id_produto === id_produto);
  const senha = await confirmarAcaoComSenha(
    `Dar baixa no produto "${p ? p.produto : id_produto}"? Ele deixa de aparecer em vendas, orçamentos e estoque, mas o histórico é mantido.`,
    'Dar Baixa no Produto'
  );
  if (!senha) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/produtos/${id_produto}/baixa`, { method: 'POST', body: JSON.stringify({ senha }) });
    showToast('Baixa realizada — produto inativado!');
    await carregarProdutos();
    renderizarProdutosTabela();
    renderizarEstoque();
    renderizarSelectProdutos();
    renderizarDashboard();
  } catch (err) { showToast(err.message || 'Erro ao dar baixa no produto', 'error'); }
}

async function reativarProduto(id_produto) {
  const p = appState.produtos.find((x) => x.id_produto === id_produto);
  if (!(await confirmarAcao(`Reativar o produto "${p ? p.produto : id_produto}"? Ele volta a aparecer em vendas, orçamentos e estoque.`, 'Reativar Produto'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/produtos/${id_produto}/reativar`, { method: 'POST' });
    showToast('Produto reativado!');
    await carregarProdutos();
    renderizarProdutosTabela();
    renderizarEstoque();
    renderizarSelectProdutos();
    renderizarDashboard();
  } catch (err) { showToast(err.message || 'Erro ao reativar produto', 'error'); }
}

// ─── FORNECEDORES ──────────────────────────────────────────────────────────────

function renderizarFornecedores() {
  const tbody = document.getElementById('fornecedoresBody');
  if (!tbody) return;
  if (!appState.fornecedores.length) { tbody.innerHTML = '<tr><td colspan="8" class="empty">Nenhum fornecedor cadastrado</td></tr>'; return; }
  // Colunas na mesma ordem do cadastro: tipo, razão social/fantasia, cidade, telefone, e-mail, documento, condição.
  tbody.innerHTML = appState.fornecedores.map((f) => `
    <tr>
      <td><span class="status ${f.tipo === 'FISICA' ? 'warning' : 'success'}" style="font-size:.72rem;padding:.15rem .5rem">${f.tipo === 'FISICA' ? 'PF' : 'PJ'}</span></td>
      <td>${escapeHtml(f.fornecedor)}${f.nome_fantasia ? `<br><span style="font-size:.78rem;color:var(--muted)">${escapeHtml(f.nome_fantasia)}</span>` : ''}</td>
      <td>${f.cidade ? `${escapeHtml(f.cidade)}${f.uf ? `/${escapeHtml(f.uf)}` : ''}` : '—'}</td>
      <td>${escapeHtml(formatarTelefone(f.telefone) || '—')}</td>
      <td>${escapeHtml(f.email||'—')}</td>
      <td>${escapeHtml(formatarCpfCnpj(f.cpf_cnpj) || '—')}</td>
      <td>${escapeHtml(f.condicao_pagamento || 'À vista')}</td>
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

// Documento conforme o tipo de pessoa: CPF + RG (Física) ou CNPJ + Inscrição Estadual
// (Jurídica). Serve ao cadastro e à edição de cliente — antes o campo dizia "CPF/CNPJ" com
// exemplo de CPF mesmo para empresa, diferente do Fornecedor.
function ajustarDocumentoPorTipo(tipoId, docId, rgId, { trocou = false } = {}) {
  const pf = document.getElementById(tipoId)?.value !== 'JURIDICA';
  const rotulo = (el, texto) => {
    const lab = el && (document.querySelector(`label[for="${el.id}"]`) || el.closest('.cf-field,.field')?.querySelector('label'));
    if (!lab) return;
    const req = lab.querySelector('.cf-req') ? ' <span class="cf-req">*</span>' : '';
    lab.innerHTML = `${texto}${req}`;
  };
  const doc = document.getElementById(docId);
  const rg = document.getElementById(rgId);
  rotulo(doc, pf ? 'CPF:' : 'CNPJ:');
  rotulo(rg, pf ? 'RG:' : 'Inscrição Estadual:');
  if (doc) {
    doc.placeholder = pf ? '000.000.000-00' : '00.000.000/0000-00';
    doc.maxLength = pf ? 14 : 18;
    // Ao abrir (edição) só reformata; apagar documento incompatível só quando o usuário troca o tipo.
    if (!trocou) doc.value = formatarCpfCnpj(doc.value);
    else doc.value = _docCompativel(doc.value, pf) ? (pf ? formatarCPF(doc.value) : formatarCNPJ(doc.value)) : '';
  }
  if (rg) rg.placeholder = pf ? 'Número do RG' : 'Número ou ISENTO';
}
// Um CNPJ não "vira" CPF cortando dígitos (nem o contrário): ao trocar o tipo de pessoa,
// documento incompatível é apagado para ser digitado de novo.
function _docCompativel(valor, pf) {
  const n = somenteDigitos(valor).length;
  return pf ? n <= 11 : n !== 11;
}
const ajustarTipoCliente = (trocou = false) => ajustarDocumentoPorTipo('tipoPessoaCliente', 'cpfCnpjCliente', 'rgInscricaoCliente', { trocou });

// Rótulos e placeholders do formulário conforme Físico (PF) ou Jurídico (PJ).
function ajustarTipoFornecedor(trocou = false) {
  const pf = document.getElementById('tipoFornecedor')?.value === 'FISICA';
  const req = ' <span class="cf-req">*</span>';
  const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
  set('lblNomeFornecedor', (pf ? 'Nome Completo:' : 'Razão Social:') + req);
  set('lblFantasiaFornecedor', pf ? 'Apelido / Nome Comercial:' : 'Nome Fantasia:');
  set('lblDocFornecedor', (pf ? 'CPF:' : 'CNPJ:') + req);
  set('lblIeFornecedor', pf ? 'RG:' : 'Inscrição Estadual:');
  const ph = (id, txt) => { const el = document.getElementById(id); if (el) el.placeholder = txt; };
  ph('nomeFornecedor', pf ? 'Nome completo do fornecedor' : 'Razão social da empresa');
  ph('cnpjFornecedor', pf ? '000.000.000-00' : '00.000.000/0000-00');
  ph('ieFornecedor', pf ? 'Número do RG' : 'Número ou ISENTO');
  const doc = document.getElementById('cnpjFornecedor');
  if (doc) {
    doc.maxLength = pf ? 14 : 18;
    if (!trocou) doc.value = formatarCpfCnpj(doc.value);
    else doc.value = _docCompativel(doc.value, pf) ? (pf ? formatarCPF(doc.value) : formatarCNPJ(doc.value)) : '';
  }
}

// Cadastro (POST) e edição (PUT) usam o mesmo formulário — idFornecedorEdicao define qual.
async function cadastrarFornecedor(event) {
  event.preventDefault();
  const valor = (id) => (document.getElementById(id)?.value || '').trim();
  const idEdicao = valor('idFornecedorEdicao');
  const tipo = valor('tipoFornecedor') || 'JURIDICA';
  const pf = tipo === 'FISICA';
  const doc = somenteDigitos(valor('cnpjFornecedor'), 14);

  if (!valor('nomeFornecedor'))         { showToast(pf ? 'Nome completo é obrigatório' : 'Razão social é obrigatória', 'error'); return; }
  if (!valor('enderFornecedor'))        { showToast('Endereço é obrigatório', 'error'); return; }
  if (!valor('bairroFornecedor'))       { showToast('Bairro é obrigatório', 'error'); return; }
  if (!valor('cepFornecedor'))          { showToast('CEP é obrigatório', 'error'); return; }
  if (!validarCEP(valor('cepFornecedor'))) { showToast('CEP inválido — use formato 00000-000', 'error'); return; }
  if (!valor('telefoneFornecedor'))     { showToast('Telefone/celular é obrigatório', 'error'); return; }
  if (!validarTelefone(valor('telefoneFornecedor'))) { showToast('Telefone inválido — use (XX) XXXX-XXXX ou (XX) XXXXX-XXXX', 'error'); return; }
  if (!valor('emailFornecedor'))        { showToast('E-mail é obrigatório', 'error'); return; }
  if (!validarEmail(valor('emailFornecedor'))) { showToast('E-mail inválido', 'error'); return; }
  if (!doc)                             { showToast(`${pf ? 'CPF' : 'CNPJ'} é obrigatório`, 'error'); return; }
  if (doc.length !== (pf ? 11 : 14))    { showToast(pf ? 'Pessoa física: informe um CPF (11 dígitos)' : 'Pessoa jurídica: informe um CNPJ (14 dígitos)', 'error'); return; }
  if (!validarCpfCnpj(doc))             { showToast(`${pf ? 'CPF' : 'CNPJ'} inválido — verifique os dígitos`, 'error'); return; }

  const dados = {
    tipo,
    fornecedor:            valor('nomeFornecedor'),
    nome_fantasia:         valor('fantasiaFornecedor') || null,
    logradouro:            valor('enderFornecedor'),
    numero:                valor('numeroFornecedor') || null,
    complemento:           valor('complFornecedor') || null,
    bairro:                valor('bairroFornecedor'),
    cep:                   somenteDigitos(valor('cepFornecedor'), 8),
    id_cidade:             parseInt(valor('cidadeFornecedor'), 10) || null,
    telefone:              somenteDigitos(valor('telefoneFornecedor'), 11),
    email:                 valor('emailFornecedor'),
    cpf_cnpj:              doc,
    registro_geral:        valor('ieFornecedor') || null,
    id_condicao_pagamento: parseInt(valor('condPagtoFornecedor'), 10) || null,
    status:                idEdicao ? (valor('statusFornecedor') || 'ATIVO') : 'ATIVO',
  };
  await withLoading(event, async () => {
    try {
      if (idEdicao) {
        await fetchJson(`${API_BASE_URL}/api/fornecedores/${idEdicao}`, { method: 'PUT', body: JSON.stringify(dados) });
        showToast('Fornecedor atualizado!');
      } else {
        await fetchJson(`${API_BASE_URL}/api/fornecedores`, { method: 'POST', body: JSON.stringify(dados) });
        showToast('Fornecedor cadastrado com sucesso!');
      }
      fecharModalCadastroFornecedor(true);
      await carregarFornecedores();
    } catch (err) { showToast(err.message || 'Erro ao salvar fornecedor', 'error'); }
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

  document.getElementById('cidadeCliente').value = '';
  document.getElementById('cidadeCliente_nome').value = '';
  document.getElementById('estadoCliente').value = '';

  const codIbge = document.getElementById('codIbgeCidadeCliente');
  if (codIbge) codIbge.value = '';

  selecionarCondicaoEm('condicaoPagamentoCliente')(null);
  ajustarTipoCliente();

  document.getElementById('modalCadastroCliente').style.display = 'flex';
  aplicarMascarasCadastro();
  marcarModalComoLimpo('modalCadastroCliente');
}

function atualizarCodIbgeCliente(id_cidade) {
  const el = document.getElementById('codIbgeCidadeCliente');
  if (!el) return;
  const cidade = (appState.cidades || []).find((c) => String(c.id_cidade) === String(id_cidade));
  el.value = cidade?.codigo_ibge || '';
}

function fecharModalCadastroCliente(force = false) {
  return fecharModalFormulario('modalCadastroCliente', { force });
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
  const docVal    = document.getElementById('cpfCnpjCliente').value;
  const emailVal  = document.getElementById('emailCliente').value;
  const foneVal   = document.getElementById('foneCliente').value;
  const celularVal= document.getElementById('celularCliente').value;
  const cepVal    = document.getElementById('cepCliente').value;
  if (docVal && !validarCpfCnpj(docVal)) { showToast('CPF ou CNPJ inválido — verifique os dígitos', 'error'); return; }
  if (!emailVal)                   { showToast('E-mail é obrigatório', 'error'); return; }
  if (!validarEmail(emailVal))     { showToast('E-mail inválido', 'error'); return; }
  if (!foneVal && !celularVal)     { showToast('Informe telefone ou celular', 'error'); return; }
  if (!validarTelefone(foneVal))   { showToast('Telefone inválido — use formato (XX) XXXXX-XXXX', 'error'); return; }
  if (!validarTelefone(celularVal)){ showToast('Celular inválido — use formato (XX) XXXXX-XXXX', 'error'); return; }
  if (!cepVal)                     { showToast('CEP é obrigatório', 'error'); return; }
  if (!validarCEP(cepVal))         { showToast('CEP inválido — use formato 00000-000', 'error'); return; }
  await withLoading(event, async () => {
    const dados = {
      cliente:               document.getElementById('nomeCliente').value,
      nome_fantasia:         document.getElementById('nomeFantasiaCliente').value || null,
      tipo:                  document.getElementById('tipoPessoaCliente').value,
      cpf_cnpj:              somenteDigitos(docVal, 14),
      rg_ins_est:            document.getElementById('rgInscricaoCliente').value || null,
      data_nascimento:       document.getElementById('dataNascimentoCliente').value || null,
      email:                 emailVal || null,
      telefone:              formatarTelefone(foneVal) || null,
      celular:               formatarTelefone(celularVal) || null,
      site:                  document.getElementById('siteCliente').value || null,
      logradouro:            document.getElementById('enderCliente').value || null,
      numero:                document.getElementById('numeroCliente').value || null,
      complemento:           document.getElementById('complementoCliente').value || null,
      bairro:                document.getElementById('bairroCliente').value || null,
      cep:                   cepVal.replace(/\D/g, '') || null,
      id_cidade:             parseInt(document.getElementById('cidadeCliente').value||'0') || null,
      id_condicao_pagamento: parseInt(document.getElementById('condicaoPagamentoCliente').value||'0') || null,
    };
    try {
      await fetchJson(`${API_BASE_URL}/api/clientes`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('Cliente cadastrado com sucesso!');
      fecharModalCadastroCliente(true);
      await carregarClientes();
      renderizarClientesHistory();
      renderizarSelectClientes();
    } catch (err) { showToast(err.message || 'Erro ao cadastrar cliente', 'error'); }
  });
}

// ─── MODAIS — PRODUTO ──────────────────────────────────────────────────────────

async function abrirModalCadastroProduto() {
  document.getElementById('modalCadastroProduto').style.display = 'flex';
  await Promise.all([carregarMarcasGrupos(), carregarUnidadesMedida()]);
  marcarModalComoLimpo('modalCadastroProduto');
}

// ─── UNIDADES DE MEDIDA ─────────────────────────────────────────────────────────
// Produtos.undProd tem FK para unidades_medida: o select só pode oferecer siglas que
// existem no banco (antes a lista era fixa no HTML e, com a tabela vazia, todo cadastro
// falhava com "Referência inválida"). A lista padrão só é usada se a API não responder.
const _UNIDADES_PADRAO = [
  { sigla: 'UN', descricao: 'Unidade' }, { sigla: 'KG', descricao: 'Quilograma' },
  { sigla: 'CX', descricao: 'Caixa' },   { sigla: 'LT', descricao: 'Litro' },
  { sigla: 'MT', descricao: 'Metro' },   { sigla: 'PC', descricao: 'Peça' },
];

async function carregarUnidadesMedida() {
  try {
    const unidades = await fetchJson(`${API_BASE_URL}/api/unidades-medida`);
    if (Array.isArray(unidades) && unidades.length) appState.unidadesMedida = unidades;
  } catch (e) { console.error('Erro ao carregar unidades de medida:', e); }
  const sel = document.getElementById('undProd');
  if (sel) {
    const atual = sel.value || 'UN';
    sel.innerHTML = _opcoesUnidades().map(([sigla, desc]) => `<option value="${escapeHtml(sigla)}">${escapeHtml(desc)}</option>`).join('');
    sel.value = _opcoesUnidades().some(([s]) => s === atual) ? atual : sel.options[0]?.value;
  }
}

// Pares [sigla, rótulo]; garante que a unidade atual de um produto apareça mesmo se sumir da lista.
function _opcoesUnidades(incluir) {
  const lista = (appState.unidadesMedida && appState.unidadesMedida.length) ? appState.unidadesMedida : _UNIDADES_PADRAO;
  const pares = lista.map((u) => [u.sigla, `${u.descricao} (${u.sigla})`]);
  if (incluir && !pares.some(([s]) => s === incluir)) pares.unshift([incluir, incluir]);
  return pares;
}

// ─── MARCAS E GRUPOS/CATEGORIAS ─────────────────────────────────────────────────
// Usado tanto pela tela de cadastro de Marcas/Grupos quanto pelos selects do
// formulário de Produto (que reaproveitam os mesmos dados já carregados).

async function carregarMarcasGrupos() {
  try {
    const [marcas, grupos] = await Promise.all([
      fetchJson(`${API_BASE_URL}/api/marcas`),
      fetchJson(`${API_BASE_URL}/api/grupos`),
    ]);
    appState.marcas = marcas || [];
    appState.grupos = grupos || [];
  } catch (e) { console.error('Erro ao carregar marcas/grupos:', e); }
  renderizarMarcasTabela();
  renderizarGruposTabela();
  _popularSelectsMarcasGrupos();
}

function _popularSelectsMarcasGrupos() {
  const selM = document.getElementById('marcaProd');
  const selG = document.getElementById('grupoProd');
  if (selM) {
    const cur = selM.value;
    selM.innerHTML = '<option value="">— Selecione —</option>' +
      (appState.marcas || []).map((m) => `<option value="${m.id_marca}">${escapeHtml(m.marca)}</option>`).join('');
    if (cur) selM.value = cur;
  }
  if (selG) {
    const cur = selG.value;
    selG.innerHTML = '<option value="">— Selecione —</option>' +
      (appState.grupos || []).map((g) => `<option value="${g.id_grupo}">${escapeHtml(g.grupo)}</option>`).join('');
    if (cur) selG.value = cur;
  }
}

function renderizarMarcasTabela() {
  const tbody = document.getElementById('marcasBody');
  const totalEl = document.getElementById('marcasTotalCount');
  const lista = appState.marcas || [];
  if (totalEl) totalEl.textContent = lista.length;
  if (!tbody) return;
  if (!lista.length) { tbody.innerHTML = '<tr><td colspan="2" class="empty">Nenhuma marca cadastrada</td></tr>'; return; }
  tbody.innerHTML = lista.map((m) => `
    <tr>
      <td>${escapeHtml(m.marca)}</td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="editarMarca(${m.id_marca})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirMarca(${m.id_marca})">🗑 Apagar</button>
      </td>
    </tr>`).join('');
}

function renderizarGruposTabela() {
  const tbody = document.getElementById('gruposBody');
  const totalEl = document.getElementById('gruposTotalCount');
  const lista = appState.grupos || [];
  if (totalEl) totalEl.textContent = lista.length;
  if (!tbody) return;
  if (!lista.length) { tbody.innerHTML = '<tr><td colspan="2" class="empty">Nenhum grupo cadastrado</td></tr>'; return; }
  tbody.innerHTML = lista.map((g) => `
    <tr>
      <td>${escapeHtml(g.grupo)}</td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="editarGrupo(${g.id_grupo})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirGrupo(${g.id_grupo})">🗑 Apagar</button>
      </td>
    </tr>`).join('');
}

function abrirModalCadastroMarca() {
  document.getElementById('modalCadastroMarca').style.display = 'flex';
  marcarModalComoLimpo('modalCadastroMarca');
}
function fecharModalCadastroMarca(force = false) {
  return fecharModalFormulario('modalCadastroMarca', { force, afterReset: () => {
    if (_voltarParaBuscaMarca) {
      _voltarParaBuscaMarca = false;
      document.getElementById('modalBuscaMarca').style.display = 'flex';
    }
  }});
}
async function cadastrarMarca(event) {
  event.preventDefault();
  await withLoading(event, async () => {
    const marca = document.getElementById('marcaNome').value.trim();
    if (!marca) { showToast('Informe o nome da marca', 'error'); return; }
    try {
      const nova = await fetchJson(`${API_BASE_URL}/api/marcas`, { method: 'POST', body: JSON.stringify({ marca }) });
      showToast('Marca cadastrada com sucesso!');
      const vinhaDoPicker = _voltarParaBuscaMarca;
      _voltarParaBuscaMarca = false;
      await fecharModalCadastroMarca(true);
      await carregarMarcasGrupos();
      if (vinhaDoPicker) {
        const sel = document.getElementById('marcaProd');
        if (sel) sel.value = nova.id_marca;
      }
    } catch (err) { showToast(err.message || 'Erro ao cadastrar marca', 'error'); }
  });
}
async function excluirMarca(id_marca) {
  const m = (appState.marcas || []).find((x) => x.id_marca === id_marca);
  if (!(await confirmarAcao(`Excluir a marca "${m ? m.marca : id_marca}"? Produtos vinculados ficam sem marca.`, 'Excluir Marca'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/marcas/${id_marca}`, { method: 'DELETE' });
    showToast('Marca removida!');
    await carregarMarcasGrupos();
  } catch (err) { showToast(err.message || 'Erro ao remover marca', 'error'); }
}
function editarMarca(id_marca) {
  const m = (appState.marcas || []).find((x) => x.id_marca === id_marca);
  if (!m) return;
  const campos = campoEdit('Marca', 'ep_marca', m.marca || '', 'text', 'required');
  abrirModalEdicao(`Editar Marca — ${m.marca}`, campos, async () => {
    const marca = document.getElementById('ep_marca').value.trim();
    await fetchJson(`${API_BASE_URL}/api/marcas/${id_marca}`, { method: 'PUT', body: JSON.stringify({ marca }) });
    showToast('Marca atualizada!');
    await carregarMarcasGrupos();
  });
}

function abrirModalCadastroGrupo() {
  document.getElementById('modalCadastroGrupo').style.display = 'flex';
  marcarModalComoLimpo('modalCadastroGrupo');
}
function fecharModalCadastroGrupo(force = false) {
  return fecharModalFormulario('modalCadastroGrupo', { force, afterReset: () => {
    if (_voltarParaBuscaGrupo) {
      _voltarParaBuscaGrupo = false;
      document.getElementById('modalBuscaGrupo').style.display = 'flex';
    }
  }});
}
async function cadastrarGrupo(event) {
  event.preventDefault();
  await withLoading(event, async () => {
    const grupo = document.getElementById('grupoNome').value.trim();
    if (!grupo) { showToast('Informe o nome do grupo/categoria', 'error'); return; }
    try {
      const novo = await fetchJson(`${API_BASE_URL}/api/grupos`, { method: 'POST', body: JSON.stringify({ grupo }) });
      showToast('Grupo cadastrado com sucesso!');
      const vinhaDoPicker = _voltarParaBuscaGrupo;
      _voltarParaBuscaGrupo = false;
      await fecharModalCadastroGrupo(true);
      await carregarMarcasGrupos();
      if (vinhaDoPicker) {
        const sel = document.getElementById('grupoProd');
        if (sel) sel.value = novo.id_grupo;
      }
    } catch (err) { showToast(err.message || 'Erro ao cadastrar grupo', 'error'); }
  });
}
async function excluirGrupo(id_grupo) {
  const g = (appState.grupos || []).find((x) => x.id_grupo === id_grupo);
  if (!(await confirmarAcao(`Excluir o grupo/categoria "${g ? g.grupo : id_grupo}"? Produtos vinculados ficam sem grupo.`, 'Excluir Grupo'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/grupos/${id_grupo}`, { method: 'DELETE' });
    showToast('Grupo removido!');
    await carregarMarcasGrupos();
  } catch (err) { showToast(err.message || 'Erro ao remover grupo', 'error'); }
}
function editarGrupo(id_grupo) {
  const g = (appState.grupos || []).find((x) => x.id_grupo === id_grupo);
  if (!g) return;
  const campos = campoEdit('Grupo / Categoria', 'ep_grupo', g.grupo || '', 'text', 'required');
  abrirModalEdicao(`Editar Grupo — ${g.grupo}`, campos, async () => {
    const grupo = document.getElementById('ep_grupo').value.trim();
    await fetchJson(`${API_BASE_URL}/api/grupos/${id_grupo}`, { method: 'PUT', body: JSON.stringify({ grupo }) });
    showToast('Grupo atualizado!');
    await carregarMarcasGrupos();
  });
}

// ─── LUPA: buscar/cadastrar marca ou grupo sem sair do formulário de Produto ───
let _voltarParaBuscaMarca = false;
let _voltarParaBuscaGrupo = false;

function abrirBuscaMarca() {
  document.getElementById('buscaMarcaPickerInput').value = '';
  renderizarListaBuscaMarca('');
  document.getElementById('modalBuscaMarca').style.display = 'flex';
}
function fecharModalBuscaMarca() {
  document.getElementById('modalBuscaMarca').style.display = 'none';
}
function renderizarListaBuscaMarca(termo) {
  const el = document.getElementById('listaBuscaMarcaPicker');
  if (!el) return;
  const t = (termo || '').trim().toLowerCase();
  const lista = (appState.marcas || []).filter((m) => !t || m.marca.toLowerCase().includes(t));
  el.innerHTML = lista.length ? lista.map((m) => `
    <div class="lupa-picker-item" onclick="selecionarMarcaPicker(${m.id_marca})">
      <span class="lupa-picker-item-nome">${escapeHtml(m.marca)}</span>
    </div>`).join('') : '<div class="lupa-picker-empty">Nenhuma marca encontrada. Use "+ Nova Marca" para cadastrar.</div>';
}
function selecionarMarcaPicker(id_marca) {
  const sel = document.getElementById('marcaProd');
  if (sel) sel.value = id_marca;
  fecharModalBuscaMarca();
}
async function novaMarcaDoPicker() {
  document.getElementById('modalBuscaMarca').style.display = 'none';
  _voltarParaBuscaMarca = true;
  await abrirModalCadastroMarca();
}

function abrirBuscaGrupo() {
  document.getElementById('buscaGrupoPickerInput').value = '';
  renderizarListaBuscaGrupo('');
  document.getElementById('modalBuscaGrupo').style.display = 'flex';
}
function fecharModalBuscaGrupo() {
  document.getElementById('modalBuscaGrupo').style.display = 'none';
}
function renderizarListaBuscaGrupo(termo) {
  const el = document.getElementById('listaBuscaGrupoPicker');
  if (!el) return;
  const t = (termo || '').trim().toLowerCase();
  const lista = (appState.grupos || []).filter((g) => !t || g.grupo.toLowerCase().includes(t));
  el.innerHTML = lista.length ? lista.map((g) => `
    <div class="lupa-picker-item" onclick="selecionarGrupoPicker(${g.id_grupo})">
      <span class="lupa-picker-item-nome">${escapeHtml(g.grupo)}</span>
    </div>`).join('') : '<div class="lupa-picker-empty">Nenhum grupo encontrado. Use "+ Novo Grupo" para cadastrar.</div>';
}
function selecionarGrupoPicker(id_grupo) {
  const sel = document.getElementById('grupoProd');
  if (sel) sel.value = id_grupo;
  fecharModalBuscaGrupo();
}
async function novoGrupoDoPicker() {
  document.getElementById('modalBuscaGrupo').style.display = 'none';
  _voltarParaBuscaGrupo = true;
  await abrirModalCadastroGrupo();
}

async function fecharModalCadastroProduto(force = false) {
  const fechado = await fecharModalFormulario('modalCadastroProduto', { force });
  if (!fechado) return false;
  const modal = document.getElementById('modalCadastroProduto');
  modal.style.zIndex = '';
  // Aberto pelo popup de produto da compra e cancelado: volta para o popup.
  if (_aposCadastrarProduto) {
    _aposCadastrarProduto = null;
    if (_produtoPickerItem?.isConnected) abrirBuscaProduto(_produtoPickerItem);
  }
  return true;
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

// Sem `fornecedor` abre o cadastro; com ele, o mesmo formulário em modo edição (mesma ordem
// de campos nos dois casos).
async function abrirModalCadastroFornecedor(fornecedor = null) {
  await (appState.estados?.length ? Promise.resolve() : carregarAuxiliares());
  const form = document.getElementById('formFornecedor');
  form?.reset();
  const f = fornecedor || {};
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };

  set('idFornecedorEdicao', f.id_fornecedor || '');
  set('tipoFornecedor', f.tipo || 'JURIDICA');
  set('nomeFornecedor', f.fornecedor);
  set('fantasiaFornecedor', f.nome_fantasia);
  set('enderFornecedor', f.logradouro);
  set('numeroFornecedor', f.numero);
  set('complFornecedor', f.complemento);
  set('bairroFornecedor', f.bairro);
  set('cepFornecedor', f.cep ? formatarCEP(f.cep) : '');
  const cidade = f.id_cidade ? (appState.cidades || []).find((c) => String(c.id_cidade) === String(f.id_cidade)) : null;
  set('cidadeFornecedor', f.id_cidade || '');
  set('cidadeFornecedor_nome', cidade?.cidade || f.cidade || '');
  set('estadoFornecedor', cidade ? getEstadoUf(cidade.id_estado) : (f.uf || ''));
  set('telefoneFornecedor', f.telefone ? formatarTelefone(f.telefone) : '');
  set('emailFornecedor', f.email);
  set('cnpjFornecedor', f.cpf_cnpj ? formatarCpfCnpj(f.cpf_cnpj) : '');
  set('ieFornecedor', f.registro_geral);
  set('condPagtoFornecedor', f.id_condicao_pagamento || '');
  set('condPagtoFornecedor_nome', f.id_condicao_pagamento ? (f.condicao_pagamento || `Condição #${f.id_condicao_pagamento}`) : '');
  set('statusFornecedor', f.status || 'ATIVO');

  const edicao = Boolean(f.id_fornecedor);
  document.getElementById('tituloModalFornecedor').textContent = edicao ? `Editar Fornecedor — ${f.fornecedor}` : 'Cadastro de Fornecedores';
  document.getElementById('btnSalvarFornecedor').textContent = edicao ? 'Salvar Alterações' : 'Cadastrar Fornecedor';
  document.getElementById('campoStatusFornecedor').style.display = edicao ? '' : 'none';

  document.getElementById('modalCadastroFornecedor').style.display = 'flex';
  aplicarMascarasCadastro();
  ajustarTipoFornecedor();
  marcarModalComoLimpo('modalCadastroFornecedor');
}

// Callback do popup para um campo de condição de pagamento (hidden `idBase` + texto `idBase_nome`).
// Usado em todos os cadastros: Cliente (novo/editar) e Fornecedor.
function selecionarCondicaoEm(idBase) {
  return (c) => {
    const id = document.getElementById(idBase), nome = document.getElementById(`${idBase}_nome`);
    if (id) id.value = c ? c.id_condicao_pagamento : '';
    if (nome) nome.value = c ? c.condicao_pagamento : '';
  };
}

// HTML do campo com lupa, para formulários montados por JS (popups de Editar).
function campoCondicaoPagamentoEdit(idBase, idAtual) {
  const atual = idAtual ? (appState.condicoesPagamento || []).find((c) => String(c.id_condicao_pagamento) === String(idAtual)) : null;
  const abrir = `abrirBuscaCondicaoPagamento(selecionarCondicaoEm('${idBase}'))`;
  return `<div class="field"><label>Condição de Pagamento</label>
    <div class="cf-lupa-group">
      <input type="text" id="${idBase}_nome" value="${escapeHtml(atual?.condicao_pagamento || (idAtual ? `Condição #${idAtual}` : ''))}" placeholder="Selecionar condição..." readonly onclick="${abrir}" />
      <input type="hidden" id="${idBase}" value="${idAtual || ''}" />
      <button type="button" class="cf-lupa-btn" onclick="${abrir}" title="Buscar condição de pagamento">🔍</button>
    </div></div>`;
}

// ─── POPUP: buscar condição de pagamento ───────────────────────────────────────
let _condicaoPickerOnSelect = null;
// Criar condição exige o mesmo acesso da API (POST /api/condicoes-pagamento).
const podeCadastrarCondicao = () => ['ADMIN', 'SUPERVISOR', 'FINANCEIRO'].includes(currentUser?.perfil)
  || (currentUser?.permissoesExtra || []).includes('financeiro:condicoesPagamento');

async function abrirBuscaCondicaoPagamento(onSelect) {
  _condicaoPickerOnSelect = onSelect;
  try {
    if (!appState.condicoesPagamento?.length) {
      appState.condicoesPagamento = await fetchJson(`${API_BASE_URL}/api/condicoes-pagamento`);
    }
  } catch (e) { showToast(`Erro ao carregar condições de pagamento: ${e.message}`, 'error'); }
  document.getElementById('buscaCondicaoPickerInput').value = '';
  renderizarListaBuscaCondicao('');
  document.getElementById('btnNovaCondicaoPicker').style.display = podeCadastrarCondicao() ? '' : 'none';
  document.getElementById('modalBuscaCondicaoPagamento').style.display = 'flex';
  document.getElementById('buscaCondicaoPickerInput').focus();
}
function fecharModalBuscaCondicaoPagamento() {
  document.getElementById('modalBuscaCondicaoPagamento').style.display = 'none';
  _condicaoPickerOnSelect = null;
}
function renderizarListaBuscaCondicao(termo) {
  const el = document.getElementById('listaBuscaCondicaoPicker');
  if (!el) return;
  const t = (termo || '').trim().toLowerCase();
  const lista = (appState.condicoesPagamento || []).filter((c) => !t || (c.condicao_pagamento || '').toLowerCase().includes(t));
  el.innerHTML = lista.length ? lista.map((c) => {
    const n = parseInt(c.quantidade_parcelas, 10) || 0;
    return `<div class="lupa-picker-item" onclick="selecionarCondicaoPicker(${c.id_condicao_pagamento})">
      <span class="lupa-picker-item-nome">${escapeHtml(c.condicao_pagamento)}</span>
      <span class="lupa-picker-item-sub">${n ? `${n} parcela${n > 1 ? 's' : ''}` : '—'}</span>
    </div>`;
  }).join('') : `<div class="lupa-picker-empty">Nenhuma condição encontrada.${podeCadastrarCondicao() ? ' Use "+ Nova Condição" para cadastrar.' : ' Peça ao financeiro para cadastrá-la.'}</div>`;
}

// "+ Nova Condição" no popup: abre o cadastro completo (com parcelas) por cima do formulário
// atual; ao salvar, a condição nova já é escolhida no campo que abriu o popup. Se o cadastro
// for cancelado, volta para o popup de busca — mesmo fluxo de "+ Nova Cidade".
let _aposCadastrarCondicao = null;

async function novaCondicaoDoPicker() {
  const destino = _condicaoPickerOnSelect;
  document.getElementById('modalBuscaCondicaoPagamento').style.display = 'none';
  _aposCadastrarCondicao = { destino };
  await abrirModalCadastroCondicaoPagamento();
  document.getElementById('modalCadastroCondicaoPagamento').style.zIndex = '10015';
}
function selecionarCondicaoPicker(id) {
  const c = id == null ? null : (appState.condicoesPagamento || []).find((x) => String(x.id_condicao_pagamento) === String(id));
  if (id != null && !c) return;
  const cb = _condicaoPickerOnSelect;
  fecharModalBuscaCondicaoPagamento();
  cb?.(c);
}

function fecharModalCadastroFornecedor(force = false) {
  return fecharModalFormulario('modalCadastroFornecedor', { force });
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
  _popularSelectFormaPagamentoVenda();
  resetItensVenda();
  document.getElementById('modalNovaVenda').style.display = 'flex';
  marcarModalComoLimpo('modalNovaVenda');
  _toggleFormaPagamentoVenda();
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

// Forma de pagamento só é obrigatória quando a venda é à vista (sem condição de
// pagamento) — é o que identifica como a venda à vista foi paga.
async function _popularSelectFormaPagamentoVenda() {
  const el = document.getElementById('formaPagamentoVenda');
  if (!el) return;
  try {
    if (!appState.formasPagamento || !appState.formasPagamento.length) {
      await carregarFormasPagamento();
    }
    el.innerHTML = '<option value="">Selecione...</option>' +
      (appState.formasPagamento || [])
        .filter((f) => f.ativo !== false)
        .map((f) => `<option value="${f.id_forma_pagamento}">${escapeHtml(f.forma_pagamento)}</option>`)
        .join('');
  } catch (e) { console.error('Erro ao carregar formas de pagamento:', e); }
}

function _toggleFormaPagamentoVenda() {
  const condicao = document.getElementById('condicaoPagamentoVenda')?.value;
  const wrap = document.getElementById('wrapFormaPagamentoVenda');
  const select = document.getElementById('formaPagamentoVenda');
  if (!wrap || !select) return;
  const aVista = !condicao;
  wrap.style.display = aVista ? '' : 'none';
  select.required = aVista;
  if (!aVista) select.value = '';
}

// ─── CONDIÇÕES DE PAGAMENTO ─────────────────────────────────────────────────────

async function carregarFormasPagamento() {
  try {
    appState.formasPagamento = await fetchJson(`${API_BASE_URL}/api/formas-pagamento`);
  } catch (e) { console.error('Erro ao carregar formas de pagamento:', e); appState.formasPagamento = appState.formasPagamento || []; }
}

async function carregarCondicoesPagamento() {
  try {
    appState.condicoesPagamento = await fetchJson(`${API_BASE_URL}/api/condicoes-pagamento`);
  } catch (e) { console.error('Erro ao carregar condições de pagamento:', e); appState.condicoesPagamento = appState.condicoesPagamento || []; }
  renderizarCondicoesPagamentoTabela();
}

function renderizarCondicoesPagamentoTabela() {
  const tbody = document.getElementById('condicoesPagamentoBody');
  if (!tbody) return;
  const lista = appState.condicoesPagamento || [];
  const totalEl = document.getElementById('condPagTotalCount');
  if (totalEl) totalEl.textContent = lista.length;
  if (!lista.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty">Nenhuma condição cadastrada</td></tr>'; return; }
  tbody.innerHTML = lista.map((c) => `
    <tr>
      <td>${escapeHtml(c.condicao_pagamento)}</td>
      <td>${parseInt(c.quantidade_parcelas || 1)}x</td>
      <td>${formatPct(c.juros)}</td>
      <td>${formatPct(c.multa)}</td>
      <td>${formatPct(c.desconto)}</td>
      <td><span class="status ${c.ativo ? 'success' : 'danger'}" style="font-size:.75rem">${c.ativo ? 'Ativo' : 'Inativo'}</span></td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="editarCondicaoPagamento(${c.id_condicao_pagamento})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirCondicaoPagamento(${c.id_condicao_pagamento})">🗑 Apagar</button>
      </td>
    </tr>`).join('');
}

// Estado da lista de parcelas sendo editada no modal (array em memória — não lê direto
// do DOM porque remover uma linha do meio precisaria reindexar todos os onclick/oninput).
let _condPagParcelasState = [];
let _condPagFormaPagamentoRowAlvo = null;

async function abrirModalCadastroCondicaoPagamento() {
  await (appState.formasPagamento?.length ? Promise.resolve() : carregarFormasPagamento());
  document.getElementById('condPagId').value = '';
  document.getElementById('tituloModalCondicaoPagamento').textContent = 'Nova Condição de Pagamento';
  document.getElementById('condPagNome').value = '';
  document.getElementById('condPagJuros').value = '';
  document.getElementById('condPagMulta').value = '';
  document.getElementById('condPagDesconto').value = '';
  document.getElementById('condPagAtivo').value = '1';
  _condPagParcelasState = [{ numero_parcela: 1, dias_vencimento: 0, percentual: 100, id_forma_pagamento: appState.formasPagamento[0]?.id_forma_pagamento || '' }];
  renderizarParcelasCondicaoPagamento();
  document.getElementById('modalCadastroCondicaoPagamento').style.display = 'flex';
  marcarModalComoLimpo('modalCadastroCondicaoPagamento');
}

async function fecharModalCadastroCondicaoPagamento(force = false) {
  const fechado = await fecharModalFormulario('modalCadastroCondicaoPagamento', { force });
  if (!fechado) return false;
  document.getElementById('modalCadastroCondicaoPagamento').style.zIndex = '';
  // Aberto pelo popup e cancelado: volta para a busca, no mesmo campo.
  if (_aposCadastrarCondicao) {
    const { destino } = _aposCadastrarCondicao;
    _aposCadastrarCondicao = null;
    abrirBuscaCondicaoPagamento(destino);
  }
  return true;
}

async function editarCondicaoPagamento(id) {
  await (appState.formasPagamento?.length ? Promise.resolve() : carregarFormasPagamento());
  try {
    const c = await fetchJson(`${API_BASE_URL}/api/condicoes-pagamento/${id}`);
    document.getElementById('condPagId').value = c.id_condicao_pagamento;
    document.getElementById('tituloModalCondicaoPagamento').textContent = `Editar Condição — ${c.condicao_pagamento}`;
    document.getElementById('condPagNome').value = c.condicao_pagamento || '';
    document.getElementById('condPagJuros').value = c.juros || '';
    document.getElementById('condPagMulta').value = c.multa || '';
    document.getElementById('condPagDesconto').value = c.desconto || '';
    document.getElementById('condPagAtivo').value = c.ativo ? '1' : '0';
    _condPagParcelasState = (c.parcelas || []).map((p) => ({
      numero_parcela: p.numero_parcela, dias_vencimento: p.dias_vencimento, percentual: p.percentual, id_forma_pagamento: p.id_forma_pagamento,
    }));
    if (!_condPagParcelasState.length) {
      _condPagParcelasState = [{ numero_parcela: 1, dias_vencimento: 0, percentual: 100, id_forma_pagamento: appState.formasPagamento[0]?.id_forma_pagamento || '' }];
    }
    renderizarParcelasCondicaoPagamento();
    document.getElementById('modalCadastroCondicaoPagamento').style.display = 'flex';
    marcarModalComoLimpo('modalCadastroCondicaoPagamento');
  } catch (err) { showToast(err.message || 'Erro ao carregar condição de pagamento', 'error'); }
}

function renderizarParcelasCondicaoPagamento() {
  const el = document.getElementById('condPagParcelasLista');
  if (!el) return;
  const formaOptsHtml = (appState.formasPagamento || []).map((f) =>
    `<option value="${f.id_forma_pagamento}">${escapeHtml(f.forma_pagamento)}</option>`
  ).join('');
  el.innerHTML = _condPagParcelasState.map((p, i) => `
    <div class="cf-row" style="align-items:flex-end">
      <div class="cf-field cf-w-xs"><label>Nº</label>
        <input type="text" value="${i + 1}" readonly tabindex="-1" /></div>
      <div class="cf-field cf-w-sm"><label>Dias venc.:</label>
        <input type="number" min="0" value="${p.dias_vencimento ?? 0}" oninput="_condPagParcelasState[${i}].dias_vencimento = parseInt(this.value||'0')" /></div>
      <div class="cf-field cf-w-sm"><label>Percentual (%):</label>
        <input type="number" min="0" max="100" step="0.01" value="${p.percentual ?? ''}" oninput="_condPagParcelasState[${i}].percentual = this.value; atualizarSomaPercentuaisCondicao();" /></div>
      <div class="cf-field cf-w-lg"><label>Forma de Pagamento:</label>
        <div class="cf-lupa-group">
          <select onchange="_condPagParcelasState[${i}].id_forma_pagamento = parseInt(this.value||'0')">
            <option value="">Selecionar</option>${formaOptsHtml}
          </select>
          <button type="button" class="cf-lupa-btn" onclick="abrirModalCadastroFormaPagamento(${i})" title="Nova forma de pagamento">+</button>
        </div>
      </div>
      <div class="cf-field cf-w-xs">
        <button type="button" class="btn-icon btn-danger-icon" onclick="removerParcelaCondicaoPagamento(${i})" title="Remover parcela" ${_condPagParcelasState.length <= 1 ? 'disabled' : ''}>🗑</button>
      </div>
    </div>`).join('');
  el.querySelectorAll('.cf-row').forEach((row, i) => {
    const sel = row.querySelector('select');
    if (sel && _condPagParcelasState[i].id_forma_pagamento) sel.value = String(_condPagParcelasState[i].id_forma_pagamento);
  });
  atualizarSomaPercentuaisCondicao();
}

function adicionarParcelaCondicaoPagamento() {
  const somaAtual = _condPagParcelasState.reduce((s, p) => s + parseFloat(p.percentual || 0), 0);
  const restante = Math.round(Math.max(0, 100 - somaAtual) * 100) / 100;
  _condPagParcelasState.push({
    numero_parcela: _condPagParcelasState.length + 1,
    dias_vencimento: 30 * _condPagParcelasState.length,
    percentual: restante,
    id_forma_pagamento: appState.formasPagamento?.[0]?.id_forma_pagamento || '',
  });
  // Soma já em 100%: em vez de criar uma parcela de 0% (que o servidor recusa), divide
  // igualmente entre todas — a última absorve o arredondamento (ex.: 33,33 / 33,33 / 33,34).
  if (restante <= 0) {
    const n = _condPagParcelasState.length;
    const base = Math.floor((100 / n) * 100) / 100;
    _condPagParcelasState.forEach((p, i) => {
      p.percentual = i === n - 1 ? Math.round((100 - base * (n - 1)) * 100) / 100 : base;
    });
  }
  renderizarParcelasCondicaoPagamento();
}

function removerParcelaCondicaoPagamento(index) {
  if (_condPagParcelasState.length <= 1) return;
  _condPagParcelasState.splice(index, 1);
  renderizarParcelasCondicaoPagamento();
}

function atualizarSomaPercentuaisCondicao() {
  const el = document.getElementById('condPagSomaPercentual');
  if (!el) return;
  const soma = _condPagParcelasState.reduce((s, p) => s + parseFloat(p.percentual || 0), 0);
  el.textContent = formatPct(soma);
  el.style.color = Math.abs(soma - 100) > 0.05 ? 'var(--danger)' : 'var(--success)';
}

async function salvarCondicaoPagamento(event) {
  event.preventDefault();
  const id = document.getElementById('condPagId').value;
  const nome = document.getElementById('condPagNome').value;
  if (!nome) { showToast('Informe o nome da condição', 'error'); return; }
  if (!_condPagParcelasState.length) { showToast('Adicione ao menos uma parcela', 'error'); return; }
  for (const p of _condPagParcelasState) {
    if (!p.id_forma_pagamento) { showToast('Selecione a forma de pagamento em todas as parcelas', 'error'); return; }
  }
  const soma = _condPagParcelasState.reduce((s, p) => s + parseFloat(p.percentual || 0), 0);
  if (Math.abs(soma - 100) > 0.05) { showToast(`A soma dos percentuais precisa ser 100% (está em ${formatPct(soma)})`, 'error'); return; }
  const semPercentual = _condPagParcelasState.findIndex((p) => !(parseFloat(p.percentual) > 0));
  if (semPercentual >= 0) { showToast(`A parcela ${semPercentual + 1} precisa de um percentual maior que 0`, 'error'); return; }

  const dados = {
    condicao_pagamento: nome,
    juros: parseFloat(document.getElementById('condPagJuros').value || '0') || 0,
    multa: parseFloat(document.getElementById('condPagMulta').value || '0') || 0,
    desconto: parseFloat(document.getElementById('condPagDesconto').value || '0') || 0,
    ativo: document.getElementById('condPagAtivo').value === '1',
    parcelas: _condPagParcelasState.map((p) => ({
      id_forma_pagamento: parseInt(p.id_forma_pagamento),
      dias_vencimento: parseInt(p.dias_vencimento || 0),
      percentual: parseFloat(p.percentual),
    })),
  };

  let idCriada = null;
  await withLoading(event, async () => {
    try {
      if (id) {
        await fetchJson(`${API_BASE_URL}/api/condicoes-pagamento/${id}`, { method: 'PUT', body: JSON.stringify(dados) });
        showToast('Condição de pagamento atualizada!');
      } else {
        const criada = await fetchJson(`${API_BASE_URL}/api/condicoes-pagamento`, { method: 'POST', body: JSON.stringify(dados) });
        showToast('Condição de pagamento cadastrada com sucesso!');
        idCriada = criada.id_condicao_pagamento;
      }
      const retorno = _aposCadastrarCondicao;
      _aposCadastrarCondicao = null;
      fecharModalCadastroCondicaoPagamento(true);
      await carregarCondicoesPagamento();
      if (retorno?.destino && idCriada) {
        const nova = (appState.condicoesPagamento || []).find((c) => String(c.id_condicao_pagamento) === String(idCriada));
        retorno.destino(nova || { id_condicao_pagamento: idCriada, condicao_pagamento: dados.condicao_pagamento });
      }
    } catch (err) { showToast(err.message || 'Erro ao salvar condição de pagamento', 'error'); }
  });
}

async function excluirCondicaoPagamento(id) {
  const c = (appState.condicoesPagamento || []).find((x) => x.id_condicao_pagamento === id);
  if (!(await confirmarAcao(`Excluir condição "${c ? c.condicao_pagamento : id}"? Vendas e pedidos que já usam essa condição não são afetados.`, 'Excluir Condição de Pagamento'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/condicoes-pagamento/${id}`, { method: 'DELETE' });
    showToast('Condição de pagamento removida!');
    await carregarCondicoesPagamento();
  } catch (err) { showToast(err.message || 'Erro ao remover condição de pagamento', 'error'); }
}

// ── Modal rápido: nova forma de pagamento, aberto a partir de uma linha de parcela ──
function abrirModalCadastroFormaPagamento(rowIndex) {
  _condPagFormaPagamentoRowAlvo = rowIndex;
  document.getElementById('formaPagamentoNome').value = '';
  document.getElementById('modalCadastroFormaPagamento').style.display = 'flex';
  marcarModalComoLimpo('modalCadastroFormaPagamento');
}
function fecharModalCadastroFormaPagamento(force = false) {
  return fecharModalFormulario('modalCadastroFormaPagamento', { force });
}
async function cadastrarFormaPagamentoRapido(event) {
  event.preventDefault();
  const nome = document.getElementById('formaPagamentoNome').value;
  if (!nome) { showToast('Informe o nome da forma de pagamento', 'error'); return; }
  await withLoading(event, async () => {
    try {
      const nova = await fetchJson(`${API_BASE_URL}/api/formas-pagamento`, { method: 'POST', body: JSON.stringify({ forma_pagamento: nome, ativo: true }) });
      showToast('Forma de pagamento cadastrada!');
      await carregarFormasPagamento();
      fecharModalCadastroFormaPagamento(true);
      if (_condPagFormaPagamentoRowAlvo !== null && _condPagParcelasState[_condPagFormaPagamentoRowAlvo]) {
        _condPagParcelasState[_condPagFormaPagamentoRowAlvo].id_forma_pagamento = nova.id_forma_pagamento;
      }
      _condPagFormaPagamentoRowAlvo = null;
      renderizarParcelasCondicaoPagamento();
    } catch (err) { showToast(err.message || 'Erro ao cadastrar forma de pagamento', 'error'); }
  });
}

function fecharModalNovaVenda(force = false) {
  return fecharModalFormulario('modalNovaVenda', {
    force,
    afterReset: resetItensVenda,
  });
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
  // Entrada manual (inventário) só aparece para gestor — a API também recusa para os demais.
  const tipo = document.getElementById('ajusteTipoMovimento');
  const optEntrada = tipo.querySelector('option[value="ENTRADA"]');
  optEntrada.hidden = optEntrada.disabled = !ehGestor();
  tipo.value = 'SAIDA';
  document.getElementById('ajusteMotivo').value = '';
  document.getElementById('ajusteObservacao').value = '';
  document.getElementById('ajusteQuantidade').value = '';
  _ajustarMotivosAjuste();
  _previaAjusteEstoque();
  document.getElementById('modalAjusteEstoque').style.display = 'flex';
  marcarModalComoLimpo('modalAjusteEstoque');
}

// Mesmo limite do backend (AJUSTE_SAIDA_MAX_PERCENTUAL): só para avisar antes — quem decide é a API.
const _AJUSTE_SAIDA_MAX_PERCENTUAL = 20;

// Mostra o impacto do ajuste antes de confirmar: saldo atual → saldo após, valor ao custo médio
// e se a operação está fora da alçada do usuário.
function _previaAjusteEstoque() {
  const box = document.getElementById('ajustePrevia');
  const p = (appState.produtos || []).find((x) => String(x.id_produto) === document.getElementById('ajusteProduto').value);
  const qtd = parseFloat(document.getElementById('ajusteQuantidade').value || '0');
  if (!p || !(qtd > 0)) {
    box.style.display = 'none';
    const btn = document.querySelector('#modalAjusteEstoque button[type="submit"]');
    if (btn) { btn.disabled = false; btn.title = ''; }
    return null;
  }
  const saida = document.getElementById('ajusteTipoMovimento').value === 'SAIDA';
  const saldo = parseFloat(p.saldo_atual || 0);
  const apos = saida ? saldo - qtd : saldo + qtd;
  const valor = qtd * parseFloat(p.custo_medio || 0);
  const pct = saldo > 0 ? (qtd / saldo) * 100 : 100;
  const alertas = [];
  let bloqueio = null; // motivo que impede o envio (o backend recusaria de qualquer forma)
  if (saida && apos < 0) bloqueio = 'Quantidade maior que o saldo — o ajuste será recusado.';
  else if (saida && apos === 0 && !ehGestor()) bloqueio = 'Zerar o estoque exige um supervisor.';
  else if (saida && !ehGestor() && pct > _AJUSTE_SAIDA_MAX_PERCENTUAL)
    bloqueio = `${formatPct(pct, 1)} do saldo: acima do seu limite de ${_AJUSTE_SAIDA_MAX_PERCENTUAL}% — solicite a um supervisor.`;
  if (bloqueio) alertas.push(`⛔ ${bloqueio}`);
  else if (saida && apos === 0) alertas.push('⚠️ Este ajuste ZERA o estoque — detalhe o motivo na observação.');
  box.style.display = '';
  box.style.borderColor = alertas.length ? 'var(--danger)' : 'var(--border)';
  box.innerHTML = `Saldo atual: <strong>${saldo}</strong> → após o ajuste: <strong style="color:var(--${saida ? 'danger' : 'success'})">${apos}</strong>
    · ${saida ? 'Perda' : 'Acréscimo'} estimada: <strong>${formatCurrency(valor)}</strong> (custo médio)
    ${alertas.map((a) => `<div style="margin-top:6px;color:var(--danger)">${a}</div>`).join('')}`;
  const btn = document.querySelector('#modalAjusteEstoque button[type="submit"]');
  if (btn) { btn.disabled = Boolean(bloqueio); btn.title = bloqueio || ''; }
  return { saldo, apos, valor, saida, bloqueio };
}

// Entrada só combina com "Acerto de inventário"; "Outro" exige observação.
function _ajustarMotivosAjuste() {
  const entrada = document.getElementById('ajusteTipoMovimento').value === 'ENTRADA';
  const motivo = document.getElementById('ajusteMotivo');
  Array.from(motivo.options).forEach((o) => { if (o.value) o.disabled = entrada && o.value !== 'INVENTARIO'; });
  if (entrada) motivo.value = 'INVENTARIO';
  const outro = motivo.value === 'OUTRO';
  document.getElementById('lblAjusteObservacao').innerHTML = `Observação:${outro ? ' <span class="cf-req">*</span>' : ''}`;
  document.getElementById('ajusteObservacao').required = outro;
}
function fecharModalAjusteEstoque(force = false) {
  return fecharModalFormulario('modalAjusteEstoque', { force });
}
function _atualizarResumoEstoque() {
  const lista  = (appState.produtos || []).filter((p) => p.status !== 'INATIVO');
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
  const motivo         = document.getElementById('ajusteMotivo').value;
  const observacao     = document.getElementById('ajusteObservacao').value.trim() || null;
  if (!id_produto) { showToast('Selecione um produto', 'error'); return; }
  if (!quantidade || quantidade <= 0) { showToast('Quantidade deve ser maior que zero', 'error'); return; }
  if (!motivo) { showToast('Selecione o motivo do ajuste', 'error'); return; }
  if (motivo === 'OUTRO' && !observacao) { showToast('Descreva o motivo na observação', 'error'); return; }
  const previa = _previaAjusteEstoque();
  if (previa?.bloqueio) { showToast(previa.bloqueio, 'error'); return; }
  if (previa?.saida && previa.apos === 0) {
    if (!observacao || observacao.length < 5) { showToast('Para zerar o estoque, detalhe o motivo na observação', 'error'); return; }
    if (!(await confirmarAcao(`Este ajuste ZERA o estoque do produto (perda estimada de ${formatCurrency(previa.valor)}). Confirmar?`, 'Zerar Estoque'))) return;
  }
  await withLoading(event, async () => {
    try {
      await fetchJson(`${API_BASE_URL}/api/estoque/ajuste`, {
        method: 'POST',
        body: JSON.stringify({ id_produto, quantidade, tipo_movimento, motivo, observacao }),
      });
      showToast('Ajuste de estoque registrado!');
      fecharModalAjusteEstoque(true);
      await carregarProdutos();
      renderizarEstoque();
      renderizarProdutosTabela();
      renderizarDashboard();
    } catch (err) { showToast(err.message || 'Erro ao registrar ajuste', 'error'); }
  });
}

// ─── LOCALIDADES (Países / Estados / Cidades) ──────────────────────────────────

async function carregarLocalidades() {
  try {
    const [paises, estados, cidades] = await Promise.all([
      fetchJson(`${API_BASE_URL}/api/paises`),
      fetchJson(`${API_BASE_URL}/api/estados`),
      fetchJson(`${API_BASE_URL}/api/cidades`),
    ]);
    appState.paises = paises; appState.estados = estados; appState.cidades = cidades;
    _auxiliaresCarregados = true;
  } catch (e) { console.error('Erro ao carregar localidades:', e); }
  renderizarPaisesTabela();
  renderizarEstadosTabela();
  renderizarCidadesTabela();
  _atualizarResumoLocalidades();
}

function _atualizarResumoLocalidades() {
  const pEl = document.getElementById('paisesTotalCount');
  const eEl = document.getElementById('estadosTotalCount');
  const cEl = document.getElementById('cidadesTotalCount');
  if (pEl) pEl.textContent = (appState.paises || []).length;
  if (eEl) eEl.textContent = (appState.estados || []).length;
  if (cEl) cEl.textContent = (appState.cidades || []).length;
}

function getPaisNome(id_pais) {
  const p = (appState.paises || []).find((x) => String(x.id_pais) === String(id_pais));
  return p ? p.pais : '—';
}

function getEstadoNome(id_estado) {
  const e = (appState.estados || []).find((x) => String(x.id_estado) === String(id_estado));
  return e ? (e.estado || e.uf) : '—';
}

function getEstadoUf(id_estado) {
  const e = (appState.estados || []).find((x) => String(x.id_estado) === String(id_estado));
  return e ? (e.uf || '') : '';
}

// ─── BUSCA EM CASCATA (Cidade → Estado → País) ─────────────────────────────────
// Pilhas (não um único slot) porque a busca pode se aninhar até 3 níveis — ex.: dentro
// do form de Cliente, abrir Busca Cidade → "+ Nova Cidade" → dentro do cadastro de cidade,
// abrir Busca Estado → "+ Novo Estado" → dentro do cadastro de estado, abrir Busca País.
// Um único slot seria sobrescrito a cada nível; a pilha preserva o callback de cada nível
// para que, ao cadastrar o País, o Estado receba o valor, e ao cadastrar o Estado, a
// Cidade receba o valor, e ao cadastrar a Cidade, o form original (Cliente/Fornecedor/
// Colaborador/Editar) receba o valor.
let _localidadePickerStack = [];  // itens: { tipo:'cidade'|'estado'|'pais', onSelect(obj) }
let _localidadeVoltarStack = [];  // ids dos modais de busca a reabrir se o cadastro aninhado for cancelado

async function abrirBuscaCidade(onSelect) {
  await (appState.cidades?.length ? Promise.resolve() : carregarAuxiliares());
  _localidadePickerStack.push({ tipo: 'cidade', onSelect });
  const input = document.getElementById('buscaCidadePickerInput');
  if (input) input.value = '';
  renderizarListaBuscaCidade('');
  document.getElementById('modalBuscaCidade').style.display = 'flex';
}
function fecharModalBuscaCidade() {
  document.getElementById('modalBuscaCidade').style.display = 'none';
  _localidadePickerStack.pop();
}
function renderizarListaBuscaCidade(termo) {
  const el = document.getElementById('listaBuscaCidadePicker');
  if (!el) return;
  const t = (termo || '').trim().toLowerCase();
  const lista = (appState.cidades || []).filter((c) => {
    if (!t) return true;
    const estado = (appState.estados || []).find((e) => String(e.id_estado) === String(c.id_estado));
    const texto = `${c.cidade || ''} ${estado?.uf || ''} ${estado?.estado || ''}`.toLowerCase();
    return texto.includes(t);
  }).slice(0, 100);
  el.innerHTML = lista.length ? lista.map((c) => {
    const estado = (appState.estados || []).find((e) => String(e.id_estado) === String(c.id_estado));
    const pais = estado ? getPaisNome(estado.id_pais) : '';
    return `<div class="lupa-picker-item" onclick="selecionarCidadePicker(${c.id_cidade})">
      <span class="lupa-picker-item-nome">${escapeHtml(c.cidade)}</span>
      <span class="lupa-picker-item-sub">${escapeHtml(estado?.uf || '—')} · ${escapeHtml(pais)}</span>
    </div>`;
  }).join('') : '<div class="lupa-picker-empty">Nenhuma cidade encontrada. Use "+ Nova Cidade" para cadastrar.</div>';
}
function selecionarCidadePicker(id_cidade) {
  const c = (appState.cidades || []).find((x) => String(x.id_cidade) === String(id_cidade));
  if (!c) return;
  document.getElementById('modalBuscaCidade').style.display = 'none';
  const frame = _localidadePickerStack.pop();
  frame?.onSelect?.(c);
}
async function novaCidadeDoPicker() {
  document.getElementById('modalBuscaCidade').style.display = 'none';
  _localidadeVoltarStack.push('modalBuscaCidade');
  await abrirModalCadastroCidade();
}

async function abrirBuscaEstado(onSelect) {
  await (appState.estados?.length ? Promise.resolve() : carregarAuxiliares());
  _localidadePickerStack.push({ tipo: 'estado', onSelect });
  const input = document.getElementById('buscaEstadoPickerInput');
  if (input) input.value = '';
  renderizarListaBuscaEstado('');
  document.getElementById('modalBuscaEstado').style.display = 'flex';
}
function fecharModalBuscaEstado() {
  document.getElementById('modalBuscaEstado').style.display = 'none';
  _localidadePickerStack.pop();
}
function renderizarListaBuscaEstado(termo) {
  const el = document.getElementById('listaBuscaEstadoPicker');
  if (!el) return;
  const t = (termo || '').trim().toLowerCase();
  const lista = (appState.estados || []).filter((e) => {
    if (!t) return true;
    const texto = `${e.estado || ''} ${e.uf || ''} ${getPaisNome(e.id_pais)}`.toLowerCase();
    return texto.includes(t);
  }).slice(0, 100);
  el.innerHTML = lista.length ? lista.map((e) => `
    <div class="lupa-picker-item" onclick="selecionarEstadoPicker(${e.id_estado})">
      <span class="lupa-picker-item-nome">${escapeHtml(e.estado || e.uf)} (${escapeHtml(e.uf || '—')})</span>
      <span class="lupa-picker-item-sub">${escapeHtml(getPaisNome(e.id_pais))}</span>
    </div>`).join('') : '<div class="lupa-picker-empty">Nenhum estado encontrado. Use "+ Novo Estado" para cadastrar.</div>';
}
function selecionarEstadoPicker(id_estado) {
  const e = (appState.estados || []).find((x) => String(x.id_estado) === String(id_estado));
  if (!e) return;
  document.getElementById('modalBuscaEstado').style.display = 'none';
  const frame = _localidadePickerStack.pop();
  frame?.onSelect?.(e);
}
async function novoEstadoDoPicker() {
  document.getElementById('modalBuscaEstado').style.display = 'none';
  _localidadeVoltarStack.push('modalBuscaEstado');
  await abrirModalCadastroEstado();
}

async function abrirBuscaPais(onSelect) {
  await (appState.paises?.length ? Promise.resolve() : carregarAuxiliares());
  _localidadePickerStack.push({ tipo: 'pais', onSelect });
  const input = document.getElementById('buscaPaisPickerInput');
  if (input) input.value = '';
  renderizarListaBuscaPais('');
  document.getElementById('modalBuscaPais').style.display = 'flex';
}
function fecharModalBuscaPais() {
  document.getElementById('modalBuscaPais').style.display = 'none';
  _localidadePickerStack.pop();
}
function renderizarListaBuscaPais(termo) {
  const el = document.getElementById('listaBuscaPaisPicker');
  if (!el) return;
  const t = (termo || '').trim().toLowerCase();
  const lista = (appState.paises || []).filter((p) => {
    if (!t) return true;
    return `${p.pais || ''} ${p.sigla || ''}`.toLowerCase().includes(t);
  }).slice(0, 100);
  el.innerHTML = lista.length ? lista.map((p) => `
    <div class="lupa-picker-item" onclick="selecionarPaisPicker(${p.id_pais})">
      <span class="lupa-picker-item-nome">${escapeHtml(p.pais)}</span>
      <span class="lupa-picker-item-sub">${escapeHtml(p.sigla || '—')}</span>
    </div>`).join('') : '<div class="lupa-picker-empty">Nenhum país encontrado. Use "+ Novo País" para cadastrar.</div>';
}
function selecionarPaisPicker(id_pais) {
  const p = (appState.paises || []).find((x) => String(x.id_pais) === String(id_pais));
  if (!p) return;
  document.getElementById('modalBuscaPais').style.display = 'none';
  const frame = _localidadePickerStack.pop();
  frame?.onSelect?.(p);
}
async function novoPaisDoPicker() {
  document.getElementById('modalBuscaPais').style.display = 'none';
  _localidadeVoltarStack.push('modalBuscaPais');
  await abrirModalCadastroPais();
}

// Callbacks usados dentro dos modais de cadastro aninhados (Estado→País, Cidade→Estado)
function selecionarPaisParaEstado(p) {
  document.getElementById('estadoPais').value = p.id_pais;
  document.getElementById('estadoPaisNome').value = p.pais;
}
function selecionarEstadoParaCidade(e) {
  document.getElementById('cidadeEstado').value = e.id_estado;
  document.getElementById('cidadeEstadoNome').value = `${e.estado || e.uf} (${e.uf || '—'})`;
}

// Callbacks usados nos modais "Novo Cadastro" de Cliente/Fornecedor/Colaborador
function selecionarCidadeParaCliente(c) {
  document.getElementById('cidadeCliente').value = c.id_cidade;
  document.getElementById('cidadeCliente_nome').value = c.cidade;
  document.getElementById('estadoCliente').value = getEstadoUf(c.id_estado);
  atualizarCodIbgeCliente(c.id_cidade);
}
function selecionarCidadeParaFornecedor(c) {
  document.getElementById('cidadeFornecedor').value = c.id_cidade;
  document.getElementById('cidadeFornecedor_nome').value = c.cidade;
  document.getElementById('estadoFornecedor').value = getEstadoUf(c.id_estado);
}
function selecionarCidadeParaColab(c) {
  document.getElementById('cidadeColab').value = c.id_cidade;
  document.getElementById('cidadeColab_nome').value = c.cidade;
  document.getElementById('estadoColab').value = getEstadoUf(c.id_estado);
}

// Callback genérico usado pelos popups de "Editar" (prefixos ec_/ef_/ef2_)
function selecionarCidadeGenerico(prefix, c) {
  document.getElementById(`${prefix}cidade`).value = c.id_cidade;
  document.getElementById(`${prefix}cidade_nome`).value = c.cidade;
  document.getElementById(`${prefix}estado`).value = getEstadoUf(c.id_estado);
}

function renderizarPaisesTabela() {
  const tbody = document.getElementById('paisesBody');
  if (!tbody) return;
  const lista = appState.paises || [];
  if (!lista.length) { tbody.innerHTML = '<tr><td colspan="5" class="empty">Nenhum país cadastrado</td></tr>'; return; }
  tbody.innerHTML = lista.map((p) => `
    <tr>
      <td>${escapeHtml(p.pais)}</td>
      <td>${escapeHtml(p.sigla || '—')}</td>
      <td>${escapeHtml(p.ddi || '—')}</td>
      <td>${escapeHtml(p.moeda || '—')}</td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="editarPais(${p.id_pais})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirPais(${p.id_pais})">🗑 Apagar</button>
      </td>
    </tr>`).join('');
}

function renderizarEstadosTabela() {
  const tbody = document.getElementById('estadosBody');
  if (!tbody) return;
  const lista = appState.estados || [];
  if (!lista.length) { tbody.innerHTML = '<tr><td colspan="4" class="empty">Nenhum estado cadastrado</td></tr>'; return; }
  tbody.innerHTML = lista.map((e) => `
    <tr>
      <td>${escapeHtml(e.estado)}</td>
      <td>${escapeHtml(e.uf || '—')}</td>
      <td>${escapeHtml(getPaisNome(e.id_pais))}</td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="editarEstado(${e.id_estado})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirEstado(${e.id_estado})">🗑 Apagar</button>
      </td>
    </tr>`).join('');
}

function renderizarCidadesTabela() {
  const tbody = document.getElementById('cidadesBody');
  if (!tbody) return;
  const lista = appState.cidades || [];
  if (!lista.length) { tbody.innerHTML = '<tr><td colspan="5" class="empty">Nenhuma cidade cadastrada</td></tr>'; return; }
  tbody.innerHTML = lista.map((c) => `
    <tr>
      <td>${escapeHtml(c.cidade)}</td>
      <td>${escapeHtml(getEstadoNome(c.id_estado))}</td>
      <td>${escapeHtml(c.codigo_ibge || '—')}</td>
      <td>${escapeHtml(c.ddd || '—')}</td>
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="editarCidade(${c.id_cidade})">✏️ Editar</button>
        <button class="btn-icon btn-danger-icon" onclick="excluirCidade(${c.id_cidade})">🗑 Apagar</button>
      </td>
    </tr>`).join('');
}

// ── PAÍS ─────────────────────────────────────────────────────────────────────
async function abrirModalCadastroPais() {
  document.getElementById('modalCadastroPais').style.display = 'flex';
  aplicarMascarasCadastro();
  marcarModalComoLimpo('modalCadastroPais');
}
function fecharModalCadastroPais(force = false) {
  return fecharModalFormulario('modalCadastroPais', { force, afterReset: () => {
    if (_localidadeVoltarStack[_localidadeVoltarStack.length - 1] === 'modalBuscaPais') {
      _localidadeVoltarStack.pop();
      document.getElementById('modalBuscaPais').style.display = 'flex';
    }
  }});
}
async function cadastrarPais(event) {
  event.preventDefault();
  await withLoading(event, async () => {
    const dados = {
      pais:          document.getElementById('paisNome').value,
      sigla:         document.getElementById('paisSigla').value.toUpperCase(),
      ddi:           document.getElementById('paisDdi').value || null,
      moeda:         document.getElementById('paisMoeda').value || null,
      nacionalidade: document.getElementById('paisNacionalidade').value || null,
      codigo_ibge:   parseInt(document.getElementById('paisCodigoIbge').value || '0') || null,
    };
    try {
      const novo = await fetchJson(`${API_BASE_URL}/api/paises`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('País cadastrado com sucesso!');
      await carregarLocalidades();
      await fecharModalFormulario('modalCadastroPais', { force: true });
      if (_localidadeVoltarStack[_localidadeVoltarStack.length - 1] === 'modalBuscaPais') _localidadeVoltarStack.pop();
      if (_localidadePickerStack[_localidadePickerStack.length - 1]?.tipo === 'pais') {
        const frame = _localidadePickerStack.pop();
        const criado = (appState.paises || []).find((p) => p.id_pais === novo.id_pais);
        if (criado) frame.onSelect?.(criado);
      }
    } catch (err) { showToast(err.message || 'Erro ao cadastrar país', 'error'); }
  });
}
async function excluirPais(id_pais) {
  const p = (appState.paises || []).find((x) => x.id_pais === id_pais);
  if (!(await confirmarAcao(`Excluir país "${p ? p.pais : id_pais}"? Estados vinculados impedem a exclusão.`, 'Excluir País'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/paises/${id_pais}`, { method: 'DELETE' });
    showToast('País removido!');
    await carregarLocalidades();
  } catch (err) { showToast(err.message || 'Erro ao remover país', 'error'); }
}
function editarPais(id_pais) {
  const p = (appState.paises || []).find((x) => x.id_pais === id_pais);
  if (!p) return;
  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="field" style="grid-column:1/-1">${campoEdit('País', 'ep_pais', p.pais||'', 'text', 'required')}</div>
      ${campoEdit('Sigla', 'ep_sigla', p.sigla||'')}
      ${campoEdit('DDI', 'ep_ddi', p.ddi||'')}
      ${campoEdit('Moeda', 'ep_moeda', p.moeda||'')}
      ${campoEdit('Nacionalidade', 'ep_nacionalidade', p.nacionalidade||'')}
      ${campoEdit('Cód. IBGE', 'ep_ibge', p.codigo_ibge||'', 'text', 'inputmode="numeric"')}
    </div>`;
  abrirModalEdicao(`Editar País — ${p.pais}`, campos, async () => {
    const dados = {
      pais:          document.getElementById('ep_pais').value,
      sigla:         document.getElementById('ep_sigla').value.toUpperCase(),
      ddi:           document.getElementById('ep_ddi').value || null,
      moeda:         document.getElementById('ep_moeda').value || null,
      nacionalidade: document.getElementById('ep_nacionalidade').value || null,
      codigo_ibge:   parseInt(document.getElementById('ep_ibge').value || '0') || null,
    };
    await fetchJson(`${API_BASE_URL}/api/paises/${id_pais}`, { method: 'PUT', body: JSON.stringify(dados) });
    showToast('País atualizado!');
    await carregarLocalidades();
  });
}

// ── ESTADO ───────────────────────────────────────────────────────────────────
async function abrirModalCadastroEstado() {
  await (appState.paises?.length ? Promise.resolve() : carregarAuxiliares());
  document.getElementById('estadoPais').value = '';
  const nomeEl = document.getElementById('estadoPaisNome');
  if (nomeEl) nomeEl.value = '';
  document.getElementById('modalCadastroEstado').style.display = 'flex';
  aplicarMascarasCadastro();
  marcarModalComoLimpo('modalCadastroEstado');
}
function fecharModalCadastroEstado(force = false) {
  return fecharModalFormulario('modalCadastroEstado', { force, afterReset: () => {
    if (_localidadeVoltarStack[_localidadeVoltarStack.length - 1] === 'modalBuscaEstado') {
      _localidadeVoltarStack.pop();
      document.getElementById('modalBuscaEstado').style.display = 'flex';
    }
  }});
}
async function cadastrarEstado(event) {
  event.preventDefault();
  const id_pais = parseInt(document.getElementById('estadoPais').value || '0');
  if (!id_pais) { showToast('Selecione um país', 'error'); return; }
  await withLoading(event, async () => {
    const dados = {
      estado:      document.getElementById('estadoNome').value,
      uf:          document.getElementById('estadoUf').value.toUpperCase(),
      codigo_ibge: document.getElementById('estadoCodigoIbge').value || null,
      id_pais,
    };
    try {
      const novo = await fetchJson(`${API_BASE_URL}/api/estados`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('Estado cadastrado com sucesso!');
      await carregarLocalidades();
      await fecharModalFormulario('modalCadastroEstado', { force: true });
      if (_localidadeVoltarStack[_localidadeVoltarStack.length - 1] === 'modalBuscaEstado') _localidadeVoltarStack.pop();
      if (_localidadePickerStack[_localidadePickerStack.length - 1]?.tipo === 'estado') {
        const frame = _localidadePickerStack.pop();
        const criado = (appState.estados || []).find((e) => e.id_estado === novo.id_estado);
        if (criado) frame.onSelect?.(criado);
      }
    } catch (err) { showToast(err.message || 'Erro ao cadastrar estado', 'error'); }
  });
}
async function excluirEstado(id_estado) {
  const e = (appState.estados || []).find((x) => x.id_estado === id_estado);
  if (!(await confirmarAcao(`Excluir estado "${e ? e.estado : id_estado}"? Cidades vinculadas impedem a exclusão.`, 'Excluir Estado'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/estados/${id_estado}`, { method: 'DELETE' });
    showToast('Estado removido!');
    await carregarLocalidades();
  } catch (err) { showToast(err.message || 'Erro ao remover estado', 'error'); }
}
function editarEstado(id_estado) {
  const e = (appState.estados || []).find((x) => x.id_estado === id_estado);
  if (!e) return;
  const paisOptsHtml = (appState.paises || []).map((p) =>
    `<option value="${p.id_pais}" ${String(p.id_pais)===String(e.id_pais)?'selected':''}>${escapeHtml(p.pais)}</option>`
  ).join('');
  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="field" style="grid-column:1/-1">${campoEdit('Estado', 'ee_estado', e.estado||'', 'text', 'required')}</div>
      ${campoEdit('UF', 'ee_uf', e.uf||'')}
      ${campoEdit('Cód. IBGE', 'ee_ibge', e.codigo_ibge||'')}
      <div class="field"><label>País</label><select id="ee_pais">${paisOptsHtml}</select></div>
    </div>`;
  abrirModalEdicao(`Editar Estado — ${e.estado}`, campos, async () => {
    const dados = {
      estado:      document.getElementById('ee_estado').value,
      uf:          document.getElementById('ee_uf').value.toUpperCase(),
      codigo_ibge: document.getElementById('ee_ibge').value || null,
      id_pais:     parseInt(document.getElementById('ee_pais').value || '0') || null,
    };
    await fetchJson(`${API_BASE_URL}/api/estados/${id_estado}`, { method: 'PUT', body: JSON.stringify(dados) });
    showToast('Estado atualizado!');
    await carregarLocalidades();
  });
}

// ── CIDADE ───────────────────────────────────────────────────────────────────
async function abrirModalCadastroCidade() {
  await (appState.estados?.length ? Promise.resolve() : carregarAuxiliares());
  document.getElementById('cidadeEstado').value = '';
  const nomeEl = document.getElementById('cidadeEstadoNome');
  if (nomeEl) nomeEl.value = '';
  document.getElementById('modalCadastroCidade').style.display = 'flex';
  aplicarMascarasCadastro();
  marcarModalComoLimpo('modalCadastroCidade');
}
function fecharModalCadastroCidade(force = false) {
  return fecharModalFormulario('modalCadastroCidade', { force, afterReset: () => {
    if (_localidadeVoltarStack[_localidadeVoltarStack.length - 1] === 'modalBuscaCidade') {
      _localidadeVoltarStack.pop();
      document.getElementById('modalBuscaCidade').style.display = 'flex';
    }
  }});
}
async function cadastrarCidade(event) {
  event.preventDefault();
  const id_estado = parseInt(document.getElementById('cidadeEstado').value || '0');
  if (!id_estado) { showToast('Selecione um estado', 'error'); return; }
  await withLoading(event, async () => {
    const dados = {
      cidade:      document.getElementById('cidadeNome').value,
      codigo_ibge: document.getElementById('cidadeCodigoIbge').value || null,
      ddd:         document.getElementById('cidadeDdd').value || null,
      id_estado,
    };
    try {
      const nova = await fetchJson(`${API_BASE_URL}/api/cidades`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('Cidade cadastrada com sucesso!');
      await carregarLocalidades();
      await fecharModalFormulario('modalCadastroCidade', { force: true });
      if (_localidadeVoltarStack[_localidadeVoltarStack.length - 1] === 'modalBuscaCidade') _localidadeVoltarStack.pop();
      if (_localidadePickerStack[_localidadePickerStack.length - 1]?.tipo === 'cidade') {
        const frame = _localidadePickerStack.pop();
        const criada = (appState.cidades || []).find((c) => c.id_cidade === nova.id_cidade);
        if (criada) frame.onSelect?.(criada);
      }
    } catch (err) { showToast(err.message || 'Erro ao cadastrar cidade', 'error'); }
  });
}
async function excluirCidade(id_cidade) {
  const c = (appState.cidades || []).find((x) => x.id_cidade === id_cidade);
  if (!(await confirmarAcao(`Excluir cidade "${c ? c.cidade : id_cidade}"?`, 'Excluir Cidade'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/cidades/${id_cidade}`, { method: 'DELETE' });
    showToast('Cidade removida!');
    await carregarLocalidades();
  } catch (err) { showToast(err.message || 'Erro ao remover cidade', 'error'); }
}
function editarCidade(id_cidade) {
  const c = (appState.cidades || []).find((x) => x.id_cidade === id_cidade);
  if (!c) return;
  const estadoOptsHtml = (appState.estados || []).map((e) =>
    `<option value="${e.id_estado}" ${String(e.id_estado)===String(c.id_estado)?'selected':''}>${escapeHtml(e.estado || e.uf || '')}</option>`
  ).join('');
  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="field" style="grid-column:1/-1">${campoEdit('Cidade', 'ecid_nome', c.cidade||'', 'text', 'required')}</div>
      ${campoEdit('Cód. IBGE', 'ecid_ibge', c.codigo_ibge||'')}
      ${campoEdit('DDD', 'ecid_ddd', c.ddd||'')}
      <div class="field"><label>Estado</label><select id="ecid_estado">${estadoOptsHtml}</select></div>
    </div>`;
  abrirModalEdicao(`Editar Cidade — ${c.cidade}`, campos, async () => {
    const dados = {
      cidade:      document.getElementById('ecid_nome').value,
      codigo_ibge: document.getElementById('ecid_ibge').value || null,
      ddd:         document.getElementById('ecid_ddd').value || null,
      id_estado:   parseInt(document.getElementById('ecid_estado').value || '0') || null,
    };
    await fetchJson(`${API_BASE_URL}/api/cidades/${id_cidade}`, { method: 'PUT', body: JSON.stringify(dados) });
    showToast('Cidade atualizada!');
    await carregarLocalidades();
  });
}

// ─── MODAIS — COLABORADOR ──────────────────────────────────────────────────────

// CNH não é obrigatória em geral — só passa a ser quando o cargo selecionado é Motorista.
// prefixo: 'Colab' (form de Novo Colaborador, ids cnhColab/labelCnhColab) ou 'ef2_' (popup de
// Editar Funcionário, ids ef2_cnh/ef2_cnh_label).
function atualizarObrigatoriedadeCnh(id_cargo, prefixo) {
  const cargo = (appState.cargos || []).find((c) => String(c.id_cargo) === String(id_cargo));
  const exigeCnh = !!(cargo && /motorista/i.test(cargo.cargo));
  const inputId = prefixo === 'Colab' ? 'cnhColab' : `${prefixo}cnh`;
  const labelId = prefixo === 'Colab' ? 'labelCnhColab' : `${prefixo}cnh_label`;
  const input = document.getElementById(inputId);
  const label = document.getElementById(labelId);
  if (!input || !label) return;
  input.required = exigeCnh;
  label.innerHTML = exigeCnh ? 'CNH: <span class="cf-req">*</span>' : 'CNH:';
}

async function abrirModalCadastroColaborador() {
  // Garante que estados e cargos estejam carregados antes de abrir
  await Promise.all([
    appState.estados?.length ? Promise.resolve() : carregarAuxiliares(),
    appState.cargos?.length  ? Promise.resolve() : carregarCargos(),
  ]);

  const selCargo = document.getElementById('idCargoColab');
  if (selCargo) selCargo.innerHTML = '<option value="">Selecione um cargo</option>' +
    (appState.cargos || []).map((c) => `<option value="${c.id_cargo}">${escapeHtml(c.cargo)}</option>`).join('');

  document.getElementById('cidadeColab').value = '';
  document.getElementById('cidadeColab_nome').value = '';
  document.getElementById('estadoColab').value = '';
  document.getElementById('cnhColab').value = '';
  atualizarObrigatoriedadeCnh('', 'Colab');

  document.getElementById('modalCadastroColaborador').style.display = 'flex';
  aplicarMascarasCadastro();
  marcarModalComoLimpo('modalCadastroColaborador');
}
function fecharModalCadastroColaborador(force = false) {
  return fecharModalFormulario('modalCadastroColaborador', { force });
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
      <td style="white-space:nowrap;display:flex;gap:6px;align-items:center">
        <button class="btn-icon" onclick="mostrarDetalheVenda(${v.id_venda})" title="Ver itens">👁 Ver</button>
        ${v.status !== 'CANCELADA' && _podeDevolver() ? `<button class="btn-icon" onclick="abrirDevolucaoVenda(${v.id_venda})" title="Devolução de itens">↩ Devolver</button>` : ''}
        ${v.status !== 'CANCELADA' && v.status !== 'ENTREGUE' ? `<button class="btn-icon btn-danger-icon" onclick="cancelarVenda(${v.id_venda})" title="Cancelar venda">✕ Cancelar</button>` : ''}
      </td>
    </tr>`;
  }).join('');
  const pg = paginacao.vendas;
  renderizarPaginacao('vendas', 'historyBody',
    () => mudarPaginaVendas(pg.page - 1),
    () => mudarPaginaVendas(pg.page + 1)
  );
  _atualizarResumoVendas();
}

async function cancelarVenda(id_venda) {
  const motivo = await pedirMotivo(
    `O estoque dos itens da venda #${id_venda} será estornado e as parcelas em aberto serão canceladas.`, 'Cancelar Venda');
  if (!motivo) return;
  try {
    const resultado = await fetchJson(`${API_BASE_URL}/api/vendas/${id_venda}/cancelar`, { method: 'POST', body: JSON.stringify({ motivo }) });
    showToast('Venda cancelada — estoque e parcelas estornados');
    if (resultado.aviso) showToast(resultado.aviso, 'warning');
    await carregarVendas();
    renderizarSalesHistory();
    await carregarProdutos();
  } catch (err) { showToast(err.message || 'Erro ao cancelar venda', 'error'); }
}

const _podeDevolver = () => ['ADMIN', 'SUPERVISOR', 'FINANCEIRO'].includes(currentUser?.perfil);

// Devolução (total ou parcial): o estoque volta pelo custo da venda e o valor é abatido das
// parcelas em aberto; o que o cliente já pagou além disso aparece como reembolso.
async function abrirDevolucaoVenda(id_venda) {
  let venda;
  try { venda = await fetchJson(`${API_BASE_URL}/api/vendas/${id_venda}`); } catch (e) { showToast(e.message, 'error'); return; }
  const itens = (venda.itens || []).map((i) => ({ ...i, disponivel: parseFloat(i.quantidade) - parseFloat(i.quantidade_devolvida || 0) }));
  if (!itens.some((i) => i.disponivel > 0)) { showToast('Todos os itens desta venda já foram devolvidos', 'warning'); return; }
  const html = `
    <p style="margin:0 0 12px;color:var(--muted)">Informe quanto de cada item voltou. O valor é abatido das parcelas em aberto
      (da última para a primeira); se o cliente já pagou, a diferença deve ser devolvida a ele. O frete não é devolvido.</p>
    <table class="history-table" style="width:100%"><thead><tr><th>Produto</th><th>Vendido</th><th>Já devolvido</th><th>Devolver</th></tr></thead>
      <tbody>${itens.map((i) => `<tr>
        <td>${escapeHtml(i.produto || String(i.id_produto))}</td>
        <td>${escapeHtml(String(parseFloat(i.quantidade)))}</td>
        <td>${escapeHtml(String(parseFloat(i.quantidade_devolvida || 0)))}</td>
        <td><input type="number" min="0" step="any" max="${i.disponivel}" value="0" data-num-item="${i.num_item}" style="width:90px" ${i.disponivel > 0 ? '' : 'disabled'}></td>
      </tr>`).join('')}</tbody></table>
    <div class="form-group" style="margin-top:12px"><label for="devMotivo">Motivo</label>
      <textarea id="devMotivo" rows="2" maxlength="255" style="width:100%" placeholder="Ex.: produto com defeito (mínimo 5 caracteres)"></textarea></div>`;
  const corpo = await abrirFormulario({
    titulo: `Devolução — Venda #${id_venda}`, html, textoConfirmar: 'Registrar devolução',
    coletar: () => {
      const escolhidos = [...document.querySelectorAll('#modalFormularioCorpo [data-num-item]')]
        .map((el) => ({ num_item: Number(el.dataset.numItem), quantidade: parseFloat(el.value || 0), max: parseFloat(el.max) }))
        .filter((x) => x.quantidade > 0);
      if (!escolhidos.length) { showToast('Informe a quantidade devolvida de ao menos um item', 'warning'); return null; }
      const excesso = escolhidos.find((x) => x.quantidade > x.max + 1e-9);
      if (excesso) { showToast(`Item ${excesso.num_item}: no máximo ${excesso.max}`, 'warning'); return null; }
      const motivo = document.getElementById('devMotivo').value.trim();
      if (motivo.length < 5) { showToast('Descreva o motivo (mínimo 5 caracteres)', 'warning'); return null; }
      return { itens: escolhidos.map(({ num_item, quantidade }) => ({ num_item, quantidade })), motivo };
    },
  });
  if (!corpo) return;
  try {
    const r = await fetchJson(`${API_BASE_URL}/api/vendas/${id_venda}/devolucao`, { method: 'POST', body: JSON.stringify(corpo) });
    showToast(r.mensagem, r.valor_reembolso > 0 ? 'warning' : 'success');
    await carregarVendas();
    renderizarSalesHistory();
    await carregarProdutos();
  } catch (e) { showToast(e.message || 'Erro ao registrar a devolução', 'error'); }
}

async function salvarVenda(event) {
  event.preventDefault();
  const id_cliente          = document.getElementById('cliente')?.value;
  const id_funcionario      = document.getElementById('funcionarioVenda')?.value;
  const id_condicao_pagamento = parseInt(document.getElementById('condicaoPagamentoVenda')?.value || '0') || null;
  const id_forma_pagamento    = parseInt(document.getElementById('formaPagamentoVenda')?.value || '0') || null;
  if (!id_cliente || !id_funcionario) { showToast('Selecione o cliente e o funcionário vendedor', 'error'); return; }
  if (!id_condicao_pagamento && !id_forma_pagamento) { showToast('Venda à vista exige a forma de pagamento', 'error'); return; }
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
            id_forma_pagamento,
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
      const nfeInfo = resultado.numero_nfe ? ` NF-e nº ${resultado.numero_nfe} emitida.` : '';
      showToast(`Venda #${resultado.id_venda} registrada! ${itens.length} item(s).${nfeInfo}`);
      fecharModalNovaVenda(true);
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
    const nfeInfo = venda.numero_nfe
      ? `<p style="margin:0 0 10px;color:var(--muted)">NF-e nº <strong>${escapeHtml(String(venda.numero_nfe))}</strong> — ${escapeHtml(venda.status_nfe || '—')}</p>`
      : '';
    conteudo.innerHTML = `
      ${nfeInfo}
      <table class="history-table" style="width:100%">
        <thead>
          <tr><th>Produto</th><th>Qtd</th><th>Vlr Unit.</th><th>Desconto</th><th>Total</th></tr>
        </thead>
        <tbody>
          ${itens.map((i) => {
            const total = (parseFloat(i.quantidade||0) * parseFloat(i.preco_unitario_aplicado||0)) - parseFloat(i.valor_desconto||0);
            return `<tr>
              <td>${escapeHtml(i.produto||String(i.id_produto))}</td>
              <td>${escapeHtml(String(parseFloat(i.quantidade)))}${parseFloat(i.quantidade_devolvida || 0) > 0 ? ` <small style="color:var(--warning)">(devolvido ${parseFloat(i.quantidade_devolvida)})</small>` : ''}</td>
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
            <tr><th>Data</th><th>Tipo</th><th>Origem</th><th>Quantidade</th><th>Saldo após</th><th>Custo Unit.</th><th>Motivo</th><th>Usuário</th></tr>
          </thead>
          <tbody>
            ${movs.map((m) => {
              const cls = m.tipo_movimento === 'SAIDA' ? 'danger' : 'success';
              const qty = m.tipo_movimento === 'SAIDA' ? '−' : '+';
              return `<tr>
                <td style="white-space:nowrap">${formatDate(m.data_inclusao)}</td>
                <td><span class="status ${cls}" style="font-size:.72rem;padding:.15rem .45rem">${escapeHtml(m.tipo_movimento)}</span></td>
                <td>${escapeHtml(m.origem || '—')}</td>
                <td style="font-weight:600;color:var(--${cls === 'danger' ? 'danger' : 'success'})">${qty}${formatQtd(m.quantidade)}</td>
                <td>${m.saldo_apos != null ? formatQtd(m.saldo_apos) : '—'}</td>
                <td>${m.custo_unitario ? formatCurrency(m.custo_unitario) : '—'}</td>
                <td>${m.motivo ? escapeHtml(m.motivo + (m.observacao ? ` — ${m.observacao}` : '')) : (m.id_compra ? `Compra #${m.id_compra}` : m.id_venda ? `Venda #${m.id_venda}` : '—')}</td>
                <td>${escapeHtml(m.usuario || '—')}</td>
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

// ─── MODAL DE EDIÇÃO ───────────────────────────────────────────────────────────

function abrirModalEdicao(titulo, campos, onSalvar) {
  editCtx = { onSalvar };
  document.getElementById('editModalTitulo').textContent = titulo;
  document.getElementById('editModalCampos').innerHTML = campos;
  document.getElementById('editModalOverlay').style.display = 'flex';
  aplicarMascarasCadastro();
  marcarModalComoLimpo('editModalOverlay');
}

async function fecharModalEdicao(force = false) {
  const fechado = await fecharModalFormulario('editModalOverlay', { reset: false, force });
  if (fechado) editCtx = null;
  return fechado;
}

async function salvarEdicao(event) {
  event.preventDefault();
  if (!editCtx) return;
  try {
    await editCtx.onSalvar();
    fecharModalEdicao(true);
  } catch (err) { showToast(err.message || 'Erro ao salvar', 'error'); }
}

function campoEdit(label, id, value, type = 'text', extra = '') {
  const req = /\brequired\b/.test(extra) ? ' <span class="cf-req">*</span>' : '';
  return `<div class="field"><label>${escapeHtml(label)}${req}</label>
    <input type="${type}" id="${id}" value="${escapeHtml(String(value ?? ''))}" ${extra} /></div>`;
}
function selectEdit(label, id, options, selected, required = false, extra = '') {
  const opts = options.map(([v, l]) =>
    `<option value="${escapeHtml(v)}" ${String(selected) === String(v) ? 'selected' : ''}>${escapeHtml(l)}</option>`
  ).join('');
  const req = required ? ' <span class="cf-req">*</span>' : '';
  return `<div class="field"><label>${escapeHtml(label)}${req}</label><select id="${id}" ${required ? 'required' : ''} ${extra}>${opts}</select></div>`;
}
// Campo Cidade (com lupa de busca) + UF (somente leitura) para os popups de Editar (ec_/ef_/ef2_).
// cidadeAtual é o registro de appState.cidades já vinculado ao cadastro sendo editado (ou null).
function campoLocalidadeEdit(prefix, cidadeAtual) {
  const nomeCidade = cidadeAtual ? cidadeAtual.cidade : '';
  const uf = cidadeAtual ? getEstadoUf(cidadeAtual.id_estado) : '';
  return `
    <div class="field"><label>Cidade</label>
      <div class="cf-lupa-group">
        <input type="text" id="${prefix}cidade_nome" value="${escapeHtml(nomeCidade)}" placeholder="Selecionar cidade..." readonly onclick="abrirBuscaCidade((c)=>selecionarCidadeGenerico('${prefix}',c))" />
        <input type="hidden" id="${prefix}cidade" value="${cidadeAtual ? cidadeAtual.id_cidade : ''}" />
        <button type="button" class="cf-lupa-btn" onclick="abrirBuscaCidade((c)=>selecionarCidadeGenerico('${prefix}',c))" title="Buscar cidade">🔍</button>
      </div>
    </div>
    <div class="field"><label>UF</label>
      <input type="text" id="${prefix}estado" value="${escapeHtml(uf)}" readonly /></div>`;
}

function editarProduto(id_produto) {
  const p = appState.produtos.find((x) => x.id_produto === id_produto);
  if (!p) return;
  const podeKardex = kanekoTemTopbar(currentUser?.perfil, 'operacoes', 'estoque');
  const id = p.id_produto;
  // As ações que antes ficavam na linha da tabela agora moram aqui.
  const acoes = `
    <div class="produto-acoes">
      ${podeKardex ? `<button type="button" class="btn-icon" onclick="_acaoDoProduto(mostrarMovimentosEstoque, ${id})" title="Histórico de entradas e saídas">📋 Kardex</button>` : ''}
      ${p.status === 'INATIVO'
        ? `<button type="button" class="btn-icon" onclick="_acaoDoProduto(reativarProduto, ${id})">↩️ Reativar</button>`
        : `<button type="button" class="btn-icon" onclick="_acaoDoProduto(darBaixaProduto, ${id})" title="Inativa o produto sem apagar o histórico">📤 Dar Baixa</button>`}
      <button type="button" class="btn-icon btn-danger-icon" onclick="_acaoDoProduto(excluirProduto, ${id})">🗑 Apagar</button>
    </div>`;
  const campos = `${acoes}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div style="grid-column:1/-1">${campoEdit('Descrição', 'ep_descProd', p.produto, 'text', 'required')}</div>
      ${selectEdit('Unidade', 'ep_undProd', _opcoesUnidades(p.unidade), p.unidade, true)}
      ${campoEdit('Preço de Venda', 'ep_precoVenda', p.preco_venda, 'number', 'min="0" step="0.01"')}
      ${campoEdit('Custo Médio (calculado pelas compras)', 'ep_custoMedio', p.custo_medio, 'number', 'readonly disabled')}
      ${campoEdit('Estoque Mínimo', 'ep_estoqueMin', parseFloat(p.estoque_minimo || 0), 'number', 'required min="0" step="any"')}
      ${campoEdit('Estoque Atual', 'ep_saldoAtual', parseFloat(p.saldo_atual || 0), 'number', 'readonly disabled')}
      ${selectEdit('Status', 'ep_status', [['ATIVO','Ativo'],['INATIVO','Inativo']], p.status)}
    </div>
    <p style="font-size:.8rem;color:var(--muted);margin-top:8px">O estoque atual é somente leitura aqui — puxado direto do módulo de Estoque. Para ajustar o saldo use a função <strong>Ajuste de Estoque</strong>.</p>`;
  abrirModalEdicao(`Editar Produto — ${p.produto}`, campos, async () => {
    const dados = {
      produto:        document.getElementById('ep_descProd').value,
      unidade:        document.getElementById('ep_undProd').value,
      preco_venda:    parseFloat(document.getElementById('ep_precoVenda').value||0),
      estoque_minimo: parseFloat(document.getElementById('ep_estoqueMin').value||0),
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

// Fecha a edição antes de abrir outra janela (Kardex, confirmação de baixa/exclusão), para
// ela não ficar por trás do modal de edição.
async function _acaoDoProduto(acao, id_produto) {
  if (!(await fecharModalEdicao())) return; // alterações não salvas: o usuário escolheu continuar editando
  acao(id_produto);
}

// Edição usa o mesmo formulário do cadastro (mesma ordem e validações). Busca o registro
// atualizado na API para não editar sobre dados desatualizados da listagem.
async function editarFornecedor(id_fornecedor) {
  try {
    const f = await fetchJson(`${API_BASE_URL}/api/fornecedores/${id_fornecedor}`);
    await abrirModalCadastroFornecedor(f);
  } catch (err) { showToast(err.message || 'Erro ao carregar fornecedor', 'error'); }
}

async function editarCliente(id_cliente) {
  const c = appState.clientes.find((x) => x.id_cliente === id_cliente);
  if (!c) return;
  await (appState.estados?.length ? Promise.resolve() : carregarAuxiliares());
  // Nome da condição atual no campo com lupa.
  if (c.id_condicao_pagamento && !appState.condicoesPagamento?.length) await carregarCondicoesPagamento();
  const cidadeAtual = c.id_cidade ? (appState.cidades || []).find((x) => String(x.id_cidade) === String(c.id_cidade)) : null;
  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="field" style="grid-column:1/-1"><label>Nome / Razão Social <span class="cf-req">*</span></label>
        <input type="text" id="ec_nome" value="${escapeHtml(c.cliente||'')}" required /></div>
      ${campoEdit('Nome Fantasia', 'ec_fantasia', c.nome_fantasia||'')}
      ${selectEdit('Tipo', 'ec_tipo', [['FISICA','Física'],['JURIDICA','Jurídica']], c.tipo, false, `onchange="ajustarDocumentoPorTipo('ec_tipo','ec_cpf','ec_rg',{trocou:true})"`)}
      ${campoEdit('CPF/CNPJ', 'ec_cpf', formatarCpfCnpj(c.cpf_cnpj))}
      ${campoEdit('RG / Insc. Estadual', 'ec_rg', c.rg_ins_est||'')}
      ${campoEdit('Data Nascimento', 'ec_nasc', c.data_nascimento ? c.data_nascimento.split('T')[0] : '', 'date')}
      ${campoEdit('E-mail', 'ec_email', c.email||'', 'email', 'required')}
      ${campoEdit('Telefone', 'ec_fone', formatarTelefone(c.telefone), 'text', 'title="Informe telefone ou celular"')}
      ${campoEdit('Celular', 'ec_celular', formatarTelefone(c.celular), 'text', 'title="Informe telefone ou celular"')}
      ${campoEdit('Site', 'ec_site', c.site||'')}
      ${campoEdit('Endereço', 'ec_ender', c.logradouro||'', 'text', 'required')}
      ${campoEdit('Número', 'ec_numero', c.numero||'')}
      ${campoEdit('Complemento', 'ec_complemento', c.complemento||'')}
      ${campoEdit('Bairro', 'ec_bairro', c.bairro||'', 'text', 'required')}
      ${campoEdit('CEP', 'ec_cep', formatarCEP(c.cep), 'text', 'required onblur="buscarCepGenerico(this.value,\'ec_\')"')}
      ${campoLocalidadeEdit('ec_', cidadeAtual)}
      ${campoCondicaoPagamentoEdit('ec_condicaoPagamento', c.id_condicao_pagamento)}
      ${selectEdit('Status', 'ec_status', [['ATIVO','Ativo'],['INATIVO','Inativo']], c.status||'ATIVO')}
    </div>`;
  abrirModalEdicao(`Editar Cliente — ${c.cliente}`, campos, async () => {
    if (!document.getElementById('ec_fone').value && !document.getElementById('ec_celular').value) {
      throw new Error('Informe telefone ou celular');
    }
    const dados = {
      cliente:               document.getElementById('ec_nome').value,
      nome_fantasia:         document.getElementById('ec_fantasia').value || null,
      tipo:                  document.getElementById('ec_tipo').value,
      cpf_cnpj:              somenteDigitos(document.getElementById('ec_cpf').value, 14),
      rg_ins_est:            document.getElementById('ec_rg').value || null,
      data_nascimento:       document.getElementById('ec_nasc').value || null,
      email:                 document.getElementById('ec_email').value || null,
      telefone:              formatarTelefone(document.getElementById('ec_fone').value) || null,
      celular:               formatarTelefone(document.getElementById('ec_celular').value) || null,
      site:                  document.getElementById('ec_site').value || null,
      logradouro:            document.getElementById('ec_ender').value || null,
      numero:                document.getElementById('ec_numero').value || null,
      complemento:           document.getElementById('ec_complemento').value || null,
      bairro:                document.getElementById('ec_bairro').value || null,
      cep:                   (document.getElementById('ec_cep').value || '').replace(/\D/g, '') || null,
      id_cidade:             parseInt(document.getElementById('ec_cidade').value||'0') || null,
      id_condicao_pagamento: parseInt(document.getElementById('ec_condicaoPagamento').value||'0') || null,
      status:                document.getElementById('ec_status').value,
    };
    await fetchJson(`${API_BASE_URL}/api/clientes/${id_cliente}`, { method: 'PUT', body: JSON.stringify(dados) });
    showToast('Cliente atualizado!');
    await carregarClientes();
    renderizarClientesHistory();
    renderizarSelectClientes();
  });
  ajustarDocumentoPorTipo('ec_tipo', 'ec_cpf', 'ec_rg');
}

// ─── ITENS DA VENDA (multi-produto) ────────────────────────────────────────────

function populateItemSelect(sel) {
  sel.innerHTML = '<option value="">Produto…</option>' +
    appState.produtos.filter((p) => p.status !== 'INATIVO').map((p) =>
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

    await (appState.cidades?.length ? Promise.resolve() : carregarAuxiliares());

    // Encontra estado pela UF, e a cidade do CEP dentro daquele estado.
    const estado = (appState.estados || []).find((e) =>
      (e.uf || e.sigla || '').toUpperCase() === (data.uf || '').toUpperCase()
    );
    if (!estado) return;
    const nomeBuscado = (data.localidade || '').toLowerCase();
    const cidade = (appState.cidades || []).find((c) =>
      String(c.id_estado) === String(estado.id_estado) && (c.cidade || '').toLowerCase() === nomeBuscado
    );
    // Se a cidade do CEP ainda não existe no banco, os campos ficam vazios —
    // o usuário cadastra pela lupa.
    if (!cidade) return;

    if (tipo === 'Colab') selecionarCidadeParaColab(cidade);
    else if (tipo === 'Cliente') selecionarCidadeParaCliente(cidade);
    else if (tipo === 'Fornecedor') selecionarCidadeParaFornecedor(cidade);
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
      <td>${escapeHtml(formatarCPF(f.cpf_cnpj) || '—')}</td>
      <td>${escapeHtml(f.nome_cargo || '—')}</td>
      <td>${escapeHtml(f.email || '—')}</td>
      <td>${escapeHtml(formatarTelefone(f.telefone) || '—')}</td>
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
  const cidadeAtual = f.id_cidade ? (appState.cidades || []).find((x) => String(x.id_cidade) === String(f.id_cidade)) : null;
  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div style="grid-column:1/-1">${campoEdit('Nome Completo', 'ef2_nome', f.funcionario, 'text', 'required')}</div>
      ${campoEdit('CPF', 'ef2_doc', formatarCPF(f.cpf_cnpj))}
      ${campoEdit('RG', 'ef2_rg', f.registro_geral||'')}
      <div class="field"><label id="ef2_cnh_label">CNH:</label>
        <input type="text" id="ef2_cnh" value="${escapeHtml(f.cnh||'')}" maxlength="11" /></div>
      ${cargoOpts.length ? selectEdit('Cargo', 'ef2_cargo', cargoOpts, String(f.id_cargo||''), true, 'onchange="atualizarObrigatoriedadeCnh(this.value,\'ef2_\')"') : campoEdit('Cargo (ID)', 'ef2_cargo', f.id_cargo||'', 'number', 'required')}
      ${campoEdit('Salário (R$)', 'ef2_salario', f.salario||'', 'number')}
      ${campoEdit('Data Nascimento', 'ef2_nascimento', f.data_nascimento ? f.data_nascimento.split('T')[0] : '', 'date', 'required')}
      ${campoEdit('Data Contratado', 'ef2_admissao', f.data_contratado ? f.data_contratado.split('T')[0] : '', 'date', 'required')}
      ${campoEdit('Data Demitido', 'ef2_demissao', f.data_demitido ? f.data_demitido.split('T')[0] : '', 'date')}
      ${campoEdit('E-mail', 'ef2_email', f.email||'', 'email')}
      ${campoEdit('Telefone', 'ef2_fone', formatarTelefone(f.telefone), 'text', 'required')}
      ${campoEdit('Endereço', 'ef2_ender', f.logradouro||'')}
      ${campoEdit('Número', 'ef2_numero', f.numero||'')}
      ${campoEdit('Bairro', 'ef2_bairro', f.bairro||'')}
      ${campoEdit('CEP', 'ef2_cep', formatarCEP(f.cep), 'text', 'onblur="buscarCepGenerico(this.value,\'ef2_\')"')}
      ${campoLocalidadeEdit('ef2_', cidadeAtual)}
      ${selectEdit('Status', 'ef2_status', [['ATIVO','Ativo'],['AFASTADO','Afastado'],['INATIVO','Inativo']], f.status||'ATIVO')}
    </div>`;
  abrirModalEdicao(`Editar Funcionário — ${f.funcionario}`, campos, async () => {
    const idCargoSelecionado = parseInt(document.getElementById('ef2_cargo').value || '0');
    const cargoSelecionado = (appState.cargos || []).find((c) => c.id_cargo === idCargoSelecionado);
    const cnhVal = document.getElementById('ef2_cnh').value;
    if (cargoSelecionado && /motorista/i.test(cargoSelecionado.cargo) && !cnhVal) {
      throw new Error('CNH é obrigatória para o cargo de Motorista');
    }
    const dados = {
      funcionario:    document.getElementById('ef2_nome').value,
      cpf_cnpj:       somenteDigitos(document.getElementById('ef2_doc').value, 11),
      registro_geral: document.getElementById('ef2_rg').value || null,
      cnh:            cnhVal || null,
      id_cargo:       parseInt(document.getElementById('ef2_cargo').value||'0') || undefined,
      salario:        parseFloat(document.getElementById('ef2_salario').value||'0') || null,
      data_nascimento:document.getElementById('ef2_nascimento').value || null,
      data_contratado:document.getElementById('ef2_admissao').value || null,
      data_demitido:  document.getElementById('ef2_demissao').value || null,
      email:          document.getElementById('ef2_email').value || null,
      telefone:       formatarTelefone(document.getElementById('ef2_fone').value) || null,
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
  atualizarObrigatoriedadeCnh(f.id_cargo, 'ef2_');
}

async function cadastrarFuncionario(event) {
  event.preventDefault();
  const cpfVal   = document.getElementById('cpfColab').value;
  const emailVal = document.getElementById('emailColab').value;
  const cepVal   = document.getElementById('cepColab').value;
  const foneVal  = document.getElementById('foneColab')?.value;
  const nascVal  = document.getElementById('dataNascColab')?.value;
  const admissaoVal = document.getElementById('admissaoColab')?.value;
  if (cpfVal && !validarCPF(cpfVal.replace(/\D/g, ''))) { showToast('CPF inválido — verifique os dígitos', 'error'); return; }
  if (!validarEmail(emailVal))   { showToast('E-mail inválido', 'error'); return; }
  if (!foneVal)                  { showToast('Telefone é obrigatório', 'error'); return; }
  if (!validarTelefone(foneVal)) { showToast('Telefone inválido — use formato (XX) XXXXX-XXXX', 'error'); return; }
  if (!validarCEP(cepVal))       { showToast('CEP inválido — use formato 00000-000', 'error'); return; }
  if (!nascVal)                  { showToast('Data de nascimento é obrigatória', 'error'); return; }
  if (!admissaoVal)              { showToast('Data de admissão é obrigatória', 'error'); return; }
  const idCargo = parseInt(document.getElementById('idCargoColab')?.value || '0');
  if (!idCargo) { showToast('Selecione um cargo para o funcionário', 'error'); return; }
  const cargoSelecionado = (appState.cargos || []).find((c) => c.id_cargo === idCargo);
  const cnhVal = document.getElementById('cnhColab')?.value;
  if (cargoSelecionado && /motorista/i.test(cargoSelecionado.cargo) && !cnhVal) {
    showToast('CNH é obrigatória para o cargo de Motorista', 'error'); return;
  }
  await withLoading(event, async () => {
    const dados = {
      funcionario:    document.getElementById('nomeColab').value,
      cpf_cnpj:       cpfVal.replace(/\D/g, ''),
      registro_geral: document.getElementById('rgColab').value || null,
      cnh:            document.getElementById('cnhColab').value || null,
      data_nascimento:document.getElementById('dataNascColab').value || null,
      sexo:           document.getElementById('sexoColab').value || null,
      id_cargo:       idCargo,
      salario:        parseFloat(document.getElementById('salarioColab').value || '0') || null,
      data_contratado:document.getElementById('admissaoColab').value || null,
      email:          emailVal || null,
      telefone:       formatarTelefone(document.getElementById('foneColab').value) || null,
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
      fecharModalCadastroColaborador(true);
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

    await (appState.cidades?.length ? Promise.resolve() : carregarAuxiliares());
    const estado = (appState.estados || []).find((e) => (e.uf || '').toUpperCase() === (data.uf || '').toUpperCase());
    if (!estado) return;
    const nomeBuscado = (data.localidade || '').toLowerCase();
    const cidade = (appState.cidades || []).find((c) =>
      String(c.id_estado) === String(estado.id_estado) && (c.cidade || '').toLowerCase() === nomeBuscado
    );
    if (!cidade) return; // cidade do CEP ainda não cadastrada — usuário cadastra pela lupa
    selecionarCidadeGenerico(prefix, cidade);
  } catch { /* silencia erro de rede */ }
}

// ─── USUÁRIOS ──────────────────────────────────────────────────────────────────

// Módulos que podem ser concedidos individualmente a um usuário, além do perfil dele.
// As chaves ("secao:subitem") espelham exatamente MODULOS_EXTRA_VALIDOS do server.js.
const MODULOS_EXTRA_INFO = [
  { grupo: 'Cadastros',  chave: 'cadastros:clientes',       label: 'Clientes',          icone: '👥' },
  { grupo: 'Cadastros',  chave: 'cadastros:fornecedores',   label: 'Fornecedores',      icone: '🏭' },
  { grupo: 'Cadastros',  chave: 'cadastros:produtos',       label: 'Produtos',          icone: '🏷️' },
  { grupo: 'Cadastros',  chave: 'cadastros:localidades',    label: 'Países / Estados / Cidades', icone: '🌎' },
  { grupo: 'Operações',  chave: 'operacoes:vendas',         label: 'Vendas / NF-e',     icone: '🧾' },
  { grupo: 'Operações',  chave: 'operacoes:estoque',        label: 'Estoque',           icone: '📦' },
  { grupo: 'Operações',  chave: 'operacoes:orcamentos',     label: 'Orçamentos',        icone: '📝' },
  { grupo: 'Operações',  chave: 'operacoes:pedidosCompra',  label: 'Pedidos de Compra', icone: '🛒' },
  { grupo: 'Operações',  chave: 'operacoes:compras',        label: 'Compras (Notas de Entrada)', icone: '🧾' },
  { grupo: 'Financeiro', chave: 'financeiro:contasPagar',   label: 'Contas a Pagar',    icone: '💳' },
  { grupo: 'Financeiro', chave: 'financeiro:contasReceber', label: 'Contas a Receber',  icone: '💰' },
  { grupo: 'Financeiro', chave: 'financeiro:condicoesPagamento', label: 'Condições de Pagamento', icone: '💳' },
  { grupo: 'Sistema',    chave: 'sistema:colaboradores',    label: 'Colaboradores',     icone: '👷' },
];

function renderizarChecklistPermissoesExtra(selecionadas = []) {
  const grupos = {};
  MODULOS_EXTRA_INFO.forEach((m) => { (grupos[m.grupo] ??= []).push(m); });
  const opcoes = Object.entries(grupos).map(([grupo, itens]) => `
    <div class="pmx-group">
      <div class="pmx-group-title">${escapeHtml(grupo)}</div>
      <div class="pmx-group-itens">
      ${itens.map((m) => `
        <label class="pmx-option">
          <input type="checkbox" class="perm-extra-checkbox" data-modulo="${m.chave}"
                 ${selecionadas.includes(m.chave) ? 'checked' : ''}
                 onchange="_pmxAtualizarLabel(this.closest('.pmx-select'))" />
          <span class="pmx-option-icon">${m.icone}</span>
          ${escapeHtml(m.label)}
        </label>`).join('')}
      </div>
    </div>`).join('');
  const qtd = selecionadas.length;
  // O campo abre um POPUP centralizado (backdrop + painel). As caixas ficam dentro do próprio
  // .pmx-select (no formulário), então coletarPermissoesExtra() e o aviso de dados não salvos
  // continuam enxergando as seleções.
  return `
    <div class="pmx-select">
      <button type="button" class="pmx-trigger" onclick="pmxAbrir(this)">
        <span class="pmx-trigger-label">${_pmxResumo(selecionadas)}</span>
        <span class="pmx-trigger-right">
          <span class="pmx-trigger-badge" style="${qtd ? '' : 'display:none'}">${qtd}</span>
          <svg class="pmx-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="9 6 15 12 9 18"/>
          </svg>
        </span>
      </button>
      <div class="pmx-backdrop" onclick="pmxFechar(this)"></div>
      <div class="pmx-panel" role="dialog" aria-modal="true" aria-label="Permissões extras">
        <div class="pmx-panel-header">
          <div>
            <div class="pmx-panel-title">Permissões extras</div>
            <div class="pmx-panel-sub">Módulos liberados para este usuário além do que o perfil já permite.</div>
          </div>
          <button type="button" class="pmx-panel-close" onclick="pmxFechar(this)" title="Fechar">✕</button>
        </div>
        <div class="pmx-panel-body">${opcoes}</div>
        <div class="pmx-panel-footer">
          <span class="pmx-panel-count"></span>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn btn-secondary" onclick="_pmxLimpar(this)">Limpar</button>
            <button type="button" class="btn btn-primary" onclick="pmxFechar(this)">Concluir</button>
          </div>
        </div>
      </div>
    </div>`;
}

// Texto do campo fechado: nomes dos módulos escolhidos (ou o convite para selecionar).
function _pmxResumo(chaves) {
  if (!chaves.length) return 'Selecionar módulos';
  const nomes = chaves.map((c) => MODULOS_EXTRA_INFO.find((m) => m.chave === c)?.label || c);
  return escapeHtml(nomes.length <= 2 ? nomes.join(', ') : `${nomes.slice(0, 2).join(', ')} e mais ${nomes.length - 2}`);
}

function _pmxLimpar(el) {
  const wrap = el.closest('.pmx-select');
  if (!wrap) return;
  wrap.querySelectorAll('.perm-extra-checkbox:checked').forEach((cb) => { cb.checked = false; });
  _pmxAtualizarLabel(wrap);
}

function pmxAbrir(btn) {
  const wrap = btn.closest('.pmx-select');
  if (!wrap) return;
  document.querySelectorAll('.pmx-select.open').forEach((el) => el.classList.remove('open'));
  _pmxAtualizarLabel(wrap);
  wrap.classList.add('open');
  setTimeout(() => wrap.querySelector('.perm-extra-checkbox')?.focus(), 50);
}

function pmxFechar(el) {
  const wrap = el?.closest?.('.pmx-select');
  (wrap ? [wrap] : document.querySelectorAll('.pmx-select.open')).forEach((w) => w.classList.remove('open'));
}

function _pmxAtualizarLabel(wrap) {
  if (!wrap) return;
  const chaves = Array.from(wrap.querySelectorAll('.perm-extra-checkbox:checked')).map((cb) => cb.dataset.modulo);
  const qtd = chaves.length;
  const badge = wrap.querySelector('.pmx-trigger-badge');
  if (badge) { badge.textContent = qtd; badge.style.display = qtd ? '' : 'none'; }
  const label = wrap.querySelector('.pmx-trigger-label');
  if (label) label.innerHTML = _pmxResumo(chaves);
  const contador = wrap.querySelector('.pmx-panel-count');
  if (contador) contador.textContent = qtd ? `${qtd} módulo${qtd > 1 ? 's' : ''} selecionado${qtd > 1 ? 's' : ''}` : 'Nenhum módulo selecionado';
}

function coletarPermissoesExtra(containerSelector) {
  const root = document.querySelector(containerSelector);
  if (!root) return [];
  return Array.from(root.querySelectorAll('.perm-extra-checkbox:checked')).map((el) => el.dataset.modulo);
}

function abrirModalCadastroUsuario() {
  renderizarSelectFuncionarios();
  carregarPerfis();
  const permEl = document.getElementById('permissoesExtraUsuario');
  if (permEl) permEl.innerHTML = renderizarChecklistPermissoesExtra([]);
  document.getElementById('modalCadastroUsuario').style.display = 'flex';
  marcarModalComoLimpo('modalCadastroUsuario');
}

function fecharModalCadastroUsuario(force = false) {
  return fecharModalFormulario('modalCadastroUsuario', { force });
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
  setTableLoading('usuariosBody', 5);
  try {
    const users = await fetchJson(`${API_BASE_URL}/api/usuarios`);
    appState.usuarios = users;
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
        ${u.two_factor_enabled ? `<button class="btn-icon"
          data-id="${u.id_usuario}" data-login="${escapeHtml(u.login)}" title="Usuário perdeu acesso ao app autenticador"
          onclick="desativar2FAUsuario(+this.dataset.id,this.dataset.login)">🔐 Desativar 2FA</button>` : ''}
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
      permissoes_extra: coletarPermissoesExtra('#permissoesExtraUsuario'),
    };
    try {
      await fetchJson(`${API_BASE_URL}/api/usuarios`, { method: 'POST', body: JSON.stringify(dados) });
      showToast('Usuário criado com sucesso!');
      fecharModalCadastroUsuario(true);
      await carregarUsuarios();
      await carregarFuncionarios();
    } catch (err) { showToast(err.message || 'Erro ao criar usuário', 'error'); }
  });
}

async function excluirUsuario(id_usuario, login) {
  const senha = await confirmarAcaoComSenha(`Excluir o usuário "${login || id_usuario}"? O acesso ao sistema será revogado.`, 'Excluir Usuário');
  if (!senha) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/usuarios/${id_usuario}`, { method: 'DELETE', body: JSON.stringify({ senha }) });
    showToast('Usuário removido!');
    await carregarUsuarios();
  } catch (err) { showToast(err.message || 'Erro ao remover usuário', 'error'); }
}

async function desativar2FAUsuario(id_usuario, login) {
  if (!(await confirmarAcao(`Desativar o 2FA de "${login || id_usuario}"? Use em caso de perda do dispositivo autenticador.`, 'Desativar 2FA'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/usuarios/${id_usuario}/2fa/desativar`, { method: 'POST' });
    showToast('2FA desativado para este usuário!');
    await carregarUsuarios();
  } catch (err) { showToast(err.message || 'Erro ao desativar 2FA', 'error'); }
}

function editarUsuario(id_usuario, login, perfil, status) {
  const perfilOpts = (appState.perfis || []).length
    ? appState.perfis.map(p => [p.nome_perfil, p.nome_perfil])
    : [['ADMIN','ADMIN'],['SUPERVISOR','SUPERVISOR'],['FINANCEIRO','FINANCEIRO'],
       ['ESTOQUE','ESTOQUE'],['COMPRAS','COMPRAS'],['VENDAS','VENDAS'],['ATENDENTE','ATENDENTE']];
  const perfilAtual = perfil || '';
  const usuarioAtual = (appState.usuarios || []).find((u) => u.id_usuario === id_usuario);
  const permissoesAtuais = usuarioAtual?.permissoes_extra || [];

  const campos = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      ${campoEdit('Login', 'eu_login', login, 'text', 'required')}
      ${campoEdit('E-mail', 'eu_email', usuarioAtual?.email_login || '', 'email')}
      ${selectEdit('Perfil', 'eu_perfil', perfilOpts, String(perfilAtual))}
      ${selectEdit('Status', 'eu_status', [['ATIVO','Ativo'],['INATIVO','Inativo']], status)}
      <div style="grid-column:1/-1">${campoEdit('Nova Senha (deixe em branco para manter)', 'eu_senha', '', 'password')}</div>
    </div>
    <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
      <div style="font-size:.82rem;font-weight:600;color:var(--text);margin-bottom:8px">
        Permissões extras <span style="font-weight:400;color:var(--muted)">(acesso além do perfil acima)</span>
      </div>
      <div id="eu_permissoesExtra">${renderizarChecklistPermissoesExtra(permissoesAtuais)}</div>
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
    await fetchJson(`${API_BASE_URL}/api/usuarios/${id_usuario}/permissoes`, {
      method: 'PUT',
      body: JSON.stringify({ permissoes_extra: coletarPermissoesExtra('#eu_permissoesExtra') }),
    });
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
  setTableLoading('contasPagarBody', 9);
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
  const totalAberto = abertas.reduce((s, p) => s + _saldoTitulo(p), 0);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const vencidas = abertas.filter((p) => p.vencimento && _dataLocal(p.vencimento) < hoje);
  const totalVencido = vencidas.reduce((s, p) => s + _saldoTitulo(p), 0);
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
    const venc = p.vencimento ? _dataLocal(p.vencimento) : null;
    const vencida = venc && venc < hoje && p.status === 'ABERTA';
    const statusCls = p.status === 'PAGA' ? 'success' : p.status === 'CANCELADA' ? '' : vencida ? 'danger' : 'warning';
    return `<tr>
      <td title="Compra #${p.id_compra}${p.serie != null ? ` — NF série ${p.serie}` : ''}">${escapeHtml(String(p.numero_nfe || ''))}</td>
      <td>${escapeHtml(String(p.numero_parcela || 1))}</td>
      <td>${escapeHtml(p.fornecedor || '—')}</td>
      <td>${escapeHtml(p.forma_pagamento || '—')}</td>
      <td>${_celulaValorTitulo(p)}</td>
      <td>${formatDate(p.vencimento)}</td>
      <td>${formatDate(p.data_pagamento)}</td>
      <td><span class="status ${statusCls}" style="font-size:.75rem">${escapeHtml(p.status||'—')}</span></td>
      <td style="white-space:nowrap">${_acoesTitulo('pagar', p.id_compra, p.numero_parcela, p.status, p.valor_baixado)}</td>
    </tr>`;
  }).join('');
}

// ─── AÇÕES DE TÍTULOS (pagar/receber) ─────────────────────────────────────────
// Baixa: qualquer perfil financeiro. Estorno e cancelamento: só gestor e com motivo (a API
// confere de novo e grava tudo na auditoria). Parcela cancelada não tem mais ação.
const _TITULO = {
  pagar:   { url: 'contas-pagar',   quitado: 'PAGA',     campoData: 'data_pagamento',   verbo: 'Pagar',   recarregar: () => carregarContasPagar() },
  receber: { url: 'contas-receber', quitado: 'RECEBIDA', campoData: 'data_recebimento', verbo: 'Receber', recarregar: () => carregarContasReceber() },
};

function _acoesTitulo(tipo, idRef, parcela, status, valorBaixado = 0) {
  const t = _TITULO[tipo];
  const btn = (txt, acao, cor = '') =>
    `<button class="btn btn-secondary" style="font-size:.75rem;padding:.25rem .6rem;${cor}" onclick="acaoTitulo('${tipo}',${idRef},${parcela},'${acao}')">${txt}</button>`;
  const temBaixa = parseFloat(valorBaixado || 0) > 0;
  const historico = temBaixa ? ' ' + btn('Baixas', 'historico') : '';
  if (status === 'ABERTA')
    return btn(t.verbo, 'baixar') + historico + (ehGestor() && !temBaixa ? ' ' + btn('Cancelar', 'cancelar', 'color:var(--danger)') : '');
  if (status === t.quitado) return temBaixa ? btn('Baixas', 'historico') : '—';
  return '—';
}

// Valor da parcela; se já teve pagamento parcial, mostra também o saldo.
function _celulaValorTitulo(p) {
  const baixado = parseFloat(p.valor_baixado || 0);
  if (p.status !== 'ABERTA' || !(baixado > 0)) return formatCurrency(p.valor);
  return `${formatCurrency(p.valor)}<br><small style="color:var(--warning)">saldo ${formatCurrency(parseFloat(p.valor) - baixado)}</small>`;
}
const _saldoTitulo = (p) => parseFloat(p.saldo ?? (parseFloat(p.valor || 0) - parseFloat(p.valor_baixado || 0)));

// Formulário genérico (modalFormulario). `coletar` devolve o valor a resolver, ou null para
// manter o modal aberto (ex.: validação falhou). Resolve null se o usuário voltar.
function abrirFormulario({ titulo, html, textoConfirmar = 'Confirmar', aoAbrir, coletar, semConfirmar = false }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('modalFormulario');
    const sim = document.getElementById('modalFormularioSim');
    const nao = document.getElementById('modalFormularioNao');
    document.getElementById('modalFormularioTitulo').textContent = titulo;
    document.getElementById('modalFormularioCorpo').innerHTML = html;
    sim.textContent = textoConfirmar;
    sim.style.display = semConfirmar ? 'none' : '';
    nao.textContent = semConfirmar ? 'Fechar' : 'Voltar';
    modal.style.display = 'flex';
    const fechar = (v) => { modal.style.display = 'none'; sim.onclick = null; nao.onclick = null; resolve(v); };
    sim.onclick = async () => { const v = await coletar(); if (v != null) fechar(v); };
    nao.onclick = () => fechar(null);
    if (aoAbrir) aoAbrir(fechar);
  });
}

// Baixa (total ou parcial) com juros, multa e desconto sugeridos pela condição de pagamento.
async function abrirBaixaTitulo(tipo, idRef, parcela) {
  const t = _TITULO[tipo];
  const base = `${API_BASE_URL}/api/${t.url}/${idRef}/${parcela}`;
  let sim;
  try { sim = await fetchJson(`${base}/encargos`); } catch (e) { showToast(e.message, 'error'); return; }
  const campo = (id, rotulo, valor, extra = '') =>
    `<div class="form-group"><label for="${id}">${rotulo}</label><input id="${id}" type="number" step="0.01" min="0" value="${valor}" ${extra}></div>`;
  const html = `
    <p style="margin:0 0 12px;color:var(--muted)">Saldo da parcela: <strong>${formatCurrency(sim.saldo)}</strong>.
      Pode ${t.verbo === 'Pagar' ? 'pagar' : 'receber'} só uma parte — a parcela fica em aberto até o saldo zerar.</p>
    <div class="form-row" style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      ${campo('bxValor', 'Valor a abater do saldo', sim.saldo.toFixed(2), `max="${sim.saldo}"`)}
      <div class="form-group"><label for="bxData">Data</label><input id="bxData" type="date" value="${sim.data}" max="${_hojeLocalISO()}"></div>
      ${campo('bxJuros', 'Juros', sim.juros.toFixed(2))}
      ${campo('bxMulta', 'Multa', sim.multa.toFixed(2))}
      ${campo('bxDesconto', 'Desconto', sim.desconto.toFixed(2))}
      <div class="form-group"><label>Total ${t.verbo === 'Pagar' ? 'a pagar' : 'a receber'}</label>
        <div id="bxTotal" style="font-size:1.2rem;font-weight:700;padding:.4rem 0"></div></div>
    </div>
    <p id="bxInfo" style="font-size:.8rem;color:var(--muted);margin:4px 0 0"></p>`;
  const v = (id) => parseFloat(document.getElementById(id).value || 0) || 0;
  const atualizarTotal = () => {
    document.getElementById('bxTotal').textContent = formatCurrency(v('bxValor') + v('bxJuros') + v('bxMulta') - v('bxDesconto'));
  };
  const info = (s) => {
    document.getElementById('bxInfo').textContent = s.dias_atraso > 0
      ? `${s.dias_atraso} dia(s) de atraso: juros e multa da condição de pagamento. Reduzir exige supervisor.`
      : (s.desconto > 0 ? 'Em dia: desconto da condição de pagamento. Desconto maior exige supervisor.' : 'Em dia, sem encargos.');
  };
  const recalcular = async () => {
    try {
      const s = await fetchJson(`${base}/encargos?valor=${v('bxValor')}&data=${document.getElementById('bxData').value}`);
      document.getElementById('bxJuros').value = s.juros.toFixed(2);
      document.getElementById('bxMulta').value = s.multa.toFixed(2);
      document.getElementById('bxDesconto').value = s.desconto.toFixed(2);
      info(s); atualizarTotal();
    } catch (e) { /* mantém os valores digitados */ }
  };
  const corpo = await abrirFormulario({
    titulo: `${t.verbo === 'Pagar' ? 'Pagamento' : 'Recebimento'} — parcela ${parcela}`,
    html, textoConfirmar: 'Registrar baixa',
    aoAbrir: () => {
      info(sim); atualizarTotal();
      document.getElementById('bxValor').addEventListener('change', recalcular);
      document.getElementById('bxData').addEventListener('change', recalcular);
      ['bxJuros', 'bxMulta', 'bxDesconto', 'bxValor'].forEach((id) => document.getElementById(id).addEventListener('input', atualizarTotal));
    },
    coletar: () => {
      const valor = v('bxValor');
      if (!(valor > 0) || valor > sim.saldo + 0.005) { showToast(`Informe um valor entre 0,01 e ${formatCurrency(sim.saldo)}`, 'warning'); return null; }
      return { valor, data: document.getElementById('bxData').value, juros: v('bxJuros'), multa: v('bxMulta'), desconto: v('bxDesconto') };
    },
  });
  if (!corpo) return;
  try {
    const r = await fetchJson(`${base}/baixas`, { method: 'POST', body: JSON.stringify(corpo) });
    showToast(r.status === 'ABERTA' ? `Baixa parcial registrada — saldo ${formatCurrency(r.saldo)}` : 'Parcela quitada');
    await t.recarregar();
    fetchJson(`${API_BASE_URL}/api/dashboard/resumo`).then((x) => { _resumoDashboard = x; renderizarDashboard(); }).catch(() => {});
  } catch (e) { showToast(e.message || 'Erro ao registrar a baixa', 'error'); }
}

// Histórico de baixas da parcela, com estorno por baixa (gestor + motivo).
async function abrirHistoricoBaixas(tipo, idRef, parcela) {
  const t = _TITULO[tipo];
  let baixas;
  try { baixas = await fetchJson(`${API_BASE_URL}/api/${t.url}/${idRef}/${parcela}/baixas`); } catch (e) { showToast(e.message, 'error'); return; }
  const linhas = baixas.map((b) => `<tr style="${b.estornada ? 'opacity:.55;text-decoration:line-through' : ''}">
      <td>${formatDate(b.data_baixa)}</td>
      <td>${formatCurrency(b.valor_principal)}</td>
      <td>${formatCurrency(parseFloat(b.juros) + parseFloat(b.multa))}</td>
      <td>${formatCurrency(b.desconto)}</td>
      <td><strong>${formatCurrency(b.valor_pago)}</strong></td>
      <td style="font-size:.75rem">${escapeHtml(b.usuario || '—')}</td>
      <td>${b.estornada ? `<span title="${escapeHtml(b.motivo_estorno || '')}" style="font-size:.75rem">estornada</span>`
        : ehGestor() ? `<button class="btn btn-secondary" style="font-size:.72rem;padding:.2rem .5rem" data-estornar="${b.id_baixa}">Estornar</button>` : ''}</td>
    </tr>`).join('');
  await abrirFormulario({
    titulo: `Baixas — parcela ${parcela}`, semConfirmar: true, coletar: () => null,
    html: `<table class="history-table" style="width:100%"><thead><tr><th>Data</th><th>Principal</th><th>Juros+multa</th><th>Desconto</th><th>Pago</th><th>Usuário</th><th></th></tr></thead>
      <tbody>${linhas || '<tr><td colspan="7" class="empty">Nenhuma baixa</td></tr>'}</tbody></table>`,
    aoAbrir: (fechar) => {
      document.querySelectorAll('#modalFormularioCorpo [data-estornar]').forEach((el) => {
        el.onclick = async () => {
          const motivo = await pedirMotivo('A baixa é desfeita e o valor volta ao saldo da parcela (ex.: cheque devolvido, lançamento errado).', 'Estornar baixa');
          if (!motivo) return;
          try {
            await fetchJson(`${API_BASE_URL}/api/${t.url}/baixas/${el.dataset.estornar}/estorno`, { method: 'POST', body: JSON.stringify({ motivo }) });
            showToast('Baixa estornada');
            fechar(null);
            await t.recarregar();
          } catch (e) { showToast(e.message, 'error'); }
        };
      });
    },
  });
}

async function acaoTitulo(tipo, idRef, parcela, acao) {
  const t = _TITULO[tipo];
  let body;
  if (acao === 'baixar') return abrirBaixaTitulo(tipo, idRef, parcela);
  if (acao === 'historico') return abrirHistoricoBaixas(tipo, idRef, parcela);
  {
    const motivo = await pedirMotivo(
      acao === 'estornar' ? 'A parcela volta para ABERTA (ex.: cheque devolvido, baixa lançada por engano).'
                          : 'A parcela deixa de ser cobrada. Esta ação não pode ser desfeita.',
      acao === 'estornar' ? 'Estornar baixa' : 'Cancelar parcela');
    if (!motivo) return;
    body = { status: acao === 'estornar' ? 'ABERTA' : 'CANCELADA', motivo };
  }
  try {
    await fetchJson(`${API_BASE_URL}/api/${t.url}/${idRef}/${parcela}`, { method: 'PUT', body: JSON.stringify(body) });
    showToast(acao === 'baixar' ? 'Baixa registrada' : acao === 'estornar' ? 'Baixa estornada' : 'Parcela cancelada');
    await t.recarregar();
    fetchJson(`${API_BASE_URL}/api/dashboard/resumo`).then((r) => { _resumoDashboard = r; renderizarDashboard(); }).catch(() => {});
  } catch (e) { showToast(e.message || 'Erro ao atualizar a parcela', 'error'); }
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
    const venc = p.vencimento ? _dataLocal(p.vencimento) : null;
    const vencida = venc && venc < hoje && p.status === 'ABERTA';
    const statusCls = p.status === 'RECEBIDA' ? 'success' : p.status === 'CANCELADA' ? '' : vencida ? 'danger' : 'warning';
    return `<tr>
      <td>${escapeHtml(String(p.id_venda || ''))}</td>
      <td>${escapeHtml(p.cliente || '—')}</td>
      <td>${escapeHtml(String(p.numero_parcela || 1))}</td>
      <td>${escapeHtml(p.forma_pagamento || '—')}</td>
      <td>${_celulaValorTitulo(p)}</td>
      <td>${formatDate(p.vencimento)}</td>
      <td>${formatDate(p.data_recebimento)}</td>
      <td><span class="status ${statusCls}" style="font-size:.75rem">${escapeHtml(p.status||'—')}</span></td>
      <td style="white-space:nowrap">${_acoesTitulo('receber', p.id_venda, p.numero_parcela, p.status, p.valor_baixado)}</td>
    </tr>`;
  }).join('');
}

function _atualizarResumoContasReceber(dados) {
  const hoje = new Date(); hoje.setHours(0,0,0,0);
  const abertas  = dados.filter((p) => p.status === 'ABERTA');
  const vencidas = abertas.filter((p) => p.vencimento && _dataLocal(p.vencimento) < hoje);
  const total    = abertas.reduce((s, p) => s + _saldoTitulo(p), 0);
  const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setEl('crQtdAberto',  abertas.length);
  setEl('crQtdVencidas', vencidas.length);
  setEl('crTotalAberto', formatCurrency(total));
}

// ─── FILTROS CONTAS A PAGAR / RECEBER ─────────────────────────────────────────

let _dadosContasPagar   = [];
let _dadosContasReceber = [];

function filtrarContasPagar(filtro) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const idMap = { TODAS:'cpFiltroTodas', ABERTA:'cpFiltroAbertas', VENCIDA:'cpFiltroVencidas', PAGA:'cpFiltroPagas' };
  _ativarFiltroCp(idMap[filtro] || 'cpFiltroTodas');
  const dados = filtro === 'TODAS' ? _dadosContasPagar
    : filtro === 'VENCIDA' ? _dadosContasPagar.filter(p => p.status === 'ABERTA' && p.vencimento && _dataLocal(p.vencimento) < hoje)
    : _dadosContasPagar.filter(p => p.status === filtro);
  renderizarContasPagar(dados);
}

function filtrarContasReceber(filtro) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const idMap = { TODAS:'crFiltroTodas', ABERTA:'crFiltroAbertas', VENCIDA:'crFiltroVencidas', RECEBIDA:'crFiltroRecebidas' };
  _ativarFiltroCr(idMap[filtro] || 'crFiltroTodas');
  const dados = filtro === 'TODAS' ? _dadosContasReceber
    : filtro === 'VENCIDA' ? _dadosContasReceber.filter(p => p.status === 'ABERTA' && p.vencimento && _dataLocal(p.vencimento) < hoje)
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

function exportarClientesExcel() { exportarCSV(`${API_BASE_URL}/api/clientes/export.xlsx`, 'clientes.xlsx'); }
function exportarVendasExcel()   { exportarCSV(`${API_BASE_URL}/api/vendas/export.xlsx`,   'vendas.xlsx');   }
function exportarLogsExcel()     { exportarCSV(`${API_BASE_URL}/api/logs/export.xlsx`,     'logs.xlsx');     }

async function baixarBackup() {
  if (currentUser?.perfil !== 'ADMIN') { showToast('Apenas o administrador pode baixar o backup', 'error'); return; }
  const dataHora = new Date().toISOString().slice(0, 10);
  await exportarCSV(`${API_BASE_URL}/api/admin/backup`, `backup-${dataHora}.sql`);
}

// ─── LOGS ──────────────────────────────────────────────────────────────────────

const logsState       = { offset: 0, limit: 50, total: 0 };
const atividadesState = { offset: 0, limit: 30, total: 0 };
let _logDebounceTimer = null;
function atualizarAbaLogs() { carregarAtividades(); }

async function carregarAuditoria() {
  const tbody = document.getElementById('auditoriaBody');
  if (!tbody) return;
  tbody.innerHTML = '<tr class="loading-row"><td colspan="7">Carregando...</td></tr>';
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/auditoria?limit=50`);
    if (!res.data.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty">Nenhuma alteração registrada ainda</td></tr>'; return; }
    tbody.innerHTML = res.data.map((a) => `
      <tr>
        <td style="white-space:nowrap;font-size:.8rem">${new Date(a.criado_em).toLocaleString('pt-BR')}</td>
        <td>${escapeHtml(a.entidade)}</td>
        <td>#${escapeHtml(String(a.id_registro))}</td>
        <td>${escapeHtml(a.campo)}</td>
        <td style="color:var(--danger)">${escapeHtml(a.valor_antigo ?? '—')}</td>
        <td style="color:var(--success)">${escapeHtml(a.valor_novo ?? '—')}</td>
        <td>${escapeHtml(a.usuario_login || '—')}</td>
      </tr>`).join('');
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="7" class="empty">${escapeHtml(e.message)}</td></tr>`;
  }
}

async function carregarRelatorioVendas() {
  const totalEl = document.getElementById('relVendasTotal');
  const fatEl   = document.getElementById('relVendasFaturamento');
  const ticketEl= document.getElementById('relVendasTicket');
  const prodBody = document.getElementById('relVendasTopProdutos');
  const cliBody  = document.getElementById('relVendasTopClientes');
  const vendBody = document.getElementById('relVendasPorVendedor');
  if (!totalEl || !prodBody || !cliBody || !vendBody) return;

  const inicioInput = document.getElementById('relVendasInicio');
  const fimInput    = document.getElementById('relVendasFim');
  const params = new URLSearchParams();
  if (inicioInput?.value) params.set('inicio', inicioInput.value);
  if (fimInput?.value)    params.set('fim', fimInput.value);

  [prodBody, cliBody, vendBody].forEach((el) => { el.innerHTML = '<tr class="loading-row"><td colspan="3">Carregando...</td></tr>'; });

  try {
    const res = await fetchJson(`${API_BASE_URL}/api/relatorios/vendas?${params}`);
    if (inicioInput && !inicioInput.value) inicioInput.value = res.periodo.inicio;
    if (fimInput && !fimInput.value)       fimInput.value    = res.periodo.fim;

    totalEl.textContent  = res.total_vendas;
    fatEl.textContent    = formatCurrency(res.faturamento_total);
    ticketEl.textContent = formatCurrency(res.ticket_medio);

    prodBody.innerHTML = res.top_produtos.length
      ? res.top_produtos.map((p) => `<tr><td>${escapeHtml(p.produto)}</td><td>${parseFloat(p.quantidade_total)}</td><td>${formatCurrency(p.valor_total)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty">Sem vendas no período</td></tr>';

    cliBody.innerHTML = res.top_clientes.length
      ? res.top_clientes.map((c) => `<tr><td>${escapeHtml(c.cliente)}</td><td>${c.qtd_vendas}</td><td>${formatCurrency(c.valor_total)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty">Sem vendas no período</td></tr>';

    vendBody.innerHTML = res.vendas_por_vendedor.length
      ? res.vendas_por_vendedor.map((v) => `<tr><td>${escapeHtml(v.funcionario)}</td><td>${v.qtd_vendas}</td><td>${formatCurrency(v.valor_total)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty">Sem vendas no período</td></tr>';
  } catch (e) {
    [prodBody, cliBody, vendBody].forEach((el) => { el.innerHTML = `<tr><td colspan="3" class="empty">${escapeHtml(e.message)}</td></tr>`; });
  }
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
  return _confirmarModal(mensagem, titulo, false).then((r) => r.ok);
}

// Mesmo modal de confirmação, mas exige a senha do usuário logado — usado em ações
// destrutivas mais sensíveis (excluir usuário, excluir produto). Resolve com a senha
// digitada se confirmado, ou null se cancelado.
function confirmarAcaoComSenha(mensagem, titulo = 'Confirmar') {
  return _confirmarModal(mensagem, titulo, true).then((r) => (r.ok ? r.senha : null));
}

// Pede uma justificativa obrigatória (estorno, cancelamento...) — o backend a grava na trilha
// de auditoria. Resolve com o texto digitado, ou null se o usuário voltar.
function pedirMotivo(mensagem, titulo = 'Informe o motivo') {
  return new Promise((resolve) => {
    const modal = document.getElementById('modalMotivo');
    const texto = document.getElementById('modalMotivoTexto');
    const sim = document.getElementById('modalMotivoSim');
    const nao = document.getElementById('modalMotivoNao');
    document.getElementById('modalMotivoTitulo').textContent = titulo;
    document.getElementById('modalMotivoMsg').textContent = mensagem;
    texto.value = '';
    modal.style.display = 'flex';
    setTimeout(() => texto.focus(), 50);
    const fechar = (valor) => { modal.style.display = 'none'; sim.onclick = null; nao.onclick = null; resolve(valor); };
    sim.onclick = () => {
      const v = texto.value.trim();
      if (v.length < 5) { showToast('Descreva o motivo (mínimo 5 caracteres)', 'warning'); return; }
      fechar(v);
    };
    nao.onclick = () => fechar(null);
  });
}

// Mesmos perfis com alçada de gestão do backend (config/governanca.js). Só esconde/mostra
// botões — quem decide de verdade é a API.
const ehGestor = () => ['ADMIN', 'SUPERVISOR'].includes(currentUser?.perfil);

function _confirmarModal(mensagem, titulo, pedirSenha) {
  return new Promise((resolve) => {
    const modal      = document.getElementById('modalConfirmar');
    const msgEl      = document.getElementById('modalConfirmarMsg');
    const titEl      = document.getElementById('modalConfirmarTitulo');
    const simBtn     = document.getElementById('modalConfirmarSim');
    const naoBtn     = document.getElementById('modalConfirmarNao');
    const senhaWrap  = document.getElementById('modalConfirmarSenhaWrap');
    const senhaInput = document.getElementById('modalConfirmarSenha');
    if (!modal) { resolve({ ok: window.confirm(mensagem), senha: null }); return; }
    titEl.textContent = titulo;
    msgEl.textContent = mensagem;
    if (senhaInput) senhaInput.value = '';
    if (senhaWrap) senhaWrap.style.display = pedirSenha ? '' : 'none';
    modal.style.display = 'flex';
    if (pedirSenha && senhaInput) setTimeout(() => senhaInput.focus(), 50);
    const fechar = (ok) => {
      const senha = senhaInput?.value || '';
      modal.style.display = 'none';
      simBtn.onclick = null;
      naoBtn.onclick = null;
      if (senhaInput) senhaInput.value = '';
      resolve({ ok, senha: ok ? senha : null });
    };
    simBtn.onclick = () => {
      if (pedirSenha && !senhaInput.value) { showToast('Digite sua senha para confirmar', 'error'); return; }
      fechar(true);
    };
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

async function toggleNotificacoes(e) {
  if (e?.stopPropagation) e.stopPropagation();

  const panel = document.getElementById('notifDropdown');
  if (panel) {
    panel.remove();
    document.removeEventListener('click', _fecharNotifFora);
    return;
  }

  const btn = document.querySelector('[onclick="toggleNotificacoes(event)"]');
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
  setTimeout(() => {
    document.addEventListener('click', _fecharNotifFora);
  }, 0);

  await _carregarListaNotificacoes();
}

function _fecharNotifFora(e) {
  const d = document.getElementById('notifDropdown');
  if (!d) {
    document.removeEventListener('click', _fecharNotifFora);
    return;
  }
  if (d.contains(e.target)) return;
  d.remove();
  document.removeEventListener('click', _fecharNotifFora);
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
      mensagem: `${p.produto}: ${formatQtd(p.saldo_atual)} unid. (mín: ${formatQtd(p.estoque_minimo)})`,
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
    appState.metas = metas;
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
    const inicio = formatDate(m.periodo_inicio);
    const fim    = formatDate(m.periodo_fim);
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
          ${podeEditar ? `<button class="btn btn-secondary" style="font-size:.76rem;padding:3px 10px" onclick="editarMetaPorId(${m.id_meta})">Editar</button>` : ''}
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
  marcarModalComoLimpo('modalMeta');
}

function editarMeta(meta) { abrirModalMeta(meta); }

function editarMetaPorId(id_meta) {
  const meta = (appState.metas || []).find((m) => m.id_meta === id_meta);
  if (meta) editarMeta(meta);
}

function fecharModalMeta(force = false) {
  return fecharModalFormulario('modalMeta', { reset: false, force });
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
    fecharModalMeta(true);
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
      const expira = formatDate(t.expira_em);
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

// Botão "Revogar" da lista chamava esta função, que não existia (ReferenceError no clique).
async function revogarToken(id, nome) {
  if (!(await confirmarAcao(`Revogar o token "${nome}"? Integrações que o usam deixarão de funcionar imediatamente.`, 'Revogar Token'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/tokens/${id}`, { method: 'DELETE' });
    showToast('Token revogado');
    carregarTokens();
  } catch (e) { showToast(e.message || 'Erro ao revogar token', 'error'); }
}

function abrirModalGerarToken() {
  document.getElementById('modalToken').style.display = 'flex';
  document.getElementById('formToken').style.display = 'grid';
  document.getElementById('tokenGeradoBox').style.display = 'none';
  document.getElementById('tokenNome').value   = '';
  document.getElementById('tokenExpira').value = '';
  document.getElementById('tokenEscopo').value = 'LEITURA';
  marcarModalComoLimpo('modalToken');
}

function fecharModalToken(force = false) {
  return fecharModalFormulario('modalToken', { reset: false, force });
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
    const val = formatDate(o.validade);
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
          data-id="${o.id_orcamento}" data-num="${o.numero}" data-cliente="${escapeHtml(o.cliente)}" data-vendedor="${o.id_funcionario || ''}"
          onclick="abrirConverterOrcamento(+this.dataset.id,+this.dataset.num,this.dataset.cliente,this.dataset.vendedor)">Converter</button>` : ''}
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
  marcarModalComoLimpo('modalNovoOrcamento');
}

function fecharModalNovoOrcamento(force = false) {
  return fecharModalFormulario('modalNovoOrcamento', { force });
}

let _orcItemIdx = 0;
function adicionarItemOrcamento() {
  const container = document.getElementById('itensOrcamento');
  const idx = _orcItemIdx++;
  const opts = appState.produtos.filter(p => p.status !== 'INATIVO').map(p => `<option value="${p.id_produto}" data-preco="${p.preco_venda || 0}">${escapeHtml(p.produto)}</option>`).join('');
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
    fecharModalNovoOrcamento(true);
    carregarOrcamentos(1);
  } catch (e) { showToast(e.message, 'error'); }
}

async function abrirConverterOrcamento(id, numero, cliente, idVendedor) {
  document.getElementById('orcIdConv').value = id;
  document.getElementById('orcNumConv').textContent = '#' + numero;
  document.getElementById('orcClienteConv').textContent = cliente;
  // Popula condições de pagamento
  const sel = document.getElementById('orcCondicaoPag');
  const conds = appState.condicoesPagamento || [];
  sel.innerHTML = '<option value="">À vista</option>' + conds.map(c => `<option value="${c.id_condicao_pagamento}">${escapeHtml(c.condicao_pagamento)}</option>`).join('');
  document.getElementById('orcFormaPagWrap').style.display = '';
  // À vista exige forma de pagamento — antes a conversão não registrava como a venda foi paga.
  if (!appState.formasPagamento?.length) { try { await carregarFormasPagamento(); } catch { /* lista fica vazia */ } }
  document.getElementById('orcFormaPag').innerHTML = '<option value="">Selecione...</option>' +
    (appState.formasPagamento || []).filter((f) => f.ativo !== false)
      .map((f) => `<option value="${f.id_forma_pagamento}">${escapeHtml(f.forma_pagamento)}</option>`).join('');
  // Orçamento sem vendedor: a venda precisa de um.
  const wrapV = document.getElementById('orcVendedorConvWrap');
  wrapV.style.display = idVendedor ? 'none' : '';
  document.getElementById('orcVendedorConv').innerHTML = '<option value="">Selecione...</option>' +
    (appState.funcionarios || []).map((f) => `<option value="${f.id_funcionario}">${escapeHtml(f.funcionario)}</option>`).join('');
  document.getElementById('modalConverterOrcamento').style.display = 'flex';
}

function fecharModalConverterOrcamento() {
  document.getElementById('modalConverterOrcamento').style.display = 'none';
}

async function confirmarConverterOrcamento() {
  const id = document.getElementById('orcIdConv').value;
  const id_condicao_pagamento = document.getElementById('orcCondicaoPag').value || null;
  const id_forma_pagamento = id_condicao_pagamento ? null : (document.getElementById('orcFormaPag').value || null);
  const precisaVendedor = document.getElementById('orcVendedorConvWrap').style.display !== 'none';
  const id_funcionario = precisaVendedor ? (document.getElementById('orcVendedorConv').value || null) : null;
  if (!id_condicao_pagamento && !id_forma_pagamento) { showToast('Venda à vista: selecione a forma de pagamento', 'warning'); return; }
  if (precisaVendedor && !id_funcionario) { showToast('Selecione o vendedor', 'warning'); return; }
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/orcamentos/${id}/converter`, {
      method: 'POST', body: JSON.stringify({ id_condicao_pagamento, id_forma_pagamento, id_funcionario }),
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
    const prev = formatDate(p.data_prevista); // API devolve "AAAA-MM-DD" (antes: ISO + 'T00:00:00' = Invalid Date)
    const cls = _STATUS_PC_CLS[p.status] || '';
    // RASCUNHO precisa de aprovação de um gestor (ENVIADO) antes de receber.
    const podeReceber = ['ENVIADO','PARCIAL'].includes(p.status);
    const podeAprovar = p.status === 'RASCUNHO' && ehGestor();
    const podeCancelar = ['RASCUNHO','ENVIADO'].includes(p.status);
    return `<tr>
      <td style="font-weight:700">#${p.numero}</td>
      <td>${escapeHtml(p.fornecedor)}</td>
      <td style="font-size:.8rem">${prev}</td>
      <td>${fmt(p.valor_total)}</td>
      <td><span class="status ${cls}" style="font-size:.72rem;padding:.15rem .5rem">${p.status}</span></td>
      <td style="white-space:nowrap;display:flex;gap:6px">
        ${podeAprovar ? `<button class="btn btn-secondary" style="font-size:.74rem;padding:3px 8px" onclick="aprovarPedidoCompra(${p.id_pedido},${p.numero})">Aprovar</button>` : ''}
        ${podeReceber ? `<button class="btn btn-secondary" style="font-size:.74rem;padding:3px 8px" onclick="abrirReceberPedido(${p.id_pedido})">Receber</button>` : ''}
        ${podeCancelar ? `<button class="btn btn-secondary" style="font-size:.74rem;padding:3px 8px" onclick="cancelarPedidoCompra(${p.id_pedido},${p.numero})">Cancelar</button>` : ''}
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
  _popularSelectCondicoesPagamento('pcCondicaoPagamento');
  adicionarItemPedidoCompra();
  marcarModalComoLimpo('modalNovoPedidoCompra');
}

function fecharModalNovoPedidoCompra(force = false) {
  return fecharModalFormulario('modalNovoPedidoCompra', { force });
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
    id_condicao_pagamento: parseInt(document.getElementById('pcCondicaoPagamento')?.value || '0') || null,
    observacoes:    document.getElementById('pcObservacoes').value.trim() || null,
    itens,
  };
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/pedidos-compra`, { method: 'POST', body: JSON.stringify(body) });
    showToast(`Pedido #${res.numero} criado!`);
    fecharModalNovoPedidoCompra(true);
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
          <span style="font-size:.73rem;color:var(--muted)">Pedido: <b>${formatQtd(pedido)}</b> &nbsp;|&nbsp; Rec: <b>${formatQtd(recebido)}</b> &nbsp;|&nbsp; Pendente: <b>${formatQtd(pendente)}</b></span>
          <input type="number" class="rec-qtd" data-item-id="${it.id}" placeholder="Qtd a receber"
                 min="0" max="${pendente}" step="0.001" value="${pendente > 0 ? pendente : 0}"
                 style="width:120px;padding:4px 8px;background:var(--surface-strong);border:1px solid var(--border);border-radius:6px;color:var(--text);font-size:.83rem;margin-left:auto"
                 ${pendente <= 0 ? 'disabled' : ''} />
        </div>
      </div>`;
    }).join('');
    document.getElementById('recNfeNumero').value = '';
    document.getElementById('recNfeSerie').value = '1';
    document.getElementById('recNfeModelo').value = '55';
    const emissao = document.getElementById('recNfeEmissao');
    emissao.value = _hojeLocalISO(); // AAAA-MM-DD local
    emissao.max = emissao.value;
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
  // Nota fiscal do fornecedor que acompanha a mercadoria — vira a NotasFiscalEletronica da compra.
  const valor = (id) => document.getElementById(id).value.trim();
  const nota = {
    numNfe:         parseInt(valor('recNfeNumero'), 10),
    serie:          parseInt(valor('recNfeSerie'), 10),
    modelo:         valor('recNfeModelo') || '55',
    dataEmissaoNfe: valor('recNfeEmissao'),
  };
  if (!nota.numNfe || Number.isNaN(nota.serie) || !nota.dataEmissaoNfe) {
    showToast('Informe número, série e data de emissão da nota fiscal do fornecedor', 'warning'); return;
  }
  if (nota.dataEmissaoNfe > _hojeLocalISO()) { showToast('A data de emissão não pode estar no futuro', 'warning'); return; }
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/pedidos-compra/${id}/receber`, {
      method: 'POST', body: JSON.stringify({ recebimentos, nota }),
    });
    showToast(res.id_compra
      ? `Recebimento registrado (compra #${res.id_compra}, NF ${res.nota.numNfe}) — estoque e Contas a Pagar atualizados`
      : `Recebimento registrado — Status: ${res.status}`);
    fecharModalReceberPedido();
    carregarPedidosCompra();
    if (res.id_compra) carregarContasPagar();
  } catch (e) { showToast(e.message, 'error'); }
}

// Aprovação = RASCUNHO → ENVIADO, só gestor (quem lança o pedido não aprova a própria compra).
async function aprovarPedidoCompra(id, numero) {
  if (!(await confirmarAcao(`Aprovar o pedido #${numero}? Ele fica liberado para envio ao fornecedor e recebimento.`, 'Aprovar Pedido'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/pedidos-compra/${id}/status`, { method: 'PUT', body: JSON.stringify({ status: 'ENVIADO' }) });
    showToast(`Pedido #${numero} aprovado`);
    carregarPedidosCompra();
  } catch (e) { showToast(e.message, 'error'); }
}

async function cancelarPedidoCompra(id, numero) {
  const motivo = await pedirMotivo(`O pedido #${numero} não poderá mais ser recebido.`, 'Cancelar Pedido');
  if (!motivo) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/pedidos-compra/${id}/status`, { method: 'PUT', body: JSON.stringify({ status: 'CANCELADO', motivo }) });
    showToast(`Pedido #${numero} cancelado`);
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
// COMPRAS (NOTAS FISCAIS DE ENTRADA)
// ═══════════════════════════════════════════════════════════════════════════════
// Cada compra é a nota fiscal que o fornecedor emitiu para os produtos comprados para o
// estoque (tabelas NotasFiscalEletronica, Compras e ItensCompra). Salva em RASCUNHO não mexe
// no estoque; ao confirmar, os itens dão entrada no estoque e geram as contas a pagar.

const _paginacaoCompras = { page: 1, limit: 20, total: 0 };
const _STATUS_COMPRA_CLS = { RASCUNHO: 'warning', CONFIRMADA: 'success', CANCELADA: 'danger' };
let _compraCfops = null;
let _compraProdutos = [];

const _notaCompraLabel = (c) => `Nº ${c.numNfe} · série ${c.serie} · mod. ${c.modelo}`;
const _num = (v) => parseFloat(v || 0) || 0;
const _round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// As listagens da API são paginadas (máx. 100 por página): junta todas as páginas.
async function _carregarTodasPaginas(path) {
  const todos = [];
  for (let page = 1; ; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const res = await fetchJson(`${API_BASE_URL}${path}${sep}page=${page}&limit=100`);
    todos.push(...res.data);
    if (todos.length >= res.total || !res.data.length) return todos;
  }
}

async function carregarCompras(page) {
  if (page) _paginacaoCompras.page = page;
  setTableLoading('comprasBody', 7, 4);
  const search = document.getElementById('buscaCompra')?.value.trim() || '';
  const params = new URLSearchParams({ page: _paginacaoCompras.page, limit: _paginacaoCompras.limit });
  if (search) params.set('search', search);
  try {
    const res = await fetchJson(`${API_BASE_URL}/api/compras?${params}`);
    _paginacaoCompras.total = res.total;
    const el = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    el('cpcTotalCount', res.total);
    el('cpcRascunhoCount', res.data.filter((c) => c.statusCompra === 'RASCUNHO').length);
    el('cpcConfirmadasCount', res.data.filter((c) => c.statusCompra === 'CONFIRMADA').length);
    renderizarCompras(res.data);
    _renderPagCompras();
  } catch (e) {
    const tb = document.getElementById('comprasBody');
    if (tb) tb.innerHTML = `<tr><td colspan="7" class="empty">${escapeHtml(e.message)}</td></tr>`;
  }
}

function renderizarCompras(data) {
  const tbody = document.getElementById('comprasBody');
  if (!tbody) return;
  if (!data.length) { tbody.innerHTML = '<tr><td colspan="7" class="empty">Nenhuma compra encontrada</td></tr>'; return; }
  const btn = (txt, acao, extra = '') =>
    `<button class="btn btn-secondary" style="font-size:.74rem;padding:3px 8px;${extra}" onclick="${acao}">${txt}</button>`;
  tbody.innerHTML = data.map((c) => {
    const rascunho = c.statusCompra === 'RASCUNHO';
    return `<tr>
      <td style="font-weight:700">#${c.idCompra}</td>
      <td style="font-size:.82rem">${escapeHtml(_notaCompraLabel(c))}</td>
      <td>${escapeHtml(c.fornecedor)}</td>
      <td style="font-size:.8rem">${formatDate(c.dataEmissaoNfe)}</td>
      <td>${formatCurrency(c.valorTotal)}</td>
      <td><span class="status ${_STATUS_COMPRA_CLS[c.statusCompra] || ''}" style="font-size:.72rem;padding:.15rem .5rem">${c.statusCompra}</span></td>
      <td style="white-space:nowrap;display:flex;gap:6px">
        ${btn('Ver', `verCompra(${c.idCompra})`)}
        ${rascunho ? btn('Dar entrada', `confirmarCompraNaLista(${c.idCompra})`) : ''}
        ${rascunho ? btn('Cancelar', `cancelarCompra(${c.idCompra})`) : ''}
        ${c.statusCompra === 'CONFIRMADA' && ehGestor() ? btn('Estornar', `estornarCompra(${c.idCompra})`, 'color:var(--danger)') : ''}
        ${c.statusCompra !== 'CONFIRMADA' ? btn('Excluir', `excluirCompra(${c.idCompra})`, 'color:var(--danger)') : ''}
      </td>
    </tr>`;
  }).join('');
}

function _renderPagCompras() {
  const el = document.getElementById('comprasPaginacao');
  if (!el) return;
  const { page, limit, total } = _paginacaoCompras;
  const totalPags = Math.ceil(total / limit) || 1;
  if (totalPags <= 1) { el.innerHTML = ''; return; }
  const start = Math.max(1, page - 2), end = Math.min(totalPags, page + 2);
  const nums = Array.from({ length: end - start + 1 }, (_, i) => {
    const pg = start + i;
    return `<button class="btn btn-secondary" style="min-width:36px;${pg === page ? 'background:var(--primary);color:#fff;' : ''}" onclick="carregarCompras(${pg})">${pg}</button>`;
  }).join('');
  el.innerHTML = `<button class="btn btn-secondary" onclick="carregarCompras(${page - 1})" ${page <= 1 ? 'disabled' : ''}>←</button>${nums}<button class="btn btn-secondary" onclick="carregarCompras(${page + 1})" ${page >= totalPags ? 'disabled' : ''}>→</button>`;
}

// ─── Nova compra ───────────────────────────────────────────────────────────────

const _floor2 = (n) => Math.floor((n + 1e-9) * 100) / 100;
let _compraFornecedores = [];
let _seqItemCompra = 0;

async function abrirModalNovaCompra() {
  const form = document.getElementById('formNovaCompra');
  form.reset();
  document.getElementById('itensCompra').innerHTML = '';
  const hoje = _hojeLocalISO();
  const emissao = document.getElementById('ncEmissao');
  emissao.value = hoje;
  emissao.max = hoje; // nota fiscal não é emitida no futuro
  document.getElementById('ncEntrada').value = hoje;
  _sincronizarDatasCompra();
  delete document.getElementById('ncCondicao').dataset.manual;
  document.getElementById('modalNovaCompra').style.display = 'flex';
  try {
    const [fornecedores, produtos] = await Promise.all([
      _carregarTodasPaginas('/api/fornecedores'),
      _carregarTodasPaginas('/api/produtos'),
    ]);
    if (!_compraCfops) _compraCfops = await fetchJson(`${API_BASE_URL}/api/cfop`);
    _compraProdutos = produtos.filter((p) => p.status !== 'INATIVO');
    _compraFornecedores = fornecedores.filter((f) => f.status !== 'INATIVO');
    document.getElementById('ncFornecedor').innerHTML = '<option value="">Selecione o fornecedor</option>' +
      _compraFornecedores.map((f) => `<option value="${f.id_fornecedor}">${escapeHtml(f.fornecedor)}</option>`).join('');
    await _popularSelectCondicoesPagamento('ncCondicao');
  } catch (e) { showToast(`Erro ao carregar dados da compra: ${e.message}`, 'error'); }
  adicionarItemCompra();
  _recalcCompra();
  marcarModalComoLimpo('modalNovaCompra');
}

function fecharModalNovaCompra(force = false) {
  return fecharModalFormulario('modalNovaCompra', {
    force, afterReset: () => { document.getElementById('itensCompra').innerHTML = ''; _recalcCompra(); },
  });
}

// Entrada nunca antes da emissão: o calendário da entrada começa na data de emissão.
function _sincronizarDatasCompra() {
  const emissao = document.getElementById('ncEmissao').value;
  const entrada = document.getElementById('ncEntrada');
  entrada.min = emissao || '';
  if (emissao && entrada.value && entrada.value < emissao) entrada.value = emissao;
}

// A condição de pagamento da compra vem do cadastro do fornecedor, até o usuário escolher outra.
function _aoTrocarFornecedorCompra() {
  const sel = document.getElementById('ncCondicao');
  if (sel.dataset.manual === '1') return;
  const f = _compraFornecedores.find((x) => String(x.id_fornecedor) === document.getElementById('ncFornecedor').value);
  const id = f?.id_condicao_pagamento ? String(f.id_condicao_pagamento) : '';
  sel.value = Array.from(sel.options).some((o) => o.value === id) ? id : '';
}

function _campoItemCompra(rotulo, html, flex = '0 1 96px') {
  return `<label class="nc-campo" style="flex:${flex}"><span>${rotulo}</span>${html}</label>`;
}

function adicionarItemCompra() {
  const cfops = (_compraCfops || []).filter((c) => c.tipo === 'ENTRADA')
    .map((c) => `<option value="${c.cfop}" title="${escapeHtml(c.descricao)}">${c.cfop} — ${escapeHtml(c.descricao.slice(0, 40))}</option>`).join('');
  // `name` único por linha: faz o aviso de "dados não salvos" ao fechar enxergar os itens.
  const seq = ++_seqItemCompra;
  const n = (cls, extra = '') => `<input type="number" class="${cls}" name="${cls}_${seq}" min="0" step="0.01" value="0" ${extra} />`;

  const item = document.createElement('div');
  item.className = 'compra-item';
  item.innerHTML = `
    <div class="item-venda-row" style="border:none;padding:0">
      ${_campoItemCompra('Produto *', `
        <div class="cf-lupa-group">
          <input type="text" class="ic-prod-nome" placeholder="Selecionar produto..." readonly onclick="abrirBuscaProduto(this)" />
          <input type="hidden" class="ic-prod" name="ic-prod_${seq}" />
          <button type="button" class="cf-lupa-btn" onclick="abrirBuscaProduto(this)" title="Buscar produto">🔍</button>
        </div>`, '3 1 240px')}
      ${_campoItemCompra('Quantidade *', `<input type="number" class="ic-qtd" name="ic-qtd_${seq}" min="0.001" step="0.001" value="1" required />`)}
      ${_campoItemCompra('Valor unit. *', `<input type="number" class="ic-unit" name="ic-unit_${seq}" min="0" step="0.0001" required />`, '0 1 110px')}
      ${_campoItemCompra('Desc. por unid. (R$)', `<input type="number" class="ic-desc-unit" name="ic-desc-unit_${seq}" min="0" step="0.0001" value="0" />`, '0 1 110px')}
      ${_campoItemCompra('Desc. total', '<strong class="ic-desc-total" style="padding:6px 0;display:block">R$ 0,00</strong>', '0 1 96px')}
      ${_campoItemCompra('Total do item', '<strong class="ic-total" style="padding:6px 0;display:block">R$ 0,00</strong>', '0 1 110px')}
      <button type="button" class="btn btn-secondary" style="padding:4px 10px;color:var(--danger);align-self:flex-end"
              onclick="this.closest('.compra-item').remove();_recalcCompra()" title="Remover item">✕</button>
    </div>
    <div class="item-venda-row" style="border:none;padding:0">
      ${_campoItemCompra('CFOP', `<select class="ic-cfop" name="ic-cfop_${seq}"><option value="">—</option>${cfops}</select>`, '2 1 200px')}
      ${_campoItemCompra('CSOSN', `<input type="text" class="ic-csosn" name="ic-csosn_${seq}" inputmode="numeric" pattern="[0-9]{3}" maxlength="3" placeholder="101" />`, '0 1 70px')}
      ${_campoItemCompra('Base ICMS', n('ic-base-icms', 'data-auto="1"'))}
      ${_campoItemCompra('Alíq. ICMS %', `<input type="number" class="ic-aliq-icms" name="ic-aliq-icms_${seq}" min="0" max="100" step="0.01" value="0" />`, '0 1 84px')}
      ${_campoItemCompra('Valor ICMS', n('ic-icms', 'data-auto="1"'))}
      ${_campoItemCompra('Alíq. IPI %', `<input type="number" class="ic-aliq-ipi" name="ic-aliq-ipi_${seq}" min="0" max="100" step="0.01" value="0" />`, '0 1 84px')}
      ${_campoItemCompra('Valor IPI', n('ic-ipi', 'data-auto="1"'))}
    </div>`;

  // Base e valores de ICMS/IPI são calculados enquanto o usuário não digitar neles à mão.
  item.querySelectorAll('[data-auto]').forEach((inp) => {
    inp.addEventListener('input', () => { inp.dataset.auto = '0'; _recalcCompra(); });
  });
  item.querySelectorAll('.ic-qtd, .ic-unit, .ic-desc-unit, .ic-aliq-icms, .ic-aliq-ipi')
    .forEach((inp) => inp.addEventListener('input', _recalcCompra));
  document.getElementById('itensCompra').appendChild(item);
  _recalcCompra();
}

// ─── POPUP: buscar produto para o item da compra ───────────────────────────────
let _produtoPickerItem = null;       // .compra-item que receberá o produto escolhido
let _aposCadastrarProduto = null;    // callback quando o produto é criado a partir do popup

function abrirBuscaProduto(origem) {
  _produtoPickerItem = origem.closest('.compra-item');
  const input = document.getElementById('buscaProdutoPickerInput');
  input.value = '';
  renderizarListaBuscaProduto('');
  document.getElementById('modalBuscaProduto').style.display = 'flex';
  input.focus();
}
function fecharModalBuscaProduto() {
  document.getElementById('modalBuscaProduto').style.display = 'none';
}
function _produtosJaNaNota() {
  return new Set(Array.from(document.querySelectorAll('#itensCompra .compra-item'))
    .filter((el) => el !== _produtoPickerItem)
    .map((el) => el.querySelector('.ic-prod').value).filter(Boolean));
}
function renderizarListaBuscaProduto(termo) {
  const el = document.getElementById('listaBuscaProdutoPicker');
  if (!el) return;
  const t = (termo || '').trim().toLowerCase();
  const usados = _produtosJaNaNota();
  const lista = _compraProdutos.filter((p) => !t
    || (p.produto || '').toLowerCase().includes(t)
    || String(p.id_produto) === t).slice(0, 100);
  el.innerHTML = lista.length ? lista.map((p) => {
    const usado = usados.has(String(p.id_produto));
    const custo = parseFloat(p.custo_medio || 0);
    return `<div class="lupa-picker-item" ${usado ? 'style="opacity:.5;cursor:not-allowed" title="Produto já está na nota"' : `onclick="selecionarProdutoPicker(${p.id_produto})"`}>
      <span class="lupa-picker-item-nome">#${p.id_produto} · ${escapeHtml(p.produto)}${p.unidade ? ` (${escapeHtml(p.unidade)})` : ''}</span>
      <span class="lupa-picker-item-sub">${usado ? 'já está na nota' : `custo médio ${formatCurrency(custo)}`}</span>
    </div>`;
  }).join('') : '<div class="lupa-picker-empty">Nenhum produto encontrado. Use "+ Novo Produto" para cadastrar.</div>';
}
function selecionarProdutoPicker(id) {
  const p = _compraProdutos.find((x) => String(x.id_produto) === String(id));
  const item = _produtoPickerItem;
  if (!p || !item) return;
  if (_produtosJaNaNota().has(String(p.id_produto))) { showToast('Este produto já está na nota — ajuste a quantidade na linha existente', 'warning'); return; }
  item.querySelector('.ic-prod').value = p.id_produto;
  item.querySelector('.ic-prod-nome').value = `#${p.id_produto} · ${p.produto}${p.unidade ? ` (${p.unidade})` : ''}`;
  // Sugere o custo médio atual como valor unitário (editável — o que vale é o da nota).
  const unit = item.querySelector('.ic-unit');
  if (!unit.value && parseFloat(p.custo_medio) > 0) unit.value = parseFloat(p.custo_medio);
  fecharModalBuscaProduto();
  _recalcCompra();
  item.querySelector('.ic-qtd').focus();
}
// Cadastra o produto sem sair da compra; ao salvar, ele já entra na linha que abriu o popup.
async function novoProdutoDoPicker() {
  fecharModalBuscaProduto();
  _aposCadastrarProduto = async (idNovo) => {
    try {
      const p = await fetchJson(`${API_BASE_URL}/api/produtos/${idNovo}`);
      _compraProdutos.push(p);
      selecionarProdutoPicker(p.id_produto);
    } catch (e) { showToast(`Produto cadastrado, mas não foi possível selecioná-lo: ${e.message}`, 'warning'); }
  };
  document.getElementById('modalCadastroProduto').style.zIndex = '10005'; // acima do modal da compra
  await abrirModalCadastroProduto();
}

function _lerItensCompra() {
  return Array.from(document.querySelectorAll('#itensCompra .compra-item')).map((el) => {
    const v = (cls) => el.querySelector(cls);
    const quantidade = _num(v('.ic-qtd').value), unit = _num(v('.ic-unit').value);
    const descUnit = _num(v('.ic-desc-unit').value);
    // Mesma regra do servidor (ItemCompra.descontoTotal): qtd x desconto unitário, sem passar do bruto.
    const bruto = quantidade * unit;
    const descTotal = Math.min(_round2(quantidade * descUnit), _floor2(bruto));
    const liquido = _round2(bruto - descTotal);
    const auto = (inp, calculado) => {
      if (inp.dataset.auto !== '0') inp.value = calculado.toFixed(2);
      return _num(inp.value);
    };
    const base = auto(v('.ic-base-icms'), Math.max(liquido, 0));
    const icms = auto(v('.ic-icms'), _round2(base * _num(v('.ic-aliq-icms').value) / 100));
    const ipi  = auto(v('.ic-ipi'),  _round2(Math.max(liquido, 0) * _num(v('.ic-aliq-ipi').value) / 100));
    const descInvalido = descUnit > unit;
    v('.ic-desc-unit').style.borderColor = descInvalido ? 'var(--danger)' : '';
    v('.ic-desc-total').textContent = formatCurrency(descTotal);
    v('.ic-total').textContent = formatCurrency(liquido);
    return {
      el, liquido, bruto, descTotal, descInvalido,
      payload: {
        codProd: parseInt(v('.ic-prod').value, 10) || null,
        quantidadeComprada: quantidade,
        valorUnitario: unit,
        vlrDescUnitProdNfe: descUnit,
        cfopprodNfe: v('.ic-cfop').value || null,
        csnsnProdNfe: v('.ic-csosn').value.trim() || null,
        baseCalcIcmsProd: base,
        AliqIcmsProdNfe: _num(v('.ic-aliq-icms').value),
        vlrIcmsProdNfe: icms,
        AliqIpiProdNfe: _num(v('.ic-aliq-ipi').value),
        vlrIpiProdNfe: ipi,
      },
    };
  });
}

// Mesma fórmula da coluna calculada vlrTotalNfe do banco.
function _recalcCompra() {
  const itens = _lerItensCompra();
  const soma = (f) => _round2(itens.reduce((s, it) => s + f(it), 0));
  const produtos = soma((it) => it.bruto);
  const desc     = soma((it) => it.descTotal);
  const icms     = soma((it) => it.payload.vlrIcmsProdNfe);
  const ipi      = soma((it) => it.payload.vlrIpiProdNfe);
  const despesas = _round2(_num(document.getElementById('ncFrete')?.value)
    + _num(document.getElementById('ncSeguro')?.value) + _num(document.getElementById('ncOutras')?.value));
  const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = formatCurrency(v); };
  set('ncTotProdutos', produtos); set('ncTotDesc', desc); set('ncTotIcms', icms); set('ncTotIpi', ipi);
  set('ncTotDespesas', despesas); set('ncTotNota', produtos - desc + despesas + ipi);
}

async function salvarCompra(event) {
  event.preventDefault();
  const darEntrada = event.submitter?.dataset.confirmar === '1';
  const valor = (id) => document.getElementById(id).value.trim();

  const emissao = valor('ncEmissao'), entrada = valor('ncEntrada');
  if (!emissao) { showToast('Informe a data de emissão da nota', 'warning'); return; }
  if (emissao > _hojeLocalISO()) { showToast('A data de emissão não pode estar no futuro', 'warning'); return; }
  if (entrada && entrada < emissao) { showToast('A data de entrada não pode ser anterior à data de emissão', 'warning'); return; }

  const itens = _lerItensCompra();
  if (!itens.length) { showToast('Adicione ao menos um produto à nota', 'warning'); return; }
  if (itens.some((it) => !it.payload.codProd)) { showToast('Selecione o produto de todos os itens', 'warning'); return; }
  const ids = itens.map((it) => it.payload.codProd);
  if (new Set(ids).size !== ids.length) { showToast('Cada produto pode aparecer uma única vez na nota — some as quantidades', 'warning'); return; }
  if (itens.some((it) => it.descInvalido)) { showToast('O desconto por unidade não pode ser maior que o valor unitário do item', 'warning'); return; }

  const body = {
    nota: {
      codForn:          parseInt(valor('ncFornecedor'), 10),
      numNfe:           parseInt(valor('ncNumNfe'), 10),
      serie:            parseInt(valor('ncSerie'), 10),
      modelo:           valor('ncModelo') || '55',
      dataEmissaoNfe:   emissao,
      dataEntradaNfe:   entrada || null,
      vlrFreteNfe:      _num(valor('ncFrete')),
      vlrSeguroNfe:     _num(valor('ncSeguro')),
      vlrOutrasDespNfe: _num(valor('ncOutras')),
    },
    idCondPagto: parseInt(valor('ncCondicao'), 10) || null,
    observacoes: valor('ncObservacoes') || null,
    itens: itens.map((it) => it.payload),
  };

  let compra;
  try {
    compra = await fetchJson(`${API_BASE_URL}/api/compras`, { method: 'POST', body: JSON.stringify(body) });
  } catch (e) { showToast(e.message, 'error'); return; }

  if (darEntrada) {
    try {
      await fetchJson(`${API_BASE_URL}/api/compras/${compra.idCompra}/confirmar`, { method: 'POST' });
      showToast(`Compra #${compra.idCompra} registrada — estoque e contas a pagar atualizados`);
    } catch (e) {
      showToast(`Compra #${compra.idCompra} salva como rascunho, mas não deu entrada: ${e.message}`, 'warning');
    }
  } else {
    showToast(`Compra #${compra.idCompra} salva como rascunho`);
  }
  fecharModalNovaCompra(true);
  carregarCompras(1);
}

// ─── Ações da lista ────────────────────────────────────────────────────────────

async function verCompra(id) {
  try {
    const c = await fetchJson(`${API_BASE_URL}/api/compras/${id}`);
    document.getElementById('dcTitulo').textContent = `Compra #${c.idCompra} — ${c.statusCompra}`;
    const info = (rotulo, valorHtml) =>
      `<div><span style="font-size:.75rem;color:var(--muted)">${rotulo}</span><br><strong>${valorHtml}</strong></div>`;
    const itens = c.itens.map((it) => `<tr>
        <td>${escapeHtml(it.descProd)}</td>
        <td>${_num(it.quantidadeComprada).toLocaleString('pt-BR')} ${escapeHtml(it.undProd || '')}</td>
        <td>${formatCurrency(it.valorUnitario)}</td>
        <td>${formatCurrency(it.vlrDescUnitProdNfe)}/un.<br><span style="color:var(--muted)">total ${formatCurrency(it.vlrDescProdNfe)}</span></td>
        <td>${escapeHtml(it.cfopprodNfe || '—')}</td>
        <td>${escapeHtml(it.csnsnProdNfe || '—')}</td>
        <td>${formatCurrency(it.baseCalcIcmsProd)}</td>
        <td>${_num(it.AliqIcmsProdNfe)}% · ${formatCurrency(it.vlrIcmsProdNfe)}</td>
        <td>${_num(it.AliqIpiProdNfe)}% · ${formatCurrency(it.vlrIpiProdNfe)}</td>
        <td>${formatCurrency(_num(it.quantidadeComprada) * _num(it.valorUnitario) - _num(it.vlrDescProdNfe))}</td>
      </tr>`).join('');
    document.getElementById('dcConteudo').innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:16px">
        ${info('Fornecedor (emitente)', escapeHtml(c.fornecedor))}
        ${info('Nota fiscal', escapeHtml(_notaCompraLabel(c)))}
        ${info('Emissão', formatDate(c.dataEmissaoNfe))}
        ${info('Entrada', formatDate(c.dataEntradaNfe))}
        ${info('Data da compra', formatDate(c.dataCompra))}
        ${c.chaveAcessoNfe ? info('Chave de acesso', escapeHtml(c.chaveAcessoNfe)) : ''}
      </div>
      <div style="overflow-x:auto">
        <table class="history-table" style="font-size:.8rem">
          <thead><tr><th>Produto</th><th>Qtd</th><th>Valor unit.</th><th>Desconto</th><th>CFOP</th><th>CSOSN</th>
            <th>Base ICMS</th><th>ICMS</th><th>IPI</th><th>Total</th></tr></thead>
          <tbody>${itens}</tbody>
        </table>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:14px;font-size:.84rem">
        ${info('Produtos', formatCurrency(c.vlrProdutosNfe))}
        ${info('Descontos', formatCurrency(c.vlrDescNfe))}
        ${info('ICMS', formatCurrency(c.vlrIcmsNfe))}
        ${info('IPI', formatCurrency(c.vlrIpiNfe))}
        ${info('Frete + seguro + outras', formatCurrency(_num(c.vlrFreteNfe) + _num(c.vlrSeguroNfe) + _num(c.vlrOutrasDespNfe)))}
        ${info('Total da nota', formatCurrency(c.vlrTotalNfe))}
      </div>
      ${c.observacoes ? `<p style="margin-top:12px;font-size:.84rem;color:var(--muted)">${escapeHtml(c.observacoes)}</p>` : ''}`;
    document.getElementById('modalDetalheCompra').style.display = 'flex';
  } catch (e) { showToast(e.message, 'error'); }
}

function fecharModalDetalheCompra() {
  document.getElementById('modalDetalheCompra').style.display = 'none';
}

async function confirmarCompraNaLista(id) {
  if (!(await confirmarAcao(`Dar entrada no estoque com os itens da compra #${id}? Isso também gera as contas a pagar e não pode ser desfeito.`, 'Confirmar Compra'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/compras/${id}/confirmar`, { method: 'POST' });
    showToast(`Compra #${id} confirmada — estoque atualizado`);
    carregarCompras();
  } catch (e) { showToast(e.message, 'error'); }
}

async function cancelarCompra(id) {
  const motivo = await pedirMotivo(`A compra #${id} não poderá mais dar entrada no estoque.`, 'Cancelar Compra');
  if (!motivo) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/compras/${id}/cancelar`, { method: 'PUT', body: JSON.stringify({ motivo }) });
    showToast(`Compra #${id} cancelada`);
    carregarCompras();
  } catch (e) { showToast(e.message, 'error'); }
}

// Estorno de compra confirmada (devolução ao fornecedor / nota lançada errada): tira os itens
// do estoque pelo custo de entrada e cancela as parcelas. Recusado se parte já saiu ou foi paga.
async function estornarCompra(id) {
  const motivo = await pedirMotivo(
    `Os itens da compra #${id} saem do estoque e as parcelas em aberto são canceladas. Se parte da mercadoria já saiu ou alguma parcela foi paga, o estorno é recusado.`,
    'Estornar Compra');
  if (!motivo) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/compras/${id}/estornar`, { method: 'POST', body: JSON.stringify({ motivo }) });
    showToast(`Compra #${id} estornada — estoque e contas a pagar desfeitos`);
    carregarCompras();
  } catch (e) { showToast(e.message, 'error'); }
}

async function excluirCompra(id) {
  if (!(await confirmarAcao(`Excluir a compra #${id} e a nota fiscal vinculada? Esta ação não pode ser desfeita.`, 'Excluir Compra'))) return;
  try {
    await fetchJson(`${API_BASE_URL}/api/compras/${id}`, { method: 'DELETE' });
    showToast(`Compra #${id} excluída`);
    carregarCompras();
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
    const pct = v => r ? ((v / d.receita_liquida) * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—';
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
          ${linha('(-) Despesas Operacionais', -d.despesas_operacionais, 'dre-neg', false, pct(d.despesas_operacionais))}
          ${linha('= Resultado Operacional', d.resultado_operacional, d.resultado_operacional >= 0 ? 'dre-pos dre-total' : 'dre-neg dre-total', true, pct(d.resultado_operacional))}
        </tbody>
      </table>
      <div style="display:flex;gap:20px;flex-wrap:wrap;padding:16px 0 4px;font-size:.83rem;color:var(--muted)">
        <span>Vendas no período: <strong style="color:var(--text)">${d.qtd_vendas}</strong></span>
        <span>Período: <strong style="color:var(--text)">${formatDate(d.periodo.inicio)} a ${formatDate(d.periodo.fim)}</strong></span>
        <span>Compras de mercadoria no período: <strong style="color:var(--text)">${formatCurrency(d.compras_mercadoria_periodo || 0)}</strong>
          <span title="Compra de mercadoria vira estoque; o custo entra no resultado pelo CMV quando a mercadoria é vendida.">(informativo — não entra no resultado)</span></span>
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
