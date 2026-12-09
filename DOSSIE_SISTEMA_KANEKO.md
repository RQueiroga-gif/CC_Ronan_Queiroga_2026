# 🍥 Dossiê Técnico — Sistema Kaneko / RQShop (ERP de Vendas)

> Varredura feita em 09/12/2026 lendo o código real do repositório (working tree atual, incluindo as alterações **ainda não commitadas**).
> Verificações executadas: `npm run lint` (limpo), `npm test` (**17 suítes / 109 testes passando**), `docker compose config` (sintaxe válida), consulta *somente leitura* ao banco de desenvolvimento local.
> Não executado: `docker compose up` (build da imagem) e clique-a-clique no navegador.

---

## 1. Diagnóstico Executivo: O Sistema Já Sobe e Funciona?

### ✅ Status real de prontidão

**Sim, o sistema sobe e funciona de ponta a ponta**, com ressalvas operacionais (não de código):

| Item | Situação verificada |
|---|---|
| Backend (Node/Express) | Carrega todos os módulos; lint sem erros |
| Testes automatizados | **109/109 passando** contra banco isolado `bd_kaneko_teste` (criado a partir do `.sql` oficial) |
| Banco de dados | Schema completo em `Backend/BD_completo_Kaneko.sql` + migração automática no boot (`src/config/migracoes.js`) |
| Frontend ↔ Backend | **Todas** as rotas chamadas pelo frontend existem no backend (cruzamento feito rota a rota) |
| Docker | `docker-compose.yml` válido; falta só criar o `.env` da raiz |
| Seu banco local (`bd_kaneko_completo`) | Existe, já no formato novo; tem 1 usuário, 1 funcionário, 1 fornecedor, 3 produtos, 2 compras — **0 clientes, 0 formas e 0 condições de pagamento** (ou seja: ainda não dá para registrar venda sem cadastrar isso antes) |

### Resumo em 1 parágrafo

O **RQShop (Sistema Kaneko)** é um **ERP web de vendas e estoque** para pequeno/médio comércio: cadastra clientes, fornecedores, produtos e colaboradores; registra orçamentos, vendas (com NF-e interna e baixa automática de estoque), pedidos de compra e notas de entrada; gera contas a pagar/receber parceladas; e controla acesso por perfil (RBAC), auditoria imutável e logs. **Stack:** Frontend em **HTML5 + CSS3 + JavaScript puro (sem framework)** usando **Fetch API** e **localStorage** para o JWT → Backend **Node.js + Express 4** (`mysql2/promise`, `jsonwebtoken`, `bcryptjs`, `joi`, `express-rate-limit`, `multer`, `csv-parse`, `exceljs`, `otplib`/`qrcode` para 2FA, `nodemailer`) → Banco **MySQL 8** com **triggers, views e colunas calculadas** → Infra **Docker + Docker Compose** (containers `db` e `app`) e **CI no GitHub Actions** (lint + testes + `npm audit`).

### 🚨 Alertas críticos (inconsistências encontradas no código)

1. **Código atual NÃO está commitado.** O `git status` mostra ~55 arquivos modificados, módulo de **Caixa removido** (`routes/caixa.js`, `services/caixa.js`, `tests/caixa.test.js` deletados) e módulo de **Compras** novo (`routes/compras.js`, `services/compras.js`, `src/models/`) ainda *untracked*. Quem clonar o GitHub hoje recebe uma versão **diferente** da que você vai apresentar.
2. ✅ **CORRIGIDO — `start.bat`:** abria o navegador fixo em `localhost:3000` (seu `.env` usa `PORT=3091`) e, por estar em LF + UTF-8 com BOM e caracteres `──`, o `cmd` embaralhava linhas — inclusive a que inicia o backend. Agora lê o `PORT` do `Backend\.env`, é ASCII/CRLF (garantido por `.gitattributes`), usa `call npm install` e não tem mais `)` solto dentro de bloco `if`. Validado em simulação nos dois caminhos (com/sem `node_modules`).
3. **Telas "fantasmas" (backend pronto, sem tela):** `carregarMetas()`, `carregarTokens()`, `carregarDRE()`, `carregarFluxoCaixa()` e `baixarBackup()` existem em `Frontend/js/app.js`, mas os contêineres HTML (`metasContainer`, `tokensBody`, `dreContainer`, `fluxoContainer`) **não existem** no `Sistema_RQShop.html` e nada chama essas funções. As rotas `/api/metas`, `/api/tokens`, `/api/dre`, `/api/fluxo-caixa`, `/api/admin/backup` funcionam **só via API** (Postman/curl). O README os lista como funcionalidades.
4. **Venda pela tela exige perfil com acesso a colaboradores:** o select "Vendedor" da Nova Venda é preenchido por `GET /api/funcionarios`, que só libera `SUPERVISOR`/`ADMIN` (ou permissão extra `sistema:colaboradores`). Um usuário `VENDAS`/`ATENDENTE` puro recebe 403 e o select fica vazio. **Na demo, venda com um usuário SUPERVISOR.**
5. **O admin do `.env` não registra vendas:** `services/vendas.js` recusa com 403 *"Operações comerciais exigem um usuário nominal"*. É preciso criar um usuário real em **Sistema → Usuários**.
6. **Dados de referência ausentes no seed:** `BD_completo_Kaneko.sql` semeia países/estados/cidades, cargos, unidades de medida e CFOP, mas **não** semeia `formas_pagamento`, `condicoes_pagamento`, `funcionarios` nem `ncm`. Consequências: (a) sem forma/condição não há venda; (b) se digitar um **NCM** no produto, dá *"Referência inválida"* (FK para tabela `ncm` vazia) — **deixe o NCM em branco**.
7. ✅ **CORRIGIDO — `pages/banco-dados.html`:** `contas-pagar` montava a URL com `r.id_nfe` (virava `/api/contas-pagar/undefined/1`); agora usa `id_compra`. Contas a pagar/receber deixaram de mostrar "Apagar" (o backend responde 405) e valor/vencimento/forma ficaram somente leitura (o backend só aceita mudar status/data).
8. **Resquício do Caixa no banco:** as tabelas `caixas` e `caixa_movimentos` continuam no `.sql` e no `migracoes.js`, mas não há mais rota nem tela. Inofensivo, porém código morto.
9. **README desatualizado em detalhes:** documenta `PUT /api/contas-pagar/:idNfe/:numParcela` (real: `:idCompra`), `DELETE /api/logs (ADMIN)` (real: 405 — logs não são apagados manualmente), não cita `/api/compras`, 2FA, backup, baixa/reativação de produto; diz que o `.sql` traz "dados de exemplo" (só traz dados de referência).
10. **Detalhes menores:** dashboards de área mandam `?pagina=1` mas o backend lê `page` (ignorado, sem efeito prático); `pages/banco-dados.html` e `pages/logs-tecnico.html` não têm link no menu (só por URL direta); `KANEKO_BACKEND_FALLBACK_PORT = 3091` em `auth.js` só vale ao abrir o front via Live Server/`file://`.
11. **Segurança (para mencionar como trade-off):** o JWT fica em `localStorage` (exposto a XSS); a CSP mantém `'unsafe-inline'` por causa dos handlers inline. A checagem de produção só barra os valores literais `admin123` e o segredo padrão do código — `troque-por-uma-senha-forte` passaria.

---

## 2. Mapa Geral da Vila (Arquitetura e Camadas)

```
 ┌──────────────── NAVEGADOR (Frontend/) ────────────────┐
 │ Sistema_RQShop.html (SPA)  +  pages/*.html            │
 │ js/app.js → fetchJson()   js/auth.js → kanekoFetch()  │  🦅 Falcões mensageiros
 │ JWT em localStorage['ronanshopToken']                 │
 └───────────────┬───────────────────────────────────────┘
                 │ HTTP + JSON  (Authorization: Bearer <JWT>)   ✋ Selos de mão
 ┌───────────────▼──────────── Backend/server.js ────────┐
 │ cors → securityHeaders → express.json → normalizar    │  🚪 Portões da Vila
 │ /app  (serve o Frontend estático)                     │
 │ /auth/* (público)  →  /api/* requireAuth + apiLimiter │  🧿 Ninjas sensoriais
 │ routes/*.js → requirePerfil → validate(Joi)           │
 │ services/*.js  (regras de negócio, transações)        │  🏯 Hokage & Conselho
 │ models/*.js    (Produtos, Compras, ItensCompra, NF-e) │
 └───────────────┬───────────────────────────────────────┘
                 │ mysql2/promise (pool de 10 conexões, SQL parametrizado)
 ┌───────────────▼──────────── MySQL 8 ──────────────────┐
 │ bd_kaneko_completo: 44 tabelas, 4 triggers, 4 views  │  📜 Biblioteca de Pergaminhos
 └───────────────────────────────────────────────────────┘
```

> 🍥 **Analogia-mestra:** **Konoha** = o sistema inteiro. O **Portão A-Un** (com Kotetsu e Izumo) = middlewares de entrada. A **bandana ninja (hitai-ate)** = o **token JWT**: prova que você é da vila. O **Hokage** pode "riscar sua bandana" a qualquer momento = **`token_version`** (revogação imediata). A **Biblioteca Proibida** = MySQL. **Yamato reconstruindo a vila com Mokuton** a partir da planta = `migracoes.js` reconstruindo o banco a partir de `BD_completo_Kaneko.sql`.

### 2.1 Frontend (`Frontend/`) — a Vila vista pelos aldeões

- **Linguagem/framework:** HTML5 + CSS3 + **JavaScript ES2022 puro**, sem React/Vue, sem bundler, sem npm no front. Fonte Google *Inter*.
- **Requisições:** **Fetch API** nativa.
  - `js/app.js` → `fetchJson(url, options)` (timeout via `AbortController`, injeta `Authorization: Bearer`, trata 401 com logout e 403 com mensagem) e `uploadArquivo()` (multipart para CSV).
  - `js/auth.js` → `kanekoFetch(path)` usado pelas páginas de dashboard.
- **Estado:** objeto global `appState` (`produtos`, `clientes`, `vendas`, …) + `paginacao` por entidade + `editCtx` para o modal de edição. Sessão em `localStorage` (`ronanshopToken`, `ronanshopAuth`, `ronanshopTheme`).
- **Como sabe a URL do backend:** `API_BASE_URL`/`KANEKO_API` = `window.location.origin` (o próprio backend serve o front em `/app`, então é a mesma origem). Só se aberto via `file://` ou porta 5500/5501 (Live Server) usa `http://localhost:3091`.
- **Estrutura:**

| Pasta/arquivo | Papel | Naruto |
|---|---|---|
| `Sistema_RQShop.html` (2.718 linhas) | SPA principal: login, dashboard e 21 seções (`<section class="view-section">`) + ~35 modais | A Vila de Konoha inteira num só pergaminho |
| `js/app.js` (7.037 linhas) | Toda a lógica: login/2FA, CRUDs, máscaras, validações, renderização, exportações | O Conselho operando a vila |
| `js/auth.js` | Leitura do JWT (`kanekoDecodeJwt`), `kanekoFetch`, logout | Verificação da bandana |
| `js/permissions.js` | `KANEKO_PERMISSIONS`: o que cada perfil vê (menu e dashboards) | Tabela de ranks e divisões |
| `js/guard.js` | Bloqueia páginas de área sem login/perfil → `acesso-negado.html` | Guardas do portão de cada distrito |
| `js/sidebar.js` | Menu lateral `_K_MENU` (Operações, Financeiro, Cadastros, Sistema) filtrado por perfil | Mapa da vila com áreas restritas ocultas |
| `js/topbar.js` | Barra superior das páginas de área | Placas de sinalização |
| `css/style.css` | Tema dark/light | Uniformes |
| `assets/logo.png` | Logo | Símbolo da folha |
| `pages/*.html` | Dashboards de área, acesso negado, visualizador de banco e logs (admin) | Distritos especializados |

> ⚠️ A segurança real **não** está no front: `permissions.js` só esconde menus. Quem barra de verdade é o backend (`requirePerfil`).

### 2.2 Backend (`Backend/`) — a Torre do Hokage

- **Linguagem/framework:** Node.js (≥18; local: v24; Docker: `node:20-alpine`) + **Express 4**, CommonJS.
- **Arquitetura em camadas:**

| Camada | Arquivos | Responsabilidade | Naruto |
|---|---|---|---|
| Entrada | `server.js` | Monta middlewares, serve `/app`, `/` e `/health`, inicia o banco, encerramento gracioso (SIGTERM) | Portão principal |
| Config | `src/config/env.js`, `db.js`, `migracoes.js`, `governanca.js`, `mailer.js` | Variáveis de ambiente, pool MySQL, migração automática, regras de alçada, e-mail | Pergaminhos de regras da vila |
| Middlewares | `src/middleware/security.js` (CORS, headers, CSP, logger de requisições, poda de logs), `auth.js` (`requireAuth`, `requirePerfil`, `requireSenhaConfirmacao`), `rateLimiters.js`, `validate.js` (Joi), `normalizar.js` | Barreiras, sensores, filtros | Ninjas sensoriais + Equipe de Barreira |
| Rotas | `src/routes/*.js` (24 arquivos) montadas em `routes/index.js` | Endpoints REST | Balcões de missão |
| Services | `src/services/vendas.js`, `compras.js`, `parcelas.js`, `titulos.js`, `auditoria.js`, `notificacoes.js`, `authSession.js`, `cargos.js` | Regras de negócio e transações | Hokage & Conselho |
| Models | `src/models/produto.js`, `compra.js`, `itemCompra.js`, `notaFiscalEletronica.js` | Acesso a dados das tabelas normalizadas (+ schemas Joi próprios) | Arquivistas da biblioteca |
| Validação | `src/validations/schemas.js` (Joi), `cpfCnpj.js` (CPF, CNPJ, CNH, GTIN com dígito verificador), `senha.js` | Validação de payload | Inspeção dos selos |
| Utils | `src/utils/http.js` (`asyncHandler`, `HttpError`, `sendError`, `paginatedQuery`, `buildUpdate`), `transacao.js` (`emTransacao`), `excel.js`, `logs.js` | Ferramentas comuns | Kit ninja |
| Testes | `tests/*.test.js` (17 arquivos, Jest + Supertest) | Testes de integração com banco real isolado | Exame Chunin |

- **Ordem dos portões (`routes/index.js`)**: primeiro `routes/auth.js` (público), depois **`app.use('/api', requireAuth, apiLimiter)`** — tudo registrado depois disso exige token. A ordem importa.
- **Tratamento de erros:** todas as rotas usam `asyncHandler`; o error handler final chama `sendError()`, que traduz: `HttpError` → status próprio; `ER_DUP_ENTRY` → **409** "CPF/CNPJ já cadastrado"; `ER_NO_REFERENCED_ROW_2` → **400** "Referência inválida"; `ER_ROW_IS_REFERENCED_2` → **409** "registro em uso"; `ER_CHECK_CONSTRAINT_VIOLATED` → 400; `SQLSTATE 45000` (triggers) → 400; resto → **500** (mensagem genérica em produção, stack completo no console).
- **Regras de negócio principais (o "Conselho"):**
  - **Preço sempre do banco:** a venda recalcula tudo a partir de `preco_venda`; o valor enviado pelo front é ignorado (OWASP API6).
  - **Alçada de desconto:** operador até `DESCONTO_MAX_PERCENTUAL` (10%); acima, só ADMIN/SUPERVISOR (`governanca.js`).
  - **Limite de crédito** do cliente em vendas a prazo.
  - **Estoque nunca negativo:** checado no service **e** no trigger `trg_mov_estoque_bi`.
  - **Venda não se edita, se cancela** (com motivo): estorna estoque, cancela parcelas e NF-e.
  - **Títulos (parcelas) não se excluem:** baixa → estorno/cancelamento só por gestor com motivo (`services/titulos.js`).
  - **Entrada de estoque só por Compra confirmada** ou inventário de gestor; custo médio calculado pelo trigger, nunca editável.
  - **Auditoria imutável** (`auditoria`) + **logs técnicos** (`logs`, retenção de 180 dias).
- **Autenticação:** login → bcrypt → JWT HS256 (`8h`), lockout de 5 tentativas/15 min, rate limit por IP, 2FA TOTP opcional, refresh com teto de 24h, reset de senha por e-mail (sem SMTP o link sai no console), tokens de API com hash SHA-256 e escopo (LEITURA/ESCRITA/TOTAL).

### 2.3 Banco de Dados — a Biblioteca de Pergaminhos Proibidos

- **SGBD:** MySQL 8 (InnoDB, `utf8mb4_unicode_ci`). **Driver:** `mysql2/promise` (sem ORM — SQL escrito à mão, sempre parametrizado com `?`). Pool de 10 conexões, `dateStrings: ['DATE']`.
- **Como é criado/populado (3 caminhos):**
  1. **Docker:** o container MySQL executa `BD_completo_Kaneko.sql` (como `1-schema.sql`) e `seed_brasil.sql` (como `2-seed.sql`) na primeira subida.
  2. **Manual:** `mysql -u root -p < Backend/BD_completo_Kaneko.sql`.
  3. **Automático no boot:** `db.initDatabase()` faz `CREATE DATABASE IF NOT EXISTS` e `aplicarMigracoes()` lê o próprio `.sql` e cria **tabelas, colunas, FKs, índices, triggers, views, contadores e dados de referência** que faltarem — de forma idempotente, sem apagar dados (o que não for seguro vira `[migracoes] PENDENTE`). O teste `schema_sync.test.js` garante que o `.sql` e o `migracoes.js` não divergem.
- **Seed incluído:** 1 país, 27 UFs, 103 cidades, 16 cargos, 11 unidades de medida, 13 CFOPs, contadores. (`seed_brasil.sql` reforça países/estados/cidades com `INSERT IGNORE`.)

#### Todas as tabelas (agrupadas)

| Grupo | Tabela | PK | Campos principais / FKs |
|---|---|---|---|
| Geografia | `paises` | `id_pais` | pais, sigla, ddi, moeda |
| | `estados` | `id_estado` | estado, uf → `paises` |
| | `cidades` | `id_cidade` | cidade, codigo_ibge, ddd → `estados` |
| Fiscais | `ncm` | `ncm` | descricao (**vazia no seed**) |
| | `cfop` | `cfop` | descricao, tipo ENTRADA/SAIDA |
| | `unidades_medida` | `sigla` | descricao |
| Pessoas | `cargos` | `id_cargo` | cargo (único) |
| | `funcionarios` | `id_funcionario` | nome, cpf_cnpj, cnh, salário, endereço → `cargos`, `cidades` |
| | `usuarios` | `id_usuario` | login (único), senha_hash, perfil ENUM(7), permissoes_extra JSON, token_version, 2FA, lockout → `funcionarios` |
| Pagamento | `formas_pagamento` | `id_forma_pagamento` | forma (Pix, Boleto…) |
| | `condicoes_pagamento` | `id_condicao_pagamento` | nome, qtd parcelas, juros, multa, desconto |
| | `condicao_pagamento_parcelas` | (condição, nº parcela) | dias_vencimento, percentual → forma |
| Parceiros | `clientes` | `id_cliente` | cliente, **cpf_cnpj (UNIQUE)**, tipo, contato, endereço, limite_credito, status → `cidades`, `condicoes_pagamento` |
| | `fornecedores` | `id_fornecedor` | idem (cpf_cnpj UNIQUE) |
| | `transportadores`, `veiculos` | ids | dados de transporte |
| Produtos | `grupos`, `marcas` | ids | nome único |
| | `Produtos` | `codProd` | descProd, ncmShProd → `ncm`, undProd → `unidades_medida` |
| | `ProdutosEstoque` | `codProd` (1:1) | código de barras, marca, grupo, **preco_venda, custo_medio, saldo_atual, estoque_minimo**, status |
| | `produto_fornecedor` | (produto, fornecedor) | último custo/compra |
| Vendas | `vendas` | `id_venda` | cliente, funcionário, usuário, condição/forma, status, valores |
| | `itens_venda` | (venda, nº item) | qtd, preço aplicado, desconto, **valor_total calculado (STORED)**, custo_unitario |
| | `nfe` / `itens_nfe` | `id_nfe` | NF-e **de saída** interna (número via contador) |
| Compras | `NotasFiscalEletronica` | (numNfe, serie, modelo, codForn) | nota do fornecedor, vlrTotalNfe calculado, CHECKs |
| | `Compras` | `idCompra` | status RASCUNHO/CONFIRMADA/CANCELADA → nota, pedido, condição |
| | `ItensCompra` | (compra, produto) | qtd, valor unitário, descontos, impostos, CHECKs |
| | `pedidos_compra` / `itens_pedido_compra` | ids | pedido ao fornecedor, qtd_recebida |
| Financeiro | `contas_receber` | (id_venda, nº parcela) | valor, vencimento, status ABERTA/RECEBIDA/CANCELADA |
| | `contas_pagar` | (id_compra, nº parcela) | valor, vencimento, status ABERTA/PAGA/CANCELADA |
| Estoque | `movimentacao_estoque` | `id_movimento` | **Kardex**: tipo, origem (COMPRA/VENDA/DEVOLUCAO/AJUSTE/INVENTARIO), qtd, custo, saldo_apos |
| Comercial | `orcamentos` / `itens_orcamento` | ids | número via contador, validade, status, id_venda gerada |
| Sistema | `usuarios`, `api_tokens`, `metas`, `notificacoes`, `notificacoes_lidas`, `contadores`, `logs`, **`auditoria`** | — | — |
| Legado | `caixas`, `caixa_movimentos` | — | **sem uso** (módulo removido) |

**Triggers (Fuinjutsu — selos automáticos):**
- `trg_mov_estoque_bi` (BEFORE INSERT em `movimentacao_estoque`): **bloqueia saída que deixaria saldo negativo** (`SIGNAL SQLSTATE '45000'`) e calcula `saldo_apos`.
- `trg_mov_estoque_ai` (AFTER INSERT): atualiza `ProdutosEstoque.saldo_atual` e recalcula o **custo médio ponderado** nas entradas.
- `trg_auditoria_bu` / `trg_auditoria_bd`: **impedem UPDATE e DELETE na auditoria** (trilha imutável — como os arquivos da ANBU).

**Views:** `vw_produtos` (junta `Produtos`+`ProdutosEstoque` com os nomes antigos `id_produto`, `produto`… usados pela API), `vw_estoque_repor`, `vw_receber_abertas`, `vw_pagar_abertas`.

**Relacionamentos-chave:** Cliente 1:N Vendas 1:N Itens; Venda 1:1 NF-e saída 1:N parcelas a receber; Fornecedor 1:N Notas 1:1 Compra 1:N Itens 1:N parcelas a pagar; Pedido de compra 1:N Compras (recebimentos); Produto 1:1 ProdutosEstoque 1:N movimentações; Funcionário 1:1 Usuário (opcional).

---

## 3. Guia Tela por Tela (`Frontend/`)

> Todas as seções abaixo vivem dentro de **`Frontend/Sistema_RQShop.html`** (SPA). A navegação é `_navegarParaSecao(secao)` em `js/app.js`, que checa permissão (`_PERM_SECAO` + `kanekoTemTopbar`) e dispara o carregador da seção (`loadAcoes`). Exclusões passam por `confirmarAcao()` (modal `modalConfirmar`, com senha quando exigida); ações com justificativa usam `modalMotivo`.

### 3.0 Tela de Login, 2FA e Recuperação de Senha
- **Arquivo:** `Sistema_RQShop.html` (form `realizarLogin`, form `confirmarCodigo2FA`, modais `modalEsqueciSenha`, `modalRedefinirSenha`).
- **Naruto:** 🚪 **Portão A-Un** — Kotetsu e Izumo conferem quem entra.
- **Interface:** usuário + senha; link "Esqueci minha senha"; tela de código de 6 dígitos (se 2FA ativo); modal de nova senha quando a URL traz `?resetToken=`.
- **Backend:** ao abrir → `GET /auth/profile` (se já houver token); entrar → `POST /auth/login` → (se 2FA) `POST /auth/login/2fa`; `POST /auth/esqueci-senha`; `POST /auth/resetar-senha`. Renovação automática: `POST /auth/refresh`.

### 3.1 Dashboard Geral (`<section id="dashboard">`)
- **Naruto:** 🔮 **Bola de cristal do Terceiro Hokage** — vê a vila inteira.
- **Interface:** cards de faturamento (com gauge "Meta" e sparkline), totais de produtos/clientes/fornecedores/funcionários, estoque crítico, contas pendentes, vendas por grupo, últimas vendas.
- **Backend (ao abrir, `carregarDados()`):** `GET /api/dashboard/resumo` + `GET /api/produtos`, `/api/fornecedores`, `/api/clientes`, `/api/vendas`, `/api/funcionarios`, `/api/paises|estados|cidades|cargos`. Topbar: `GET /api/notificacoes/nao-lidas`, `GET /api/notificacoes`, `PUT /api/notificacoes/:id/lida`, `PUT /api/notificacoes/lidas-todas`.

### 3.2 Menu do usuário — Meu Perfil / Trocar senha / 2FA
- **Modal:** `modalPerfilUsuario` (`abrirPerfilUsuario`, `kpSalvarDados`, `kpSalvarSenha`).
- **Naruto:** 🪪 Ficha pessoal do ninja.
- **Backend:** `GET /api/me`, `PUT /api/me`, `PUT /auth/senha`, `POST /auth/2fa/setup` (QR code), `POST /auth/2fa/confirmar`, `POST /auth/2fa/desativar`.

### 3.3 Operações

| Tela (section) | Naruto | Interface | Endpoints |
|---|---|---|---|
| **Orçamentos** (`#orcamentos`) | 📜 Proposta de missão ao cliente | Tabela (Nº, cliente, vendedor, validade, total, status), PDF, "+ Novo Orçamento" (`modalNovoOrcamento`), converter (`modalConverterOrcamento`), excluir | `GET /api/orcamentos`, `GET /api/orcamentos/:id`, `POST /api/orcamentos`, `PUT /api/orcamentos/:id/status`, `POST /api/orcamentos/:id/converter`, `DELETE /api/orcamentos/:id` |
| **Vendas / NF-e** (`#vendas`) | 🍜 **Balcão do Ichiraku** — onde o pedido vira conta | Histórico, CSV/Excel, "+ Nova Venda" (`modalNovaVenda`: cliente, vendedor, condição **ou** forma, itens multi-produto, observação), ver itens, cancelar com motivo | `GET /api/vendas`, `GET /api/vendas/:id`, `POST /api/vendas`, `PUT /api/vendas/:id` (só status logístico/observação), `POST /api/vendas/:id/cancelar`, `GET /api/vendas/export.csv|xlsx` |
| **Pedidos de Compra** (`#pedidosCompra`) | 🦅 Encomenda enviada a Suna | Lista, "+ Novo Pedido" (`modalNovoPedidoCompra`), aprovar/cancelar, **Receber** (`modalReceberPedido` com dados da nota) | `GET/POST /api/pedidos-compra`, `GET /api/pedidos-compra/:id`, `PUT /api/pedidos-compra/:id/status`, `POST /api/pedidos-compra/:id/receber`, `DELETE /api/pedidos-compra/:id` |
| **Compras (Notas de Entrada)** (`#compras`) | 📦 Carroça de mercadoria chegando ao portão | Lista, "+ Nova Compra" (`modalNovaCompra`: nota do fornecedor + itens com CFOP/descontos), detalhe (`modalDetalheCompra`), **Confirmar** (dá entrada no estoque), cancelar, excluir rascunho | `GET/POST /api/compras`, `GET /api/compras/:id`, `GET /api/compras/:id/itens`, `POST /api/compras/:id/confirmar`, `PUT /api/compras/:id/cancelar`, `DELETE /api/compras/:id` |
| **Estoque** (`#estoque`) | ⚔️ **Arsenal da loja de armas da Tenten** | Tabela de saldos, PDF, exportar críticos, "+ Registrar Ajuste" (`modalAjusteEstoque`: produto, tipo, motivo, observação), Kardex do produto | `GET /api/produtos`, `GET /api/estoque/:id/movimentos`, `POST /api/estoque/ajuste` |

### 3.4 Financeiro

| Tela | Naruto | Interface | Endpoints |
|---|---|---|---|
| **Contas a Pagar** (`#contasPagar`) | 💰 Tesouraria pagando as vilas aliadas | Parcelas por compra, filtros, baixar/estornar/cancelar (motivo) | `GET /api/contas-pagar`, `PUT /api/contas-pagar/:idCompra/:numParcela` |
| **Contas a Receber** (`#contasReceber`) | 💰 Recompensas de missão a receber | Parcelas por venda, baixa/estorno/cancelamento | `GET /api/contas-receber`, `PUT /api/contas-receber/:idVenda/:numParcela` |
| **Condições de Pagamento** (`#condicoesPagamento`) | 📋 Tabela de recompensas por rank | Lista, "+ Nova Condição" (`modalCadastroCondicaoPagamento` com parcelas: dias + % + forma), cadastro rápido de forma (`modalCadastroFormaPagamento`) | `GET/POST /api/condicoes-pagamento`, `GET/PUT/DELETE /api/condicoes-pagamento/:id`, `GET/POST /api/formas-pagamento`, `PUT/DELETE /api/formas-pagamento/:id` |

### 3.5 Cadastros

| Tela | Naruto | Interface | Endpoints |
|---|---|---|---|
| **Clientes** (`#clientes`) | 🏘️ Registro de cidadãos da vila | Busca, paginação, PDF/CSV/Excel, importar CSV, "+ Novo Cadastro" (`modalCadastroCliente`), editar (`editModalOverlay`), excluir | `GET /api/clientes`, `GET /api/clientes/:id`, `POST /api/clientes`, `POST /api/clientes/importar-csv`, `PUT /api/clientes/:id`, `DELETE /api/clientes/:id`, `GET /api/clientes/export.csv|xlsx` + **ViaCEP** (`viacep.com.br`) no blur do CEP |
| **Fornecedores** (`#fornecedores`) | 🏜️ Mercadores de Suna | Lista, PDF, "+ Novo Fornecedor" (`modalCadastroFornecedor`), editar, excluir | `GET/POST /api/fornecedores`, `GET/PUT/DELETE /api/fornecedores/:id` |
| **Produtos** (`#produtos`) | 🗡️ Catálogo de armas da Tenten | Lista, PDF, importar CSV, "+ Novo Produto" (`modalCadastroProduto`: nome, código de barras GTIN, marca, grupo, NCM, unidade, preço, estoque mínimo), editar, **dar baixa**/reativar, excluir (pede senha) | `GET/POST /api/produtos`, `GET/PUT/DELETE /api/produtos/:id`, `POST /api/produtos/importar-csv`, `POST /api/produtos/:id/baixa`, `POST /api/produtos/:id/reativar`, `GET /api/unidades-medida` |
| **Marcas** / **Grupos** (`#marcas`, `#grupos`) | 🏮 Clãs que agrupam as armas | Lista, novo, editar, excluir; também via lupa no produto (`modalBuscaMarca/Grupo`) | `GET/POST /api/marcas`, `PUT/DELETE /api/marcas/:id`; idem `/api/grupos` |
| **Países / Estados / Cidades** (`#paises`, `#estados`, `#cidades`) | 🗺️ Mapa das Nações Ninja | Listas, cadastro, lupas encadeadas (`modalBuscaPais/Estado/Cidade`) | `GET/POST /api/paises|estados|cidades`, `PUT/DELETE /api/.../:id` |

### 3.6 Sistema

| Tela | Naruto | Interface | Endpoints |
|---|---|---|---|
| **Colaboradores** (`#colaboradores`) | 🥷 Registro de ninjas da vila | Lista, "+ Novo Colaborador" (`modalCadastroColaborador`: CPF, CNH obrigatória se cargo Motorista, cargo, salário), editar, excluir | `GET/POST /api/funcionarios`, `GET/PUT/DELETE /api/funcionarios/:id`, `GET /api/cargos` |
| **Usuários** (`#usuarios`) — só ADMIN | 🎖️ Entrega de bandanas e patentes | Lista, "+ Novo Usuário" (`modalCadastroUsuario`: login, senha, perfil, e-mail, colaborador), editar perfil/status, **permissões extras**, desativar 2FA, excluir (pede senha) | `GET/POST /api/usuarios`, `PUT/DELETE /api/usuarios/:id`, `GET/PUT /api/usuarios/:id/permissoes`, `POST /api/usuarios/:id/2fa/desativar`, `GET /api/perfis` |
| **Relatórios** (`#relatorios`) | 🧠 Sala de estratégia do Shikamaru | Relatório de vendas por período, Atividades, Auditoria de alterações (antes → depois) | `GET /api/relatorios/vendas`, `GET /api/logs/atividades`, `GET /api/auditoria` (+ listas auxiliares) |

### 3.7 Páginas separadas (`Frontend/pages/`)

| Arquivo | Naruto | O que faz | Endpoints |
|---|---|---|---|
| `dashboard-financeiro.html` | 🏦 Tesouraria do Daimyo | KPIs + 10 contas a pagar/receber | `/api/dashboard/resumo`, `/api/contas-pagar`, `/api/contas-receber` |
| `dashboard-estoque.html` | ⚔️ Arsenal | KPIs + saldos + movimentos recentes | `/api/dashboard/resumo`, `/api/estoque`, `/api/estoque/movimentos-recentes` |
| `dashboard-atendimento.html` | 🏢 Recepção da Torre de Missões | KPIs + últimas vendas e clientes | `/api/dashboard/resumo`, `/api/vendas`, `/api/clientes` |
| `acesso-negado.html` | 🛑 Barreira de contenção | Mensagem e volta ao início | — |
| `banco-dados.html` (só ADMIN, sem link no menu) | 📚 Biblioteca Proibida aberta ao Hokage | Visualizador/editor genérico das tabelas via API | CRUDs de várias rotas (contas corrigidas, ver alerta 7) |
| `logs-tecnico.html` (só ADMIN, sem link no menu) | 🦉 Torre de vigia da ANBU | Lista e exporta logs técnicos | `GET /api/logs`, `/api/logs/export.csv` |

### 3.8 Sem tela (só API)
`/api/metas` (Metas/KPIs), `/api/tokens` (tokens de API), `/api/dre`, `/api/fluxo-caixa`, `/api/admin/backup`, `/api/nfe` (CRUD manual de NF-e de saída), `/api/ncm`, `/api/cfop`, `/api/transportadores`, `/api/veiculos`.

---

## 4. Fluxo Completo de Cadastro e Operações — **Cliente** (ponta a ponta)

> Escolhi **Cliente** porque tem CRUD completo nas quatro operações. No fim há o fluxo da **Venda**, o coração do negócio.

### 4.1 Na Tela (Frontend) — o aldeão preenche a ficha
1. Usuário clica **Cadastros → Clientes** → `_navegarParaSecao('clientes')` → `carregarAuxiliares()`.
2. Clica **"+ Novo Cadastro"** → `abrirModalCadastroCliente()` abre `modalCadastroCliente`.
3. Preenche: nome, tipo (Física/Jurídica), CPF/CNPJ, e-mail, telefone/celular, CEP (no blur, `buscarCepGenerico` consulta o **ViaCEP** e preenche endereço/bairro), cidade (lupa `abrirBuscaCidade`), condição de pagamento (lupa).
4. Submit → `cadastrarCliente(event)` valida **no cliente**: `validarCpfCnpj`, e-mail obrigatório e válido, telefone **ou** celular, `validarTelefone`, CEP obrigatório e `validarCEP`. Se algo falhar → `showToast(..., 'error')` e não envia.

### 4.2 Os Selos de Mão (Requisição HTTP)
```http
POST http://localhost:3091/api/clientes        (ou :3000 no Docker)
Content-Type: application/json
Authorization: Bearer eyJhbGciOiJIUzI1NiIs...   ← lido de localStorage['ronanshopToken']

{
  "cliente": "Naruto Uzumaki",
  "nome_fantasia": null,
  "tipo": "FISICA",
  "cpf_cnpj": "52998224725",
  "rg_ins_est": null,
  "data_nascimento": "1999-10-10",
  "email": "naruto@konoha.com",
  "telefone": null,
  "celular": "(11) 98765-4321",
  "site": null,
  "logradouro": "Rua do Ichiraku",
  "numero": "7",
  "complemento": null,
  "bairro": "Centro",
  "cep": "01001000",
  "id_cidade": 5,
  "id_condicao_pagamento": null
}
```
(Montado em `cadastrarCliente` e enviado por `fetchJson()`.)

### 4.3 Os Portões da Vila (Middlewares e Rota)
Na ordem exata em que a requisição passa (`server.js` → `routes/index.js` → `routes/clientes.js`):
1. `corsMiddleware()` — origem permitida? (`CORS_ORIGINS`).
2. `securityHeaders` — CSP, `X-Frame-Options: DENY`, HSTS etc.
3. `express.json({ limit: '1mb' })` — transforma o corpo em `req.body`.
4. `normalizarCampos` — **limpa máscaras**: `celular` vira `"11987654321"`, `cpf_cnpj` e `cep` só dígitos, `uf` em maiúsculas.
5. `requestLogger` — ao terminar, grava em `logs` (método, rota, status, duração, usuário, IP).
6. `requireAuth` — verifica o JWT (`HS256`), rejeita token `pending2FA`, confere `token_version` e `status='ATIVO'` no banco → senão **401**. (Aceita também token de API com hash SHA-256.)
7. `apiLimiter` — máx. 200 req/min por usuário → senão **429**.
8. `requirePerfil(['ATENDENTE','SUPERVISOR','FINANCEIRO','VENDAS'], 'cadastros:clientes')` — ADMIN sempre passa; senão **403**.
9. `validate(schemas.cliente)` (Joi) — obrigatórios: `cliente`, `cpf_cnpj` (11/14 dígitos), `tipo`, `email`, `logradouro`, `bairro`, `cep` (8 dígitos); telefone 10–11 dígitos → senão **400 "Dados inválidos: …"**.
10. `validarCpfCnpjMiddleware('cpf_cnpj')` — **dígito verificador** de CPF/CNPJ → senão **400**.

### 4.4 O Conselho de Konoha (Handler da rota)
Em `routes/clientes.js` (`router.post('/api/clientes', …)`):
- Regra extra: se não veio `telefone` nem `celular` → **400 "Informe telefone ou celular"**.
- Aplica padrões: `tipo||'FISICA'`, `limite_credito||0`, `status||'ATIVO'`, campos vazios → `NULL`.
- **Duplicidade:** não há SELECT prévio — quem garante é a constraint **`UNIQUE KEY uk_cli_doc (cpf_cnpj)`**; se repetir, o MySQL lança `ER_DUP_ENTRY` e `sendError` devolve **409 "CPF/CNPJ já cadastrado"**.

### 4.5 O Pergaminho Eterno (Banco)
```sql
INSERT INTO clientes
 (cliente,nome_fantasia,cpf_cnpj,tipo,rg_ins_est,data_nascimento,email,telefone,
  celular,site,logradouro,numero,complemento,bairro,cep,id_cidade,
  limite_credito,id_condicao_pagamento,status,observacoes)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
```
- Grava na tabela **`clientes`**; `id_cliente` é `AUTO_INCREMENT`; `data_inclusao` automático; FK `id_cidade → cidades`.
- **Resposta:** `201 Created` → `{ "id_cliente": 12, "mensagem": "Cliente cadastrado" }`.
- **De volta à tela:** `showToast('Cliente cadastrado com sucesso!')`, fecha o modal, `carregarClientes()` (novo `GET`), `renderizarClientesHistory()`.
- **Possíveis respostas de erro:** 400 (validação/referência inválida), 401 (sessão expirada → logout), 403 (perfil), 409 (CPF duplicado), 429 (rate limit), 500 (erro interno).

### 4.6 Listar, Editar e Excluir
| Operação | Front | HTTP | Backend | SQL / Efeito |
|---|---|---|---|---|
| **Listar** | `carregarClientes()` (busca com debounce `buscaServerSide`) | `GET /api/clientes?page=1&limit=20&search=nar` | `LER_CLIENTES` → `paginatedQuery()` | `SELECT COUNT(*)` + `SELECT c.*, ci.cidade, e.uf FROM clientes c LEFT JOIN cidades … WHERE (c.cliente LIKE ? OR c.cpf_cnpj LIKE ?) ORDER BY c.id_cliente DESC LIMIT ? OFFSET ?` → `200 {data,total,page,limit}` |
| **Editar** | `editarCliente(id)` monta o formulário em `abrirModalEdicao()`; `salvarEdicao()` | `PUT /api/clientes/:id` (corpo com os campos) | `validatePartial` (Joi com tudo opcional) + CPF/CNPJ → busca `antes` (404 se não existe) → **só FINANCEIRO/gestor altera `limite_credito`** (403) → `buildUpdate()` filtra por `FIELDS.cliente` (whitelist) | `UPDATE clientes SET \`campo\` = ? … WHERE id_cliente = ?` + `registrarAuditoria()` grava **cada campo alterado** (antes → depois, usuário, IP) → `200 {mensagem}` |
| **Excluir** | `excluirCliente(id)` → `confirmarAcao()` | `DELETE /api/clientes/:id` | `strictLimiter` (20/min) + `requirePerfil(['SUPERVISOR','FINANCEIRO'])` | `DELETE FROM clientes …` + `registrarExclusao()` guarda um retrato JSON do registro na auditoria. Se o cliente tem venda/orçamento → FK → **409 "registro em uso"** |

### 4.7 Bônus — o fluxo da **Venda** (a missão rank S)
1. **Tela:** `modalNovaVenda` → `salvarVenda()` envia `POST /api/vendas` com `{ venda: { id_cliente, id_funcionario, id_condicao_pagamento | id_forma_pagamento, … }, itens: [{ id_produto, quantidade, … }] }`.
2. **Portões:** `requireAuth` → `requirePerfil(['ATENDENTE','SUPERVISOR','VENDAS','FINANCEIRO'], 'operacoes:vendas')` → `validate(schemas.venda)`.
3. **Conselho (`services/vendas.js → registrarVenda`, numa transação):**
   - exige usuário nominal; cliente ativo; soma quantidades por produto;
   - `Produto.travarEstoque()` = `SELECT … FOR UPDATE` (evita venda dupla concorrente); checa ativo, saldo e preço > 0;
   - **recalcula valores com o preço do banco**, limita descontos, checa **alçada** e **limite de crédito**;
   - `INSERT vendas` → `INSERT itens_venda` → `INSERT movimentacao_estoque (SAIDA, VENDA)` (o trigger baixa o saldo) → número da NF-e por `contadores` → `INSERT nfe` + `itens_nfe` → `gerarParcelas()` em `contas_receber` → notificação de estoque crítico.
4. **Resposta:** `201 { id_venda, id_nfe, numero_nfe, valor_total }`. Qualquer erro → **ROLLBACK** de tudo.

---

## 5. Varredura de Todas as Pastas e Arquivos da Raiz

| Item | Naruto | Função técnica real |
|---|---|---|
| `Backend/` | 🏯 Torre do Hokage | API REST, regras de negócio, schema SQL, testes (detalhado na seção 2.2) |
| `Frontend/` | 🏘️ A vila vista pelos aldeões | SPA e páginas (seção 2.1) |
| `Como usar o sistema/` | 📜 Pergaminho de instrução | **`README.md`** (guia completo: pré-requisitos, instalação com/sem Docker, `.env`, testes, credenciais, perfis, funcionalidades, aviso de que a NF-e é interna/sem SEFAZ, estrutura, endpoints) e **`start.bat`** (Windows: verifica Node, exige `Backend\.env`, roda `npm install` se faltar `node_modules`, lê o `PORT` do `.env`, abre `node server.js` numa janela e o navegador em `localhost:<PORT>/app`) |
| `README.md` | 📜 Placa na entrada | 9 linhas: descreve a stack e aponta para `Como usar o sistema/`, `start.bat` e o atalho Docker. Condiz com o código; o guia detalhado tem os desvios do alerta 9 |
| `Dockerfile` | 🐸 Kuchiyose: o pergaminho de invocação do sapo | `FROM node:20-alpine` → `apk add mysql-client` (para o `mysqldump` do backup) → copia `package.json`/lock e roda `npm ci --omit=dev` (camada em cache) → copia `Backend` e `Frontend` → `WORKDIR /app/Backend`, `NODE_ENV=production`, `EXPOSE 3000`, **`USER node`** (não-root), `HEALTHCHECK` via `wget /health`, `CMD ["node","server.js"]` |
| `docker-compose.yml` | 🐸 Invocação de dois sapos que lutam juntos | **`db`**: `mysql:8.0`, banco `bd_kaneko_completo`, senhas obrigatórias (`${VAR:?}`), volume nomeado **`db_data`** (persistência) + monta os dois `.sql` em `/docker-entrypoint-initdb.d/` (rodam só na 1ª subida), healthcheck `mysqladmin ping`. **`app`**: `build: .`, `init: true` (tini repassa SIGTERM), `depends_on: db: condition: service_healthy`, todas as variáveis vindas do `.env` da raiz, porta `${PORT:-3000}:3000`. Rede: a padrão do compose (o app acha o banco pelo hostname **`db`**) |
| `.dockerignore` | 🎒 O que não levar na invocação | Exclui `node_modules`, `.env*`, `Backend/tests`, `.git`, `.claude`, `.agents`, `*.md`, `Como usar o sistema` → imagem menor e **sem segredos** |
| `.gitignore` | 🤫 Pergaminhos secretos que não saem da vila | Ignora `node_modules/`, **`.env*`** (exceto `.env.example` e `.env.test.example`), logs, arquivos de SO/editor e `coverage/`. Conferido: `Backend/.env` e `.env.test` **não** estão versionados |
| `.env.example` (raiz) | 📜 Molde do pergaminho de configuração do Docker | Ver tabela abaixo |
| `.agents/` | — | **Pasta vazia** (sem agentes, regras ou prompts) |
| `.claude/` | 🧰 Bolsa de ferramentas do assistente | Só `settings.local.json`: allowlist de comandos que o Claude Code pode rodar sem pedir (npm test, mysql, git, gh…). Não versionado. ⚠️ Contém a senha local do MySQL num comando — não publique |
| `.github/workflows/backend-tests.yml` | 🏋️ Treino diário supervisionado pelo Kakashi | **CI**: em push na `main` e em PRs → sobe um MySQL 8 de serviço → `npm ci` → **`npm run lint`** → cria `.env.test` → **`npm run test:coverage`** → publica cobertura como artefato → **`npm audit --omit=dev --audit-level=high`**. Permissões só leitura, cancela runs obsoletos |
| `.git/` | 📖 Livro de história da vila | Branch atual **`main`**; remoto `origin` = `RQueiroga-gif/CC_Ronan_Queiroga_2026`; 6 commits; existe a branch remota `feat/hardening-seguranca-robustez` (já mergeada via PR #1). Último commit: *"Merge pull request #1 … hardening de seguranca"* |

### Variáveis de ambiente

| Variável | Raiz `.env.example` (Docker) | `Backend/.env.example` (local) | Para que serve |
|---|:-:|:-:|---|
| `DB_ROOT_PASSWORD` | ✅ | — | Senha root do container MySQL |
| `DB_HOST`, `DB_PORT`, `DB_NAME` | (fixos no compose) | ✅ | Onde está o banco (`localhost`/`3306`/`bd_kaneko_completo`) |
| `DB_USER`, `DB_PASSWORD` | ✅ | ✅ | Credenciais do banco |
| `JWT_SECRET` | ✅ | ✅ | Chave que assina os tokens (produção recusa o padrão do código) |
| `JWT_EXPIRES_IN` | ✅ | ✅ | Validade do token (`8h`) |
| `JWT_MAX_SESSION_HOURS` | comentada | comentada | Teto absoluto da sessão com refresh (24h) |
| `TRUST_PROXY` | comentada | comentada | Nº de proxies confiáveis (IP real p/ rate limit) |
| `BCRYPT_ROUNDS` | comentada | comentada | Custo do hash de senha (12) |
| `ADMIN_LOGIN`, `ADMIN_PASSWORD` | ✅ | ✅ | Super-admin sem linha no banco |
| `PORT` | ✅ | ✅ | Porta HTTP (3000) |
| `NODE_ENV` | (fixo `production` no compose) | ✅ | `development`/`production`/`test` |
| `FRONTEND_URL` | comentada | comentada | Base do link de reset de senha |
| `CORS_ORIGINS` | comentada | comentada | Origens extras permitidas |
| `SMTP_HOST/PORT/SECURE/USER/PASS/FROM` | comentadas | comentadas | E-mail de recuperação de senha |
| `DESCONTO_MAX_PERCENTUAL` | comentada | comentada | Alçada de desconto (10%) |
| `AJUSTE_SAIDA_MAX_PERCENTUAL` | comentada | comentada | Alçada de saída manual de estoque (20%) |
| `LOG_RETENCAO_DIAS` | comentada | comentada | Retenção dos logs técnicos (180) |

**Variáveis usadas pelo código e não listadas nos `.env.example`:** apenas `RATE_LIMIT_DISABLED` (uso interno dos testes). **Variável no seu `Backend/.env` que o código não usa:** `DB_RESET_SCHEMA` (resquício, sem efeito).

---

## 6. Checklist Prático para Subir, Rodar e Testar Hoje

### Opção A — Local, sem Docker (é o que já está pronto na sua máquina)
Verificado: Node v24, MySQL 8.0.46 rodando na 3306, `node_modules` instalado, `Backend/.env` existe com `PORT=3091`.

1. **(Opcional) conferir o `.env`:** abrir `Backend\.env`. Atalho: dê duplo clique em `Como usar o sistema\start.bat` (já abre na porta do `.env`) e pule para o passo 5.
2. **Subir o backend** (o banco é criado/migrado sozinho no boot):
   ```powershell
   cd Backend; node server.js
   ```
   Esperado no console: `Banco conectado: bd_kaneko_completo` e `Servidor em http://localhost:3091`.
3. **Health check:** abrir `http://localhost:3091/health` → `{"status":"ok",...}`.
4. **Abrir o sistema:** `http://localhost:3091/app` (com `PORT=3000`, troque a porta).
5. **Login** com o `ADMIN_LOGIN`/`ADMIN_PASSWORD` do seu `Backend\.env`.
6. **Preparar o terreno (necessário para vender — o banco não tem esses dados):**
   1. **Sistema → Colaboradores** → criar um colaborador (cargo "Vendedor").
   2. **Sistema → Usuários** → criar usuário **SUPERVISOR** ligado ao colaborador (senha com letras e números, mín. 8).
   3. **Financeiro → Condições de Pagamento** → criar forma "Pix" e uma condição "À vista" (1 parcela, 0 dias, 100%).
   4. Sair e entrar com o **usuário SUPERVISOR**.
   5. **Cadastros → Produtos** → produto com **preço de venda** e unidade; **NCM em branco**.
   6. Dar estoque: **Operações → Compras → Nova Compra** (nota + item) → **Confirmar**; ou **Estoque → Registrar Ajuste** tipo ENTRADA, motivo INVENTARIO (só gestor).
7. **Testar o cadastro principal:** **Cadastros → Clientes → + Novo Cadastro** (use um CPF válido, ex. `529.982.247-25`) → toast "Cliente cadastrado com sucesso!".
8. **Confirmar no banco que gravou:**
   ```powershell
   mysql -u root -p -e "SELECT id_cliente, cliente, cpf_cnpj, email FROM bd_kaneko_completo.clientes ORDER BY id_cliente DESC LIMIT 5;"
   ```
   Extra para a banca: `SELECT * FROM bd_kaneko_completo.auditoria ORDER BY id DESC LIMIT 5;` depois de editar o cliente (mostra antes → depois).
9. **Testar a venda:** **Operações → Vendas → + Nova Venda** → conferir `vendas`, `movimentacao_estoque` (SAIDA) e saldo caindo em `ProdutosEstoque`.
10. **Rodar os testes automatizados** (cria e destrói `bd_kaneko_teste`, ~2 min):
    ```powershell
    cd Backend; npm test
    ```
    Resultado obtido hoje: **17 suítes, 109 testes, todos passando**.

### Opção B — Docker (não instala Node/MySQL)
1. Abrir o **Docker Desktop** (precisa estar rodando).
2. Na raiz do projeto, criar o `.env` (hoje **não existe**) e editar as 4 obrigatórias (`DB_ROOT_PASSWORD`, `DB_PASSWORD`, `JWT_SECRET`, `ADMIN_PASSWORD`):
   ```powershell
   copy .env.example .env
   ```
   Gerar um segredo forte:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. Subir:
   ```powershell
   docker compose up -d --build
   ```
4. Acompanhar até aparecer `Servidor em http://localhost:3000`:
   ```powershell
   docker compose logs -f app
   ```
5. Acessar `http://localhost:3000/app` e repetir os passos 5–9 da Opção A.
6. Conferir no banco do container:
   ```powershell
   docker compose exec db mysql -uroot -p bd_kaneko_completo -e "SELECT id_cliente, cliente FROM clientes;"
   ```
7. Parar: `docker compose down` (mantém dados) · zerar tudo: `docker compose down -v`.

> Migrations/seeds: **não há comando separado**. No Docker, os `.sql` rodam na primeira subida do volume; fora dele, `migracoes.js` cria o que faltar a cada boot.

---

## 7. Cola Rápida de Apresentação (Roteiro de 2 Minutos)

**1. Problema (15 s)**
- Pequeno comércio controla vendas, estoque e financeiro em planilhas soltas → erro, fraude e número que não bate.
- O **RQShop/Kaneko** é um **ERP web** que integra **cadastro → venda → estoque → financeiro** com **controle de acesso e auditoria**.

**2. Arquitetura (30 s)** — *"Konoha tem três camadas"*
- **Frontend**: **HTML/CSS/JavaScript puro**, **SPA**, **Fetch API**, **JWT no localStorage** (os falcões mensageiros).
- **Backend**: **Node.js + Express**, em camadas **routes → middlewares → services → models** (Portões, Ninjas sensoriais, Conselho).
- **Banco**: **MySQL 8** via **mysql2**, 44 tabelas, **triggers**, **views**, **colunas calculadas** (a Biblioteca).
- **Segurança**: **bcrypt**, **JWT HS256 com revogação por token_version**, **RBAC com 7 perfis**, **rate limit**, **lockout**, **2FA TOTP**, **Joi**, **CSP**.

**3. Telas (20 s)**
- Login com 2FA → **Dashboard** → menus **Operações** (Orçamentos, Vendas/NF-e, Pedidos, Compras, Estoque), **Financeiro** (Pagar, Receber, Condições), **Cadastros** (Clientes, Fornecedores, Produtos, Localidades), **Sistema** (Colaboradores, Usuários, Relatórios/Auditoria).
- Cada perfil só vê o que pode — e o **backend confere de novo** (`requirePerfil`).

**4. Fluxo de cadastro no banco (35 s)** — *"os selos de mão até o pergaminho"*
- Formulário valida **CPF/CNPJ, e-mail, telefone, CEP (ViaCEP)** → `fetchJson` → **`POST /api/clientes`** com **JSON + Bearer token**.
- Backend: **CORS → headers → normalização → requireAuth → rate limit → requirePerfil → Joi → dígito verificador**.
- **`INSERT INTO clientes`** parametrizado → **`201 Created`**; CPF repetido → **UNIQUE** → **`409`**.
- Edição grava **auditoria campo a campo (antes → depois)**, imutável por **trigger**.
- Na **venda**: **transação**, **SELECT … FOR UPDATE**, **preço recalculado no servidor**, trigger impede **estoque negativo**, gera **NF-e interna** e **parcelas**; erro = **ROLLBACK**.

**5. Infra / Docker (20 s)** — *"Kuchiyose: um comando invoca a vila inteira"*
- **`docker compose up -d --build`** sobe **db (MySQL 8 + volume `db_data`)** e **app (Node 20 Alpine, usuário não-root, healthcheck)**; o schema roda sozinho no primeiro boot.
- Banco antigo? **`migracoes.js`** evolui sem apagar dados (o Mokuton do Yamato).
- **Qualidade:** **109 testes de integração (Jest + Supertest)** e **CI no GitHub Actions** com **lint, testes, cobertura e npm audit**.

> 💡 Frase de fechamento: *"Assim como em Konoha ninguém entra sem bandana e toda missão fica registrada, no RQShop ninguém age sem token, nenhuma regra fica só no front, e toda alteração sensível deixa rastro."*
