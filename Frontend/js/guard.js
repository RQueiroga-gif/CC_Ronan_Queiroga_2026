'use strict';
/*
 * guard.js — Proteção de rota por perfil.
 * Execute APÓS permissions.js e auth.js.
 * Redireciona imediatamente (antes de renderizar o conteúdo visível).
 */

(function _kanekoGuard() {
  const slug = _getCurrentSlug();

  /* ── Página de acesso negado: nunca bloquear ── */
  if (slug === '_denied') return;

  /* ── Sistema_RQShop.html: login e RBAC gerenciados por app.js ── */
  if (slug === 'geral') return;

  /* ── Páginas exclusivas de ADMIN (banco-dados, logs-tecnico) ── */
  if (slug === '_admin') {
    if (!kanekoIsLogado()) { window.location.replace(kanekoResolveRoot('Sistema_RQShop.html')); return; }
    if (kanekoGetPerfil() !== 'ADMIN') { window.location.replace(kanekoResolveRoot('pages/acesso-negado.html')); }
    return;
  }

  /* ── Páginas de área: exige autenticação ── */
  if (!kanekoIsLogado()) {
    window.location.replace(kanekoResolveRoot('Sistema_RQShop.html'));
    return;
  }

  /* ── Perfil sem permissão para esta página ── */
  const perfil = kanekoGetPerfil();
  if (!kanekoTemDashboard(perfil, slug)) {
    window.location.replace(kanekoResolveRoot('pages/acesso-negado.html'));
  }
})();
