'use strict';
/*
 * sidebar.js — Sidebar lateral com hover-expand, com o MENU DE AÇÕES do sistema
 * (Operações, Financeiro, Cadastros, Sistema). Os dashboards ficam no topbar.
 *
 * Fonte única do menu: _K_MENU (abaixo). No Sistema_RQShop.html o clique abre a seção
 * no painel (_navegarParaSecao); nas páginas de dashboard leva ao app principal já com
 * a seção aberta (Sistema_RQShop.html#secao=<id>). Itens sem permissão nem aparecem.
 *
 * QUANDO RENDERIZAR:
 *  • Páginas de área (financeiro, estoque, atendimento): auto-init (IIFE ao final).
 *  • Sistema_RQShop.html: NÃO auto-init. app.js chama kanekoMontarSidebar()
 *    dentro de showMainApp(), depois que a tela de login já foi ocultada.
 */

/* ── Largura da sidebar recolhida (usada em múltiplos lugares) ── */
const K_SW = 60; // px

/* ── Ícones SVG inline (sem CDN externo) ── */
function _kSvg(path, w = 20) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${w}" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
}

const _K_ICONS = {
  dashboard:   _kSvg('<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>'),
  financeiro:  _kSvg('<circle cx="12" cy="12" r="10"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 18V6"/>'),
  estoque:     _kSvg('<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>'),
  atendimento: _kSvg('<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>'),
  operacoes:   _kSvg('<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>'),
  cadastros:   _kSvg('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>'),
  sistema:     _kSvg('<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>'),
  chevron:     _kSvg('<polyline points="6 9 12 15 18 9"/>', 14),
  logout:      _kSvg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>', 18),
};

/* Menu de ações: grupo → itens (seção do app + permissão [grupo, subitem] de permissions.js).
   O id de cada item é "menu-link-<secao>" — o mesmo que app.js usa para marcar o ativo
   e aplicar o RBAC (aplicarRBAC / kanekoFiltrarTopnavPrincipal). */
const _K_MENU = [
  { id: 'operacoes', label: 'Operações', icon: _K_ICONS.operacoes, itens: [
    { secao: 'orcamentos',    label: 'Orçamentos',                 perm: ['operacoes', 'orcamentos'] },
    { secao: 'vendas',        label: 'Vendas / NF-e',              perm: ['operacoes', 'vendas'] },
    { secao: 'pedidosCompra', label: 'Pedidos de Compra',          perm: ['operacoes', 'pedidosCompra'] },
    { secao: 'compras',       label: 'Compras (Notas de Entrada)', perm: ['operacoes', 'compras'] },
    { secao: 'estoque',       label: 'Estoque',                    perm: ['operacoes', 'estoque'] },
  ] },
  { id: 'financeiro', label: 'Financeiro', icon: _K_ICONS.financeiro, itens: [
    { secao: 'contasPagar',        label: 'Contas a Pagar',         perm: ['financeiro', 'contasPagar'] },
    { secao: 'contasReceber',      label: 'Contas a Receber',       perm: ['financeiro', 'contasReceber'] },
    { secao: 'condicoesPagamento', label: 'Condições de Pagamento', perm: ['financeiro', 'condicoesPagamento'] },
  ] },
  { id: 'cadastros', label: 'Cadastros', icon: _K_ICONS.cadastros, itens: [
    { secao: 'clientes',     label: 'Clientes',            perm: ['cadastros', 'clientes'] },
    { secao: 'fornecedores', label: 'Fornecedores',        perm: ['cadastros', 'fornecedores'] },
    { secao: 'produtos',     label: 'Produtos',            perm: ['cadastros', 'produtos'] },
    { secao: 'marcas',       label: 'Marcas',              perm: ['cadastros', 'produtos'] },
    { secao: 'grupos',       label: 'Grupos / Categorias', perm: ['cadastros', 'produtos'] },
    { secao: 'paises',       label: 'Países',              perm: ['cadastros', 'localidades'] },
    { secao: 'estados',      label: 'Estados',             perm: ['cadastros', 'localidades'] },
    { secao: 'cidades',      label: 'Cidades',             perm: ['cadastros', 'localidades'] },
  ] },
  { id: 'sistema', label: 'Sistema', icon: _K_ICONS.sistema, itens: [
    { secao: 'colaboradores', label: 'Colaboradores', perm: ['sistema', 'colaboradores'] },
    { secao: 'relatorios',    label: 'Relatórios',    perm: ['sistema', 'relatorios'] },
    { secao: 'usuarios',      label: 'Usuários',      perm: ['sistema', 'usuarios'] },
  ] },
];

/* Abre uma seção: no app principal, direto no painel; nas páginas de dashboard, volta ao
   app principal com a seção na URL (o app a abre depois do login — ver app.js). */
function kanekoAbrirSecao(secao) {
  if (_getCurrentSlug() === 'geral' && typeof _navegarParaSecao === 'function') {
    _navegarParaSecao(secao);
    return;
  }
  window.location.href = `${kanekoResolveUrl('geral')}#secao=${encodeURIComponent(secao)}`;
}

/* Abre/fecha um grupo (sanfona) e lembra a escolha entre páginas. */
function kanekoToggleGrupoSidebar(id) {
  const g = document.getElementById(`k-grupo-${id}`);
  if (!g) return;
  const aberto = g.classList.toggle('k-open');
  g.querySelector('.k-group-btn')?.setAttribute('aria-expanded', String(aberto));
  const abertos = new Set(JSON.parse(localStorage.getItem('kSidebarGrupos') || '[]'));
  if (aberto) abertos.add(id); else abertos.delete(id);
  localStorage.setItem('kSidebarGrupos', JSON.stringify([...abertos]));
}

/* Marca o item ativo (chamado por app.js) e abre o grupo dele. */
function kanekoMarcarItemSidebar(secao) {
  document.querySelectorAll('.k-sub-item.k-active').forEach((el) => el.classList.remove('k-active'));
  document.querySelectorAll('.k-group.k-tem-ativo').forEach((el) => el.classList.remove('k-tem-ativo'));
  const item = document.getElementById(`menu-link-${secao}`);
  if (!item || !item.classList.contains('k-sub-item')) return;
  item.classList.add('k-active');
  const g = item.closest('.k-group');
  if (g) g.classList.add('k-tem-ativo'); // barra recolhida: o ícone do grupo fica marcado
  if (g && !g.classList.contains('k-open')) kanekoToggleGrupoSidebar(g.id.replace('k-grupo-', ''));
}

/* ── Injeta CSS uma única vez ── */
let _kCssInjected = false;
function _kInjectCss() {
  if (_kCssInjected) return;
  _kCssInjected = true;

  const el = document.createElement('style');
  el.id = 'k-sidebar-css';
  el.textContent = `
    /* ────────────────────── Sidebar ────────────────────── */
    .k-sidebar {
      position: fixed;
      left: 0; top: 0; bottom: 0;
      width: ${K_SW}px;
      overflow: hidden;
      transition: width 0.22s ease;
      background: var(--surface);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      z-index: 400;
      box-shadow: 2px 0 14px rgba(0,0,0,.3);
    }

    /* Hover: expande mostrando os labels */
    .k-sidebar:hover, .k-sidebar:focus-within { width: 252px; }

    /* ── Logo / brand ── */
    .k-sidebar-logo-wrap {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 13px 11px;
      flex-shrink: 0;
      cursor: pointer;
      border-bottom: 1px solid var(--border);
      min-height: 60px;
    }
    .k-sidebar-logo {
      width: 38px; height: 38px;
      border-radius: 10px;
      flex-shrink: 0;
      background: linear-gradient(135deg, #c41a1a, #8b0f0f);
      display: grid; place-items: center;
      color: #fff; font-weight: 800; font-size: .82rem;
      box-shadow: 0 3px 10px rgba(196,26,26,.4);
      transition: transform .15s, box-shadow .15s;
      user-select: none;
    }
    .k-sidebar-logo-wrap:hover .k-sidebar-logo {
      transform: scale(1.07);
      box-shadow: 0 5px 16px rgba(196,26,26,.55);
    }
    .k-sidebar-brand {
      font-size: .83rem; font-weight: 700;
      color: var(--text); white-space: nowrap;
      opacity: 0;
      transition: opacity 0.18s ease 0.06s;
    }
    .k-sidebar:hover .k-sidebar-brand, .k-sidebar:focus-within .k-sidebar-brand { opacity: 1; }

    /* ── Nav ── */
    .k-sidebar-nav {
      flex: 1;
      padding: 8px 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
      overflow-y: auto;
      overflow-x: hidden;
    }

    /* Hide scrollbar but keep scrolling */
    .k-sidebar-nav::-webkit-scrollbar { width: 0; }

    .k-sidebar-btn {
      display: flex;
      align-items: center;
      width: 100%;
      height: 46px;
      border: none;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      transition: background 0.15s, color 0.15s;
      outline: none;
      position: relative;
      padding: 0;
    }
    .k-sidebar-btn:hover  { background: rgba(255,255,255,.06); color: var(--text); }
    .k-sidebar-btn.k-active { background: rgba(196,26,26,.15); color: #e32b2b; }
    .k-sidebar-btn.k-active::before {
      content: '';
      position: absolute; left: 0; top: 50%;
      transform: translateY(-50%);
      width: 3px; height: 26px;
      border-radius: 0 2px 2px 0;
      background: #c41a1a;
    }

    /* Icon column — always 60px wide */
    .k-sidebar-icon {
      width: ${K_SW}px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    /* Label — hidden when collapsed, fades in on hover */
    .k-sidebar-label {
      font-size: .83rem;
      font-weight: 500;
      white-space: nowrap;
      opacity: 0;
      transition: opacity 0.18s ease 0.06s;
    }
    .k-sidebar:hover .k-sidebar-label, .k-sidebar:focus-within .k-sidebar-label { opacity: 1; }

    /* ── Grupos (sanfona) do menu de ações ── */
    .k-group-btn .k-group-chevron {
      margin-left: auto; margin-right: 14px; display: flex;
      opacity: 0; transition: opacity 0.18s ease 0.06s, transform .18s;
    }
    .k-sidebar:hover .k-group-btn .k-group-chevron, .k-sidebar:focus-within .k-group-btn .k-group-chevron { opacity: .7; }
    .k-group.k-open .k-group-chevron { transform: rotate(180deg); }
    .k-group.k-tem-ativo > .k-group-btn { color: var(--text); }
    .k-group.k-tem-ativo > .k-group-btn::before {
      content: ''; position: absolute; left: 0; top: 50%; transform: translateY(-50%);
      width: 3px; height: 26px; border-radius: 0 2px 2px 0; background: #c41a1a;
    }
    .k-sub { display: none; flex-direction: column; padding: 2px 0 6px; }
    /* Subitens só aparecem com a barra expandida (no modo recolhido não cabem). */
    .k-sidebar:hover .k-group.k-open .k-sub, .k-sidebar:focus-within .k-group.k-open .k-sub { display: flex; }
    .k-sub-item {
      display: block; width: 100%; text-align: left; border: none; background: transparent;
      color: var(--muted); cursor: pointer; font: inherit; font-size: .8rem; font-weight: 500;
      padding: 8px 14px 8px ${K_SW}px; white-space: nowrap; border-radius: 0;
      transition: background .15s, color .15s;
    }
    .k-sub-item:hover { background: rgba(255,255,255,.06); color: var(--text); }
    .k-sub-item.k-active { color: #e32b2b; background: rgba(196,26,26,.12); font-weight: 600; }

    /* ── Separator ── */
    .k-sidebar-sep {
      height: 1px;
      background: var(--border);
      margin: 4px 12px;
      flex-shrink: 0;
    }

    /* ── Footer ── */
    .k-sidebar-foot { padding: 6px 0 8px; flex-shrink: 0; }

    /* ──────────────── Layout adjustments ──────────────── */

    /*
     * Reserva 60px à esquerda para o conteúdo principal.
     * Usamos padding-left no body — afeta somente elementos de fluxo normal.
     * Elementos com position:fixed precisam de tratamento individual.
     */
    body.k-has-sidebar {
      padding-left: ${K_SW}px;
    }

    /*
     * #painelSecao é position:fixed com left:0, z-index:200.
     * Sem esta regra ele fica ATRÁS da sidebar (z-index:400),
     * fazendo a sidebar aparecer sobre o conteúdo das seções.
     */
    body.k-has-sidebar #painelSecao {
      left: ${K_SW}px !important;
    }

    /* Mobile: a barra continua (é o único acesso às telas) e abre ao tocar (focus-within). */
    @media (max-width: 640px) {
      .k-sidebar:hover, .k-sidebar:focus-within { width: min(252px, 86vw); }
    }
  `;
  document.head.appendChild(el);
}

/* ── Constrói e retorna o elemento <aside> ── */
function _kBuildSidebar(perfil, slug) {
  const aside = document.createElement('aside');
  aside.className = 'k-sidebar';
  aside.id = 'kSidebarEl';
  aside.setAttribute('aria-label', 'Menu do sistema');

  /* Logo */
  const logoWrap = document.createElement('div');
  logoWrap.className = 'k-sidebar-logo-wrap';
  logoWrap.setAttribute('role', 'button');
  logoWrap.tabIndex = 0;
  logoWrap.title = 'RQShop — Início';
  logoWrap.onclick = () => { window.location.href = kanekoGetHomeUrl(perfil); };
  logoWrap.onkeydown = e => { if (e.key === 'Enter') logoWrap.click(); };
  logoWrap.innerHTML = `
    <div class="k-sidebar-logo">RQ</div>
    <span class="k-sidebar-brand">RQShop</span>
  `;
  aside.appendChild(logoWrap);

  /* Nav: grupos de ações (Operações, Financeiro, Cadastros, Sistema) */
  const nav = document.createElement('nav');
  nav.className = 'k-sidebar-nav';
  nav.setAttribute('aria-label', 'Ações do sistema');
  const abertos = new Set(JSON.parse(localStorage.getItem('kSidebarGrupos') || '[]'));

  _K_MENU.forEach((grupo) => {
    // Só os itens que o perfil (ou as permissões extras do usuário) libera.
    const itens = grupo.itens.filter((it) => kanekoTemTopbar(perfil, it.perm[0], it.perm[1]));
    if (!itens.length) return;

    const g = document.createElement('div');
    g.className = 'k-group' + (abertos.has(grupo.id) ? ' k-open' : '');
    g.id = `k-grupo-${grupo.id}`;
    g.innerHTML = `
      <button type="button" class="k-sidebar-btn k-group-btn" aria-expanded="${abertos.has(grupo.id)}"
              aria-label="${grupo.label}" onclick="kanekoToggleGrupoSidebar('${grupo.id}')">
        <span class="k-sidebar-icon" aria-hidden="true">${grupo.icon}</span>
        <span class="k-sidebar-label">${grupo.label}</span>
        <span class="k-group-chevron" aria-hidden="true">${_K_ICONS.chevron}</span>
      </button>
      <div class="k-sub" role="group" aria-label="${grupo.label}">
        ${itens.map((it) => `<button type="button" class="k-sub-item" id="menu-link-${it.secao}"
            onclick="kanekoAbrirSecao('${it.secao}')">${it.label}</button>`).join('')}
      </div>`;
    nav.appendChild(g);
  });
  aside.appendChild(nav);

  /* Separador */
  const sep = document.createElement('div');
  sep.className = 'k-sidebar-sep';
  aside.appendChild(sep);

  /* Rodapé: logout */
  const foot = document.createElement('div');
  foot.className = 'k-sidebar-foot';
  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'k-sidebar-btn';
  logoutBtn.setAttribute('aria-label', `Sair — ${kanekoGetNome()}`);
  logoutBtn.onclick = kanekoLogout;
  logoutBtn.innerHTML = `
    <span class="k-sidebar-icon" aria-hidden="true">${_K_ICONS.logout}</span>
    <span class="k-sidebar-label">Sair (${kanekoGetNome()})</span>
  `;
  foot.appendChild(logoutBtn);
  aside.appendChild(foot);

  return aside;
}

/* ── API pública ── */

/**
 * Monta e insere a sidebar na página.
 *
 * Chamada automática em páginas de área (financeiro, estoque, atendimento).
 * Em Sistema_RQShop.html, é chamada manualmente por app.js dentro de
 * showMainApp(), garantindo que a sidebar só apareça APÓS o login.
 */
function kanekoMontarSidebar() {
  if (!kanekoIsLogado()) return;
  if (document.getElementById('kSidebarEl')) return; /* evita duplicação */

  _kInjectCss();

  const perfil = kanekoGetPerfil();
  const slug   = _getCurrentSlug();
  const aside  = _kBuildSidebar(perfil, slug);

  document.body.insertBefore(aside, document.body.firstChild);
  document.body.classList.add('k-has-sidebar');
}

/* ── Auto-init apenas em páginas de ÁREA ── */
(function _kAutoInit() {
  /*
   * Em Sistema_RQShop.html (slug === 'geral') NÃO inicializamos aqui.
   * A sidebar só deve aparecer DEPOIS que app.js confirmar o login
   * e ocultar a tela de login. app.js chama kanekoMontarSidebar()
   * dentro de showMainApp().
   */
  if (_getCurrentSlug() === 'geral') return;
  if (!kanekoIsLogado()) return; /* guard.js já redireciona, mas por segurança */
  kanekoMontarSidebar();
}());
