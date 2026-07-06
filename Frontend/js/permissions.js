'use strict';
/*
 * permissions.js — Mapa central de acesso por perfil.
 * Carregue ANTES de auth.js, guard.js, sidebar.js e topbar.js.
 */

const KANEKO_PERMISSIONS = {
  ADMIN: {
    dashboards: ['geral', 'financeiro', 'estoque', 'atendimento'],
    topbar: {
      dashboard:  true,
      cadastros:  { clientes: true, fornecedores: true, produtos: true, localidades: true },
      operacoes:  { vendas: true, estoque: true, orcamentos: true, pedidosCompra: true, caixa: true },
      financeiro: { contasPagar: true, contasReceber: true, condicoesPagamento: true },
      sistema:    { colaboradores: true, relatorios: true, usuarios: true },
    },
    homeSlug: 'geral',
  },
  SUPERVISOR: {
    dashboards: ['geral', 'financeiro', 'estoque', 'atendimento'],
    topbar: {
      dashboard:  true,
      cadastros:  { clientes: true, fornecedores: true, produtos: true, localidades: true },
      operacoes:  { vendas: true, estoque: true, orcamentos: true, pedidosCompra: true, caixa: true },
      financeiro: { contasPagar: true, contasReceber: true, condicoesPagamento: true },
      sistema:    { colaboradores: true, relatorios: true, usuarios: false },
    },
    homeSlug: 'geral',
  },
  FINANCEIRO: {
    dashboards: ['financeiro'],
    topbar: {
      dashboard:  true,
      operacoes:  { caixa: true },
      financeiro: { contasPagar: true, contasReceber: true, condicoesPagamento: true },
    },
    homeSlug: 'financeiro',
  },
  ESTOQUE: {
    dashboards: ['estoque'],
    topbar: {
      dashboard:  true,
      cadastros:  { clientes: false, fornecedores: true, produtos: true },
      operacoes:  { estoque: true, vendas: false },
    },
    homeSlug: 'estoque',
  },
  ATENDENTE: {
    dashboards: ['atendimento'],
    topbar: {
      dashboard:  true,
      cadastros:  { clientes: true, fornecedores: false, produtos: false },
      operacoes:  { vendas: true, estoque: false, orcamentos: true, caixa: true },
    },
    homeSlug: 'atendimento',
  },
  COMPRAS: {
    dashboards: ['estoque'],
    topbar: {
      dashboard:  true,
      cadastros:  { clientes: false, fornecedores: true, produtos: true },
      operacoes:  { pedidosCompra: true, estoque: true, vendas: false, orcamentos: false },
    },
    homeSlug: 'estoque',
  },
  VENDAS: {
    dashboards: ['geral'],
    topbar: {
      dashboard:  true,
      cadastros:  { clientes: true, fornecedores: false, produtos: true },
      operacoes:  { orcamentos: true, vendas: true, pedidosCompra: false, estoque: false, caixa: true },
    },
    homeSlug: 'geral',
  },
};

/* URLs dos dashboards — relativas a Frontend/ */
const KANEKO_DASHBOARD_URLS = {
  geral:       'Sistema_RQShop.html',
  financeiro:  'pages/dashboard-financeiro.html',
  estoque:     'pages/dashboard-estoque.html',
  atendimento: 'pages/dashboard-atendimento.html',
};

/* Detecta se a página atual está dentro de /pages/ */
function _kInPages() {
  return window.location.pathname.replace(/\\/g, '/').includes('/pages/');
}

/* Slug da página atual */
function _getCurrentSlug() {
  const name = window.location.pathname.replace(/\\/g, '/').split('/').pop().replace('.html', '');
  const map = {
    'Sistema_RQShop':        'geral',
    'dashboard-financeiro':  'financeiro',
    'dashboard-estoque':     'estoque',
    'dashboard-atendimento': 'atendimento',
    'acesso-negado':         '_denied',
    'banco-dados':           '_admin',
    'logs-tecnico':          '_admin',
  };
  return map[name] ?? '_unknown';
}

/* Resolve URL de um slug respeitando a pasta atual */
function kanekoResolveUrl(slug) {
  const raw = KANEKO_DASHBOARD_URLS[slug] ?? '#';
  return _kInPages() ? '../' + raw : raw;
}

/* Resolve qualquer URL relativa à raiz do Frontend para o contexto atual */
function kanekoResolveRoot(relativeToFrontend) {
  return _kInPages() ? '../' + relativeToFrontend : relativeToFrontend;
}

/* Retorna as permissões de um perfil (ou null se desconhecido) */
function kanekoGetPermissoes(perfil) {
  return KANEKO_PERMISSIONS[(perfil || '').toUpperCase()] ?? null;
}

/* Verifica se perfil tem acesso a um slug de dashboard */
function kanekoTemDashboard(perfil, slug) {
  const p = kanekoGetPermissoes(perfil);
  return p ? p.dashboards.includes(slug) : false;
}

/*
 * Verifica acesso à topbar.
 * kanekoTemTopbar('ADMIN', 'financeiro')          → true (tem seção)
 * kanekoTemTopbar('SUPERVISOR', 'sistema', 'usuarios') → false
 */
function kanekoTemTopbar(perfil, secao, subitem) {
  // Módulo concedido individualmente ao usuário (além do que o perfil already libera)
  if (subitem !== undefined && typeof kanekoGetPermissoesExtra === 'function') {
    if (kanekoGetPermissoesExtra().includes(`${secao}:${subitem}`)) return true;
  }
  const p = kanekoGetPermissoes(perfil);
  if (!p || !p.topbar[secao]) return false;
  const sec = p.topbar[secao];
  if (typeof sec === 'boolean') return sec;
  if (subitem !== undefined) return sec[subitem] === true;
  return Object.values(sec).some(Boolean);
}

/* URL de home para um perfil */
function kanekoGetHomeUrl(perfil) {
  const p   = kanekoGetPermissoes(perfil);
  const slug = p ? p.homeSlug : 'geral';
  return kanekoResolveUrl(slug);
}
