'use strict';
/*
 * topbar.js
 *
 * Em páginas de ÁREA (financeiro, estoque, atendimento):
 *   → Injeta um <div class="topbar"> idêntico ao do Sistema_RQShop.html
 *     (mesmas classes CSS do style.css), com relógio, toggle de tema e logout.
 *   → Insere-o como primeiro filho do <main class="main"> dentro de .app.
 *
 * Em Sistema_RQShop.html (slug === 'geral'):
 *   → Não injeta nada (topbar já está no HTML).
 *   → Expõe kanekoFiltrarTopnavPrincipal() para ser chamado em aplicarRBAC().
 */

/* ─── SVGs inline ─────────────────────────────────────────────────────────── */
function _kTbSvg(path, w = 18) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${w}"
    viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true">${path}</svg>`;
}

const _KTBSVG = {
  sun:  _kTbSvg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'),
  moon: _kTbSvg('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>'),
  out:  _kTbSvg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>'),
};

const _PAGE_TITLES = {
  financeiro:  'Dashboard Financeiro',
  estoque:     'Dashboard de Estoque',
  atendimento: 'Dashboard de Atendimento',
};

/* ─── 1. Topbar para páginas de ÁREA ──────────────────────────────────────── */
(function _kanekoTopbarArea() {
  const slug = _getCurrentSlug();
  if (slug === 'geral' || slug === '_denied' || slug === '_unknown') return;
  if (!kanekoIsLogado()) return;

  const _themeKey = 'ronanshopTheme';

  function _isLight() { return document.body.classList.contains('light'); }

  function _loadTheme() {
    document.body.classList.remove('dark');
    document.body.classList.toggle('light', localStorage.getItem(_themeKey) === 'light');
  }

  function _toggleTheme() {
    document.body.classList.toggle('light');
    document.body.classList.remove('dark');
    localStorage.setItem(_themeKey, _isLight() ? 'light' : 'dark');
    const btn = document.getElementById('kTbThemeBtn');
    if (btn) btn.innerHTML = _isLight() ? _KTBSVG.moon : _KTBSVG.sun;
  }

  _loadTheme();
  window._kTbToggleTheme = _toggleTheme;

  /* ── Monta o elemento topbar ── */
  const perfil   = kanekoGetPerfil() ?? '';
  const iniciais = kanekoGetIniciais();
  const nome     = kanekoGetNome();
  const titulo   = _PAGE_TITLES[slug] ?? '';

  const topbar = document.createElement('div');
  topbar.className = 'topbar';

  const _homeUrl = kanekoResolveRoot('Sistema_RQShop.html');
  topbar.innerHTML = `
    <!-- Esquerda: brand + nome da seção -->
    <div class="topbar-left">
      <a href="${_homeUrl}" style="text-decoration:none;color:inherit">
        <span class="topbar-brand-name">RQShop</span>
      </a>
      <span class="topbar-sep" aria-hidden="true">›</span>
      <span class="topbar-secao">${titulo}</span>
    </div>

    <!-- Centro: badge de perfil (ocupa o flex do centro) -->
    <div class="topbar-search" style="justify-content:flex-start;padding-left:4px">
      <span style="
        font-size:.7rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;
        padding:3px 9px;border-radius:5px;
        background:rgba(196,26,26,.14);color:var(--primary-light);
        white-space:nowrap;
      ">${perfil}</span>
    </div>

    <!-- Direita: relógio, tema, logout, avatar -->
    <div class="topbar-right">
      <div class="topbar-clock" id="kTbClock" aria-label="Data e hora">
        <span id="kTbClockDate" style="font-size:.72rem;color:var(--dim);letter-spacing:.01em"></span>
        <span class="topbar-clock-sep" aria-hidden="true">·</span>
        <span id="kTbClockTime" style="font-size:.72rem;color:var(--muted)"></span>
      </div>

      <button class="topbar-icon-btn" id="kTbThemeBtn"
              type="button" title="Alternar tema"
              onclick="window._kTbToggleTheme()">
        ${_isLight() ? _KTBSVG.moon : _KTBSVG.sun}
      </button>

      <button class="topbar-icon-btn" type="button"
              title="Sair (${nome})" onclick="kanekoLogout()">
        ${_KTBSVG.out}
      </button>

      <div class="user-avatar" title="${nome}" style="cursor:default">${iniciais}</div>
    </div>
  `;

  /* ── Barra de navegação entre dashboards ── */
  const _DASH_LABELS = {
    geral:       '📊 Dashboard Geral',
    financeiro:  '💰 Financeiro',
    estoque:     '📦 Estoque',
    atendimento: '🎧 Atendimento',
  };

  const _homeLink = `<a href="${_homeUrl}" style="
    display:inline-flex;align-items:center;gap:5px;
    padding:5px 14px;border-radius:6px;font-size:.78rem;font-weight:600;
    text-decoration:none;transition:background .15s,color .15s;color:var(--muted);
  " onmouseover="this.style.background='rgba(255,255,255,.07)';this.style.color='var(--text)'"
     onmouseout="this.style.background='';this.style.color='var(--muted)'"
  >← Painel Principal</a>`;

  const dashLinks = _homeLink + Object.entries(KANEKO_DASHBOARD_URLS)
    .filter(([s]) => kanekoTemDashboard(perfil, s))
    .map(([s, url]) => {
      const href    = _kInPages() ? '../' + url : url;
      const isAtivo = s === slug;
      return `<a href="${href}" style="
        display:inline-flex;align-items:center;gap:5px;
        padding:5px 14px;border-radius:6px;font-size:.78rem;font-weight:600;
        text-decoration:none;transition:background .15s,color .15s;
        ${isAtivo
          ? 'background:rgba(196,26,26,.18);color:#e32b2b;pointer-events:none;'
          : 'color:var(--muted);'}
      " ${isAtivo ? 'aria-current="page"' : ''}
         onmouseover="if(!this.getAttribute('aria-current'))this.style.background='rgba(255,255,255,.07)';this.style.color='var(--text)'"
         onmouseout="if(!this.getAttribute('aria-current')){this.style.background='';this.style.color='var(--muted)'}"
      >${_DASH_LABELS[s] ?? s}</a>`;
    }).join('');

  const dashNav = document.createElement('nav');
  dashNav.id = 'kDashNav';
  dashNav.setAttribute('aria-label', 'Navegar entre dashboards');
  dashNav.style.cssText = `
    display:flex;align-items:center;gap:4px;flex-wrap:wrap;
    padding:6px 16px;
    background:var(--surface);
    border-bottom:1px solid var(--border);
    font-size:.78rem;
  `;
  dashNav.innerHTML = dashLinks;

  /* Injeta como primeiro filho de main.main dentro de .app */
  const mainEl = document.querySelector('.app > main.main, main.main');
  if (mainEl) {
    mainEl.insertBefore(topbar, mainEl.firstChild);
    mainEl.insertBefore(dashNav, topbar.nextSibling);
  } else {
    const firstNonSidebar = Array.from(document.body.children)
      .find(el => !el.classList.contains('k-sidebar'));
    document.body.insertBefore(topbar, firstNonSidebar ?? null);
    document.body.insertBefore(dashNav, topbar.nextSibling);
  }

  /* ── Relógio ── */
  function _tick() {
    const now  = new Date();
    const date = now.toLocaleDateString('pt-BR', { weekday:'short', day:'2-digit', month:'2-digit' });
    const time = now.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' });
    const de   = document.getElementById('kTbClockDate');
    const te   = document.getElementById('kTbClockTime');
    if (de) de.textContent = date;
    if (te) te.textContent = time;
  }
  _tick();
  setInterval(_tick, 30_000);
}());


/* ─── 2. Filtro da topnav de Sistema_RQShop.html ──────────────────────────── */
/*
 * Chame kanekoFiltrarTopnavPrincipal() de dentro de aplicarRBAC() em app.js.
 * Já foi adicionado automaticamente durante a sessão anterior.
 *
 * Mapeia IDs do topnav existente → permissão do perfil atual (via permissions.js).
 */
function kanekoFiltrarTopnavPrincipal() {
  const perfil = kanekoGetPerfil();

  /* Injeta CSS de item restrito uma única vez */
  if (!document.getElementById('k-restrito-css')) {
    const s = document.createElement('style');
    s.id = 'k-restrito-css';
    s.textContent = `
      .k-item-restrito { opacity:.42; cursor:not-allowed !important; }
      .k-item-restrito::after { content:' 🔒'; font-size:.65em; vertical-align:middle; }
      .k-item-restrito * { pointer-events:none; }
    `;
    document.head.appendChild(s);
  }

  const mapa = {
    'menu-colaboradores':        kanekoTemTopbar(perfil, 'sistema',    'colaboradores'),
    'menu-item-usuarios':        kanekoTemTopbar(perfil, 'sistema',    'usuarios'),
    'menu-link-paises':          kanekoTemTopbar(perfil, 'cadastros',  'localidades'),
    'menu-link-estados':         kanekoTemTopbar(perfil, 'cadastros',  'localidades'),
    'menu-link-cidades':         kanekoTemTopbar(perfil, 'cadastros',  'localidades'),
    'menu-contas-pagar':         kanekoTemTopbar(perfil, 'financeiro', 'contasPagar'),
    'menu-contas-receber':       kanekoTemTopbar(perfil, 'financeiro', 'contasReceber'),
    'menu-link-condicoesPagamento': kanekoTemTopbar(perfil, 'financeiro', 'condicoesPagamento'),
    'menu-link-fornecedores':    kanekoTemTopbar(perfil, 'cadastros',  'fornecedores'),
    'menu-link-produtos':        kanekoTemTopbar(perfil, 'cadastros',  'produtos'),
    'menu-link-estoque':         kanekoTemTopbar(perfil, 'operacoes',  'estoque'),
    'menu-link-vendas':          kanekoTemTopbar(perfil, 'operacoes',  'vendas'),
    'menu-link-clientes':        kanekoTemTopbar(perfil, 'cadastros',  'clientes'),
    'menu-link-orcamentos':      kanekoTemTopbar(perfil, 'operacoes',  'orcamentos'),
    'menu-link-pedidosCompra':   kanekoTemTopbar(perfil, 'operacoes',  'pedidosCompra'),
    'menu-link-pedidos':         kanekoTemTopbar(perfil, 'operacoes',  'vendas'),
    'menu-link-dre':             kanekoTemTopbar(perfil, 'financeiro', 'contasPagar'),
    'menu-link-metas':           kanekoTemTopbar(perfil, 'sistema',    'relatorios'),
    'menu-link-tokens':          kanekoTemTopbar(perfil, 'sistema',    'usuarios'),
  };

  Object.entries(mapa).forEach(([id, visivel]) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.display = '';
    if (visivel) {
      el.classList.remove('k-item-restrito');
    } else {
      el.classList.add('k-item-restrito');
    }
  });
}
