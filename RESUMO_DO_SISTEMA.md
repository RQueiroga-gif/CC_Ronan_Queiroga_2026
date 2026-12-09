# 🍥 Resumo do Sistema — RQShop / Sistema Kaneko

> Feito lendo o código real do repositório em 09/12/2026 (inclusive as alterações ainda não commitadas).
> Cada analogia de Naruto vem junto com o **nome real** no código.

---

## 1. Visão Geral da Vila (O que o sistema faz)

**O RQShop é um ERP web de vendas e estoque** para um pequeno comércio. Ele junta num só lugar:

- **cadastros:** clientes, fornecedores, produtos, colaboradores, usuários;
- **operação:** orçamentos, vendas com NF-e interna, pedidos de compra, notas de entrada (compras) e estoque;
- **financeiro:** contas a pagar e a receber, parceladas automaticamente;
- **controle:** login com perfis de acesso (RBAC), auditoria que não pode ser apagada e logs técnicos.

🍥 **Konoha = o sistema inteiro.** Ele tem três "bairros" que conversam entre si:

| Camada | Tecnologia real | Naruto |
|---|---|---|
| **Frontend** (`Frontend/`) | HTML5 + CSS3 + **JavaScript puro** (sem React/Vue). Uma página principal (SPA) + páginas extras | 🏘️ A vila vista pelos aldeões: prédios e balcões |
| **Backend** (`Backend/`) | **Node.js + Express 4**, em camadas: rotas → middlewares → services → models | 🏯 A Torre do Hokage: decide e aplica as regras |
| **Banco** | **MySQL 8**, acessado com `mysql2` (SQL escrito à mão, sem ORM). 44 tabelas, 4 triggers, 4 views | 📜 A Biblioteca de Pergaminhos |

**Como conversam:**

```
Tela (Frontend)  ──🦅 fetch + JSON + token JWT──▶  Backend (Express)  ──SQL──▶  MySQL
      ▲                                              │
      └───────────────── resposta JSON ◀─────────────┘
```

1. O usuário clica em algo na tela. O JavaScript (`Frontend/js/app.js`) envia uma **requisição HTTP com JSON** 🦅 *(falcão mensageiro)* usando a função `fetchJson()`.
2. Junto vai o **token JWT** no cabeçalho `Authorization: Bearer ...` 🎽 *(a bandana ninja que prova que você é da vila)*. Ele fica guardado no navegador em `localStorage['ronanshopToken']`.
3. O Backend recebe em uma **rota** (`Backend/src/routes/*.js`), passa pelos **portões** 🚪 *(middlewares: login, perfil, validação)*, aplica as **regras do Conselho** 🏯 *(services)* e grava ou lê no **MySQL** 📜.
4. Responde em JSON e a tela se atualiza.

> O próprio Backend também entrega as telas: tudo dentro de `Frontend/` é servido em `http://localhost:<PORT>/app`. Por isso front e API ficam no mesmo endereço.

---

## 2. O Que Tem em Cada Pasta da Raiz

### 🏘️ `Frontend/` — a vila vista pelos aldeões

| Arquivo | O que faz |
|---|---|
| `Sistema_RQShop.html` | **A página principal (SPA).** Contém a tela de login, o dashboard, as 19 seções do menu e uns 35 modais (janelas de cadastro). Só uma seção aparece por vez |
| `js/app.js` | **O cérebro da tela** (~7 mil linhas): login/2FA, todos os cadastros, máscaras, validações, tabelas, exportação PDF/CSV/Excel. Contém `fetchJson()`, que faz todas as chamadas à API |
| `js/auth.js` | Lê e decodifica o JWT (`kanekoDecodeJwt`), faz logout e tem o `kanekoFetch()` usado pelos dashboards |
| `js/permissions.js` | Tabela `KANEKO_PERMISSIONS`: o que cada um dos 7 perfis **vê** (menus e dashboards). 🎖️ *tabela de patentes* |
| `js/guard.js` | **Guarda do portão** de cada página extra: sem login ou sem perfil → manda para `acesso-negado.html` |
| `js/sidebar.js` | Monta o menu lateral (`_K_MENU`: Operações, Financeiro, Cadastros, Sistema) escondendo o que o perfil não pode ver |
| `js/topbar.js` | Barra superior das páginas de dashboard |
| `css/style.css` | Visual, com tema escuro e claro |
| `assets/logo.png` | Logo |
| `pages/*.html` | 3 dashboards, acesso negado, visualizador do banco e log técnico (veja a seção 3) |

> ⚠️ O front **só esconde** botões. Quem bloqueia de verdade é o Backend (`requirePerfil`).

### 🏯 `Backend/` — a Torre do Hokage

| Pasta/arquivo | O que faz | Naruto |
|---|---|---|
| `server.js` | **Porta de entrada.** Liga os middlewares, entrega o Frontend em `/app`, expõe `/` e `/health`, inicia o banco e encerra com segurança | 🚪 Portão principal (A-Un) |
| `src/config/` | `env.js` (lê o `.env`), `db.js` (pool de conexões MySQL), `migracoes.js` (atualiza o banco sozinho no boot), `governanca.js` (limites de desconto e ajuste), `mailer.js` (e-mail de recuperação de senha) | 📜 Pergaminhos de regras da vila |
| `src/middleware/` | `security.js` (CORS, cabeçalhos de segurança, log de cada requisição), `auth.js` (`requireAuth` confere o token, `requirePerfil` confere o perfil), `rateLimiters.js` (limite de requisições), `validate.js` (valida o JSON com Joi), `normalizar.js` (tira máscara de CPF, CEP, telefone) | 🧿 Ninjas sensoriais e Equipe de Barreira |
| `src/routes/` | **24 arquivos de rotas**, um por assunto: `clientes.js`, `produtos.js`, `vendas.js`, `compras.js`, `estoque.js`, `contasPagar.js`, `auth.js`, `usuarios.js`, `dashboard.js`... Todos são reunidos em `index.js` | 🏢 Balcões da Torre de Missões |
| `src/services/` | **Regras de negócio:** `vendas.js` (registrar e cancelar venda), `compras.js` (confirmar nota de entrada), `parcelas.js` (gerar parcelas), `titulos.js` (baixar ou estornar parcelas), `auditoria.js`, `notificacoes.js`, `authSession.js`, `cargos.js` | 🏯 Hokage e Conselho |
| `src/models/` | Acesso às tabelas de produtos e compras: `produto.js`, `compra.js`, `itemCompra.js`, `notaFiscalEletronica.js` | 📚 Arquivistas da biblioteca |
| `src/validations/` | `schemas.js` (regras Joi de cada formulário), `cpfCnpj.js` (dígito verificador de CPF, CNPJ, CNH e código de barras), `senha.js` | 🔍 Inspeção dos selos de mão |
| `src/utils/` | `http.js` (tratamento de erros, paginação, montagem segura de UPDATE), `transacao.js` (abre e fecha transações), `excel.js`, `logs.js` | 🎒 Kit ninja |
| `BD_completo_Kaneko.sql` | **A planta do banco:** cria as 44 tabelas, triggers, views e dados de referência (país, 27 estados, 103 cidades, cargos, unidades, CFOP) | 🗺️ Planta da biblioteca |
| `seed_brasil.sql` | Reforça países, estados e cidades | — |
| `tests/` | **17 arquivos de teste** (Jest + Supertest, 109 testes) rodando contra um banco de teste separado | 📝 Exame Chunin |
| `package.json`, `eslint.config.js`, `jest.config.js` | Dependências, scripts (`start`, `test`, `lint`) e configurações | — |
| `.env.example` | Modelo das configurações (banco, JWT, admin, porta) | — |

### 📜 `Como usar o sistema/` — pergaminho de instruções
- `README.md`: guia completo para o usuário (perfis, funcionalidades, endpoints).
- `start.bat`: atalho do Windows que confere Node e `.env`, lê a porta e abre o servidor e o navegador.

### 🐸 `Dockerfile` e `docker-compose.yml` — Kuchiyose (invocação)
- **`Dockerfile`:** a receita da imagem do app. Usa Node 20 Alpine, instala só as dependências de produção, roda como usuário não-root e tem verificação de saúde em `/health`.
- **`docker-compose.yml`:** invoca **dois sapos que lutam juntos**:
  - `db`: MySQL 8, com os dados guardados no volume `db_data`. Na primeira vez, roda os `.sql` sozinho.
  - `app`: o sistema. Só sobe depois que o banco está saudável.
- **`.dockerignore`:** o que **não** entra na imagem (`node_modules`, `.env`, testes, `.git`). Imagem menor e sem senhas.

### 🤫 Arquivos de configuração soltos na raiz
- **`.env.example`:** molde das variáveis para o Docker: senhas do banco, `JWT_SECRET`, login do admin, `PORT`. As opcionais vêm comentadas: SMTP, limites de desconto, retenção de logs.
- **`.gitignore`:** impede subir para o GitHub `node_modules`, **`.env`** (senhas), logs e cobertura de testes.
- **`.gitattributes`:** força os `.bat` a usarem fim de linha do Windows (CRLF).
- **`README.md`:** placa na entrada. Descreve a stack e aponta para `Como usar o sistema/`.

### 🧰 Pastas ocultas
| Pasta | O que tem |
|---|---|
| `.agents/` | **Vazia.** Sem uso no projeto |
| `.claude/` | Configurações do assistente Claude Code. `settings.local.json` lista os comandos liberados; `launch.json` ensina a subir o backend. Não é código do sistema |
| `.github/workflows/backend-tests.yml` | 🏋️ **Treino do Kakashi (CI):** a cada push ou PR na `main`, o GitHub sobe um MySQL, roda lint, testes com cobertura e `npm audit` |
| `.git/` | 📖 Histórico da vila: branch `main`, 6 commits, remoto no GitHub |

---

## 3. Como Cada Tela Funciona (`Frontend/`)

Todas as telas abaixo ficam dentro de **`Sistema_RQShop.html`**. Clicar no menu chama `_navegarParaSecao('nome')` em `app.js`, que confere a permissão e busca os dados da seção. 🏘️ *Cada seção é um prédio da vila.*

### Entrada e painel
| Tela | O que aparece | Rotas do Backend |
|---|---|---|
| **Login** 🚪 *Portão A-Un* | Usuário, senha, "Esqueci minha senha", código 2FA se ativo | `POST /auth/login`, `POST /auth/login/2fa`, `POST /auth/esqueci-senha`, `POST /auth/resetar-senha` |
| **Dashboard** (`#dashboard`) 🔮 *Bola de cristal do Hokage* | Faturamento, meta, estoque crítico, contas, últimas vendas | `GET /api/dashboard/resumo` e listas (`/api/produtos`, `/api/clientes`...) |
| **Meu Perfil** (modal) 🪪 | Dados pessoais, trocar senha, ativar 2FA (QR code) | `GET/PUT /api/me`, `PUT /auth/senha`, `POST /auth/2fa/setup` |

### Operações
| Tela | O que aparece | Rotas |
|---|---|---|
| **Orçamentos** 📜 *proposta de missão* | Tabela (nº, cliente, validade, total, status), novo orçamento, converter em venda, PDF | `GET/POST /api/orcamentos`, `POST /api/orcamentos/:id/converter` |
| **Vendas / NF-e** 🍜 *balcão do Ichiraku* | Histórico, "+ Nova Venda" (cliente, vendedor, condição de pagamento, vários produtos), cancelar com motivo, CSV/Excel | `GET/POST /api/vendas`, `POST /api/vendas/:id/cancelar` |
| **Pedidos de Compra** 🦅 *encomenda a Suna* | Lista, novo pedido, aprovar, **Receber** (vira compra) | `GET/POST /api/pedidos-compra`, `POST /api/pedidos-compra/:id/receber` |
| **Compras (Notas de Entrada)** 📦 *carroça chegando* | Nova compra (nota + itens), **Confirmar** (dá entrada no estoque), cancelar | `GET/POST /api/compras`, `POST /api/compras/:id/confirmar` |
| **Estoque** ⚔️ *arsenal da Tenten* | Saldos, "+ Registrar Ajuste", Kardex do produto | `GET /api/produtos`, `POST /api/estoque/ajuste`, `GET /api/estoque/:id/movimentos` |

### Financeiro
| Tela | O que aparece | Rotas |
|---|---|---|
| **Contas a Pagar** 💰 | Parcelas de cada compra; dar baixa, estornar ou cancelar | `GET /api/contas-pagar`, `PUT /api/contas-pagar/:idCompra/:parcela` |
| **Contas a Receber** 💰 | Parcelas de cada venda; dar baixa, estornar ou cancelar | `GET /api/contas-receber`, `PUT /api/contas-receber/:idVenda/:parcela` |
| **Condições de Pagamento** 📋 | Condições (ex.: 30/60/90) com parcelas, formas (Pix, boleto) | `GET/POST /api/condicoes-pagamento`, `GET/POST /api/formas-pagamento` |

### Cadastros
| Tela | O que aparece | Rotas |
|---|---|---|
| **Clientes** 🏘️ *registro de cidadãos* | Busca, paginação, "+ Novo Cadastro", editar, excluir, importar CSV, exportar | `GET/POST /api/clientes`, `PUT/DELETE /api/clientes/:id` + ViaCEP para o endereço |
| **Fornecedores** 🏜️ *mercadores de Suna* | Lista, novo, editar, excluir | `GET/POST /api/fornecedores`, `PUT/DELETE /api/fornecedores/:id` |
| **Produtos** 🗡️ *catálogo de armas* | Nome, código de barras, marca, grupo, unidade, preço, estoque mínimo; dar baixa/reativar; excluir pede senha | `GET/POST /api/produtos`, `PUT/DELETE /api/produtos/:id`, `POST /api/produtos/:id/baixa` |
| **Marcas / Grupos** 🏮 *clãs* | Lista, novo, editar, excluir | `/api/marcas`, `/api/grupos` |
| **Países / Estados / Cidades** 🗺️ *nações ninja* | Listas e cadastro encadeado | `/api/paises`, `/api/estados`, `/api/cidades` |

### Sistema
| Tela | O que aparece | Rotas |
|---|---|---|
| **Colaboradores** 🥷 *ninjas da vila* | CPF, cargo, salário (CNH obrigatória para Motorista) | `GET/POST /api/funcionarios`, `GET /api/cargos` |
| **Usuários** 🎖️ *entrega de bandanas* (só ADMIN) | Login, senha, perfil, permissões extras, desativar 2FA | `GET/POST /api/usuarios`, `PUT /api/usuarios/:id/permissoes` |
| **Relatórios** 🧠 *sala do Shikamaru* | Vendas por período, atividades, **auditoria (antes → depois)** | `GET /api/relatorios/vendas`, `GET /api/logs/atividades`, `GET /api/auditoria` |

### Páginas separadas (`Frontend/pages/`)
| Arquivo | O que faz | Rotas |
|---|---|---|
| `dashboard-financeiro.html` 🏦 | Indicadores + últimas contas a pagar e a receber | `/api/dashboard/resumo`, `/api/contas-pagar`, `/api/contas-receber` |
| `dashboard-estoque.html` ⚔️ | Indicadores, saldos e movimentos recentes | `/api/estoque`, `/api/estoque/movimentos-recentes` |
| `dashboard-atendimento.html` 🏢 | Indicadores, últimas vendas e clientes | `/api/vendas`, `/api/clientes` |
| `acesso-negado.html` 🛑 | Mensagem de bloqueio | — |
| `banco-dados.html` 📚 (só ADMIN) | Vê e edita tabelas pela API | várias rotas de CRUD |
| `logs-tecnico.html` 🦉 *torre da ANBU* (só ADMIN) | Todas as requisições feitas à API | `GET /api/logs` |

> **Sem tela (só via API):** metas, tokens de API, DRE, fluxo de caixa e backup (`/api/metas`, `/api/tokens`, `/api/dre`, `/api/fluxo-caixa`, `/api/admin/backup`). As funções existem em `app.js`, mas o HTML não tem onde exibir.

---

## 4. Como o Sistema Cadastra e Salva no Banco (Passo a Passo)

### Exemplo principal: **cadastrar um Cliente**

**① Na tela (`Frontend/`)** 🏘️
1. **Cadastros → Clientes → "+ Novo Cadastro"** abre o modal `modalCadastroCliente`.
2. O usuário preenche nome, tipo (física/jurídica), CPF/CNPJ, e-mail, telefone, CEP e cidade. No CEP, o sistema consulta o **ViaCEP** e preenche o endereço sozinho.
3. Ao clicar em salvar, a função `cadastrarCliente()` em `app.js` **valida antes de enviar**: CPF/CNPJ, e-mail, telefone ou celular, CEP. Se algo estiver errado, mostra um aviso e não envia.
4. Monta o JSON ✋ *(selos de mão)* e envia com `fetchJson()` 🦅:
```http
POST /api/clientes
Authorization: Bearer <token JWT>
{ "cliente": "Naruto Uzumaki", "tipo": "FISICA", "cpf_cnpj": "52998224725",
  "email": "naruto@konoha.com", "celular": "(11) 98765-4321",
  "logradouro": "Rua do Ichiraku", "bairro": "Centro", "cep": "01001000", "id_cidade": 5 }
```

**② A rota que recebe (`Backend/src/routes/clientes.js`)** 🚪
A requisição atravessa os portões nesta ordem:

| Portão | Arquivo | O que confere | Se falhar |
|---|---|---|---|
| CORS + cabeçalhos | `middleware/security.js` | Origem permitida, proteções do navegador | bloqueia |
| `normalizarCampos` | `middleware/normalizar.js` | Tira máscaras: `(11) 98765-4321` → `11987654321` | — |
| `requireAuth` 🎽 | `middleware/auth.js` | Token válido, usuário ativo, token não revogado (`token_version`) | **401** |
| `apiLimiter` | `middleware/rateLimiters.js` | Máximo de 200 requisições por minuto | **429** |
| `requirePerfil` 🎖️ | `middleware/auth.js` | Perfil ATENDENTE, VENDAS, SUPERVISOR, FINANCEIRO ou ADMIN | **403** |
| `validate(schemas.cliente)` | `validations/schemas.js` | Campos obrigatórios e formatos (Joi) | **400** |
| Dígito verificador | `validations/cpfCnpj.js` | CPF/CNPJ matematicamente válido | **400** |

**③ O processamento (handler da rota)** 🏯
- Exige telefone **ou** celular.
- Preenche padrões: `tipo = FISICA`, `limite_credito = 0`, `status = ATIVO`.
- Não procura CPF repetido antes: quem impede é o próprio banco, com a regra **`UNIQUE (cpf_cnpj)`**. Se repetir, o erro do MySQL vira **409 "CPF/CNPJ já cadastrado"**.

**④ Onde fica gravado** 📜
- **Banco:** `bd_kaneko_completo` · **Tabela:** `clientes`.
```sql
INSERT INTO clientes (cliente, nome_fantasia, cpf_cnpj, tipo, rg_ins_est, data_nascimento,
  email, telefone, celular, site, logradouro, numero, complemento, bairro, cep,
  id_cidade, limite_credito, id_condicao_pagamento, status, observacoes)
VALUES (?, ?, ?, ...)   -- sempre com "?" (proteção contra SQL Injection)
```
- `id_cliente` é gerado automaticamente; `id_cidade` aponta para a tabela `cidades`.
- **Resposta:** `201 Created` → `{ "id_cliente": 12, "mensagem": "Cliente cadastrado" }`. A tela mostra o aviso de sucesso, fecha o modal e recarrega a lista.

### Listar, editar e excluir (mesmo cliente)
| Ação | Rota | O que o Backend faz |
|---|---|---|
| **Listar** | `GET /api/clientes?page=1&limit=20&search=...` | `SELECT` paginado com a cidade junto (JOIN) |
| **Editar** | `PUT /api/clientes/:id` | Só aceita campos da lista permitida; só FINANCEIRO ou gestor mudam o limite de crédito; grava **cada campo alterado (antes → depois)** na tabela `auditoria` |
| **Excluir** | `DELETE /api/clientes/:id` | Só SUPERVISOR ou FINANCEIRO; guarda uma cópia na auditoria. Se o cliente tem venda → **409 "registro em uso"** |

### As outras ações principais
| Ação | Rota → service | Tabelas gravadas |
|---|---|---|
| **Venda** 🍜 *missão rank S* | `POST /api/vendas` → `services/vendas.js` | Numa **transação** (tudo ou nada): `vendas`, `itens_venda`, `movimentacao_estoque` (SAÍDA), `nfe`, `itens_nfe`, `contas_receber`. O preço é recalculado pelo banco (o do front é ignorado); confere desconto máximo e limite de crédito; trava o estoque (`SELECT ... FOR UPDATE`). Erro → **ROLLBACK** |
| **Cancelar venda** | `POST /api/vendas/:id/cancelar` | Exige motivo; devolve o estoque e cancela parcelas e NF-e. Bloqueado se alguma parcela já foi recebida |
| **Compra (nota de entrada)** 📦 | `POST /api/compras` e depois `/confirmar` → `services/compras.js` | Nasce como RASCUNHO em `Compras` + `ItensCompra` + `NotasFiscalEletronica`. Ao confirmar: `movimentacao_estoque` (ENTRADA) e `contas_pagar` |
| **Ajuste de estoque** ⚔️ | `POST /api/estoque/ajuste` | `movimentacao_estoque` com motivo; saída acima de 20% só com gestor |
| **Baixa de parcela** 💰 | `PUT /api/contas-receber/...` → `services/titulos.js` | Muda o status (ABERTA → RECEBIDA/PAGA). Parcela **nunca é apagada**: só estornada ou cancelada, com motivo |

### Selos automáticos do banco (triggers) 🔒 *Fuinjutsu*
- `trg_mov_estoque_bi`: **bloqueia saída que deixaria o estoque negativo**.
- `trg_mov_estoque_ai`: atualiza o saldo em `ProdutosEstoque` e recalcula o **custo médio**.
- `trg_auditoria_bu` / `trg_auditoria_bd`: **proíbem alterar ou apagar a auditoria** (arquivos da ANBU).

### Principais tabelas do banco 📜
| Grupo | Tabelas |
|---|---|
| Pessoas e acesso | `clientes`, `fornecedores`, `funcionarios`, `cargos`, `usuarios` (login, senha com hash, perfil) |
| Produtos | `Produtos` (descrição, unidade) + `ProdutosEstoque` (preço, custo médio, saldo, estoque mínimo), `marcas`, `grupos` |
| Vendas | `orcamentos`, `vendas`, `itens_venda`, `nfe`, `itens_nfe` |
| Compras | `pedidos_compra`, `Compras`, `ItensCompra`, `NotasFiscalEletronica` |
| Estoque | `movimentacao_estoque` (o **Kardex**: cada entrada e saída) |
| Financeiro | `formas_pagamento`, `condicoes_pagamento`, `contas_receber`, `contas_pagar` |
| Localidades | `paises`, `estados`, `cidades` |
| Controle | `auditoria` (imutável), `logs` (cada requisição, guardados por 180 dias), `notificacoes` |

---

## 5. Cola Rápida para Explicar Hoje (5 Tópicos)

1. **O que é:** um **ERP web** que integra **cadastro → venda → estoque → financeiro**, com controle de acesso por perfil e auditoria. *"Konoha organizada: cada ninja no seu posto, toda missão registrada."*
2. **Arquitetura em 3 camadas:** **Frontend em HTML/CSS/JS puro** (`Frontend/`) → **API Node.js + Express** (`Backend/`: rotas → middlewares → services) → **MySQL 8** (44 tabelas, triggers, views). Eles conversam por **HTTP + JSON** levando um **token JWT** 🦅🎽.
3. **Telas:** login com 2FA → dashboard → menus **Operações, Financeiro, Cadastros, Sistema**, tudo em `Sistema_RQShop.html` + 3 dashboards em `pages/`. Cada perfil só vê o que pode, e **o Backend confere de novo** (`requirePerfil`).
4. **Fluxo do cadastro:** formulário valida → `POST /api/clientes` → portões (**token → perfil → Joi → CPF**) → `INSERT INTO clientes` → `201`; CPF repetido → `409`. Na **venda**, tudo numa **transação**: preço vem do banco, trigger impede estoque negativo, gera NF-e e parcelas; erro = **ROLLBACK**.
5. **Infra e qualidade:** **Docker Compose** sobe `db` + `app` com um comando 🐸 *(Kuchiyose)*; `migracoes.js` atualiza o banco sozinho; **109 testes automatizados** e **CI no GitHub Actions** (lint, testes, auditoria de dependências).

> 💬 **Frase de fechamento:** *"Como em Konoha ninguém entra sem bandana e toda missão fica registrada, no RQShop ninguém age sem token, nenhuma regra fica só na tela e toda alteração deixa rastro."*
