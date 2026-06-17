'use strict';
/*
 * sidebar.js — Sidebar lateral com hover-expand (Option A).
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
  logout:      _kSvg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>', 18),
};

const _K_NAV_ITEMS = [
  { slug: 'geral',       label: 'Dashboard Geral',       icon: _K_ICONS.dashboard   },
  { slug: 'financeiro',  label: 'Dashboard Financeiro',  icon: _K_ICONS.financeiro  },
  { slug: 'estoque',     label: 'Dashboard de Estoque',  icon: _K_ICONS.estoque     },
  { slug: 'atendimento', label: 'Dashboard Atendimento', icon: _K_ICONS.atendimento },
];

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
    .k-sidebar:hover { width: 224px; }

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
    .k-sidebar:hover .k-sidebar-brand { opacity: 1; }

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
    .k-sidebar:hover .k-sidebar-label { opacity: 1; }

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

    /* Dropdowns do topnav (position:fixed via JS) ficam atrás da sidebar
       apenas se estiverem na extremidade esquerda — improvável na prática.
       A linha abaixo garante que não fiquem sob a sidebar: */
    body.k-has-sidebar .topnav-drop {
      min-left: ${K_SW}px;
    }

    /* Mobile: esconde a sidebar */
    @media (max-width: 640px) {
      .k-sidebar { display: none; }
      body.k-has-sidebar { padding-left: 0; }
      body.k-has-sidebar #painelSecao { left: 0 !important; }
    }
  `;
  document.head.appendChild(el);
}

/* ── Constrói e retorna o elemento <aside> ── */
function _kBuildSidebar(perfil, slug) {
  const aside = document.createElement('aside');
  aside.className = 'k-sidebar';
  aside.id = 'kSidebarEl';
  aside.setAttribute('aria-label', 'Navegação de dashboards');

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

  /* Nav */
  const nav = document.createElement('nav');
  nav.className = 'k-sidebar-nav';
  nav.setAttribute('aria-label', 'Dashboards');

  _K_NAV_ITEMS.forEach(item => {
    if (!kanekoTemDashboard(perfil, item.slug)) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'k-sidebar-btn' + (slug === item.slug ? ' k-active' : '');
    btn.setAttribute('aria-label', item.label);
    btn.onclick = () => { window.location.href = kanekoResolveUrl(item.slug); };
    btn.innerHTML = `
      <span class="k-sidebar-icon" aria-hidden="true">${item.icon}</span>
      <span class="k-sidebar-label">${item.label}</span>
    `;
    nav.appendChild(btn);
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
