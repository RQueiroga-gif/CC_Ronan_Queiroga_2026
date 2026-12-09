# RQShop — Sistema ERP de Vendas

Sistema ERP completo com frontend em HTML/CSS/JavaScript puro e backend em Node.js + Express + MySQL. Inclui controle de vendas, estoque, clientes, fornecedores, financeiro, orçamentos, pedidos de compra, metas e relatórios, com autenticação JWT, RBAC (controle de acesso por perfil + permissões extras por usuário) e auditoria de alterações.

---

## Sumário

1. [Pré-requisitos](#pré-requisitos)
2. [Instalação (sem Docker)](#instalação-sem-docker)
3. [Instalação com Docker](#instalação-com-docker)
4. [Configuração (.env)](#configuração-env)
5. [Como executar](#como-executar)
6. [Testes automatizados](#testes-automatizados)
7. [Acesso ao sistema](#acesso-ao-sistema)
8. [Credenciais padrão](#credenciais-padrão)
9. [Perfis de acesso e permissões extras](#perfis-de-acesso-e-permissões-extras)
10. [Funcionalidades](#funcionalidades)
11. [Sobre a NF-e (registro fiscal interno)](#sobre-a-nf-e-registro-fiscal-interno)
12. [Estrutura de arquivos](#estrutura-de-arquivos)
13. [Endpoints da API](#endpoints-da-api)
14. [Tecnologias utilizadas](#tecnologias-utilizadas)

---

## Pré-requisitos

| Ferramenta | Versão mínima | Link de download |
|------------|---------------|------------------|
| Node.js    | 18 LTS        | https://nodejs.org |
| MySQL      | 8.0           | https://dev.mysql.com/downloads/mysql/ |

> Alternativa: [Docker](#instalação-com-docker) — não precisa instalar Node nem MySQL na máquina.

> O banco de dados (esquema) é criado automaticamente na primeira execução. Não é necessário rodar scripts SQL manualmente, a menos que você queira dados de exemplo.

---

## Instalação (sem Docker)

```bash
# 1. Clone ou descompacte o projeto
git clone <url-do-repositorio>
cd Sistema_Kaneko/Backend

# 2. Instale as dependências do backend
npm install
```

### Banco de Dados

A estrutura do banco tem uma fonte única: `Backend/BD_completo_Kaneko.sql`.

**Instalação nova** — importe o schema (cria o banco, tabelas, triggers, views e os dados básicos: estados, cidades, cargos):

```bash
mysql -u root -p < Backend/BD_completo_Kaneko.sql

# (Opcional) Mais dados auxiliares de países, estados e cidades
mysql -u root -p bd_kaneko_completo < Backend/seed_brasil.sql
```

> O script **não apaga nada**: se o banco já tiver as tabelas, ele falha no primeiro `CREATE TABLE` sem tocar nos dados.

**Banco já existente** — não rode o script de novo. Ao iniciar, o servidor compara o banco com o schema e aplica sozinho o que faltar (tabelas, colunas, FKs, índices, triggers), sem apagar dados (`Backend/src/config/migracoes.js`). Cada alteração aparece no log como `[migracoes] ...`; algo que não puder ser aplicado com segurança (ex.: FK com registros órfãos) aparece como `[migracoes] PENDENTE: ...` para ser corrigido manualmente.

Configure o `.env` com o nome do banco (`DB_NAME=bd_kaneko_completo`) e inicie o servidor normalmente.

Se preferir começar com o banco **vazio**, pule esta etapa — o servidor cria o esquema sozinho e você cadastra os dados pelo sistema usando as [credenciais padrão](#credenciais-padrão).

---

## Instalação com Docker

Não requer Node.js nem MySQL instalados — apenas [Docker](https://www.docker.com/) e Docker Compose.

```bash
# Na raiz do projeto
copy .env.example .env      # Windows
cp .env.example .env        # Linux/Mac
```

Edite o `.env` recém-criado (na raiz do projeto) e preencha `JWT_SECRET`, `ADMIN_PASSWORD`, `DB_PASSWORD` etc. — veja os comentários no próprio arquivo.

```bash
docker compose up -d --build
```

Isso sobe dois containers:
- **db** — MySQL 8, já inicializado com o esquema completo (`BD_completo_Kaneko.sql`) e dados auxiliares (`seed_brasil.sql`) na primeira subida.
- **app** — backend Node.js servindo também o frontend estático em `/app`.

Acesse em `http://localhost:3000/app` (ou a porta definida em `PORT` no `.env`).

Para parar: `docker compose down` (os dados do MySQL persistem no volume `db_data`; use `docker compose down -v` para apagar tudo, inclusive o banco).

> **Atenção:** o `.env` da raiz (usado pelo `docker-compose.yml`) é diferente do `Backend/.env` (usado quando o backend roda fora do Docker). Cada um tem seu próprio `.env.example`.

---

## Configuração (.env)

Dentro da pasta `Backend/`, crie o arquivo `.env` copiando o exemplo:

```bash
# Windows
copy .env.example .env

# Linux/Mac
cp .env.example .env
```

Edite o `.env` com suas credenciais do MySQL:

```env
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=sua_senha_aqui
DB_NAME=bd_kaneko_completo

JWT_SECRET=troque-por-uma-chave-secreta-forte
JWT_EXPIRES_IN=8h

ADMIN_LOGIN=admin
ADMIN_PASSWORD=admin123

PORT=3000
NODE_ENV=development

# Opcional — link de redefinição de senha enviado por e-mail
# FRONTEND_URL=http://localhost:3000/app

# Opcional — SMTP para e-mail de recuperação de senha (sem isso, o link é só logado no console)
# SMTP_HOST=smtp.exemplo.com
# SMTP_PORT=587
# SMTP_USER=seu-usuario
# SMTP_PASS=sua-senha-ou-app-password
# SMTP_FROM=RQShop <no-reply@seudominio.com>
```

> **Importante:** O campo `JWT_SECRET` deve ser uma string longa e aleatória em produção.
> Para gerar: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
> Em `NODE_ENV=production`, o servidor **recusa iniciar** se `JWT_SECRET` ou `ADMIN_PASSWORD` estiverem com os valores padrão de exemplo.

---

## Como executar

### Opção 1 — Docker (recomendado para não instalar nada)

Veja [Instalação com Docker](#instalação-com-docker) acima.

### Opção 2 — Script automático (Windows, sem Docker)

Dê um duplo clique em `start.bat` na pasta raiz do projeto.
O servidor sobe e o navegador abre automaticamente em `http://localhost:3000/app`.

### Opção 3 — Manual (qualquer OS, sem Docker)

```bash
# Na pasta Backend/
cd Backend
node server.js
```

O servidor inicia na porta configurada em `PORT` (padrão: **3000**).

---

## Testes automatizados

O backend tem uma suíte de testes de integração (Jest + Supertest) que roda contra um banco MySQL **isolado** (`bd_kaneko_teste`), criado e destruído automaticamente a cada execução — não toca no banco de desenvolvimento.

```bash
cd Backend
copy .env.test.example .env.test    # se ainda não existir; ajuste DB_USER/DB_PASSWORD
npm test
```

O que a suíte cobre:
- Autenticação: login, rejeição de token inválido, revogação de sessão via `token_version` (ex.: inativar um usuário invalida o token dele na hora).
- Escalonamento de privilégio: um SUPERVISOR não consegue se auto-promover a ADMIN; perfis inválidos são rejeitados.
- Validação de CPF/CNPJ em cadastros; `PUT` parcial não zera campos não enviados.
- Estoque e vendas: ajuste de estoque, bloqueio de saída maior que o saldo (trigger do banco), venda decrementa estoque, cancelamento de venda estorna o estoque e cancela as parcelas em aberto, cancelamento em duplicidade é bloqueado.
- Pedido de compra: receber o pedido por completo gera automaticamente NF-e de entrada + Contas a Pagar com parcelas corretamente arredondadas; recebimento maior que o pedido é limitado (não infla o estoque); recebimento em duplicidade é bloqueado.

> Requer um MySQL acessível (local ou via Docker) — os testes usam o cliente `mysql` (CLI) para carregar o schema, então o MySQL client precisa estar no PATH.

---

## Acesso ao sistema

Após iniciar o servidor, abra o navegador em:

```
http://localhost:3000/app
```

O frontend é servido diretamente pelo backend (pasta `Frontend/` exposta como `/app`).
Não é necessário rodar um servidor de arquivos separado.

> **Health check:** `http://localhost:3000/health`
> **Status da API:** `http://localhost:3000/`

---

## Credenciais padrão

| Usuário | Senha      | Perfil |
|---------|------------|--------|
| admin   | admin123   | ADMIN  |

O usuário `admin` é configurado via `.env` (`ADMIN_LOGIN` / `ADMIN_PASSWORD`).
Novos usuários são criados pelo ADMIN/SUPERVISOR dentro do sistema em **Sistema → Usuários**.

Esqueceu a senha? Use "Esqueci minha senha" na tela de login — sem SMTP configurado, o link de redefinição é impresso no console/log do servidor (suficiente para uso em desenvolvimento).

---

## Perfis de acesso e permissões extras

| Perfil      | Acesso                                                          | Dashboard inicial   |
|-------------|------------------------------------------------------------------|---------------------|
| ADMIN       | Acesso total — logs, usuários, tokens, auditoria, tudo          | Geral               |
| SUPERVISOR  | Todas as operações, exceto usuários e tokens                    | Geral               |
| VENDAS      | Clientes, produtos, orçamentos, vendas                          | Geral               |
| COMPRAS     | Fornecedores, produtos, pedidos de compra, estoque              | Estoque             |
| FINANCEIRO  | Contas a pagar/receber, DRE, fluxo de caixa                    | Financeiro          |
| ESTOQUE     | Produtos, fornecedores, estoque                                 | Estoque             |
| ATENDENTE   | Clientes, vendas                                                | Atendimento         |

Além do perfil base, um ADMIN/SUPERVISOR pode conceder **permissões extras** por usuário (em **Sistema → Usuários → Permissões**), liberando módulos específicos fora do perfil padrão — por exemplo, dar acesso a "Pedidos de Compra" para um usuário FINANCEIRO sem precisar mudar o perfil dele inteiro. Qualquer mudança de perfil, status ou permissões invalida imediatamente as sessões abertas daquele usuário (`token_version`).

---

## Funcionalidades

### Cadastros
- **Localidades** — países, estados e cidades
- Clientes (com validação de CPF/CNPJ, CEP via ViaCEP, importação em massa via CSV)
- Fornecedores (com validação de CPF/CNPJ)
- Produtos (com preço de custo, venda, estoque mínimo, importação em massa via CSV)

### Operações
- **Orçamentos** — crie orçamentos e converta para venda com um clique (conversão protegida contra dupla conversão simultânea)
- **Vendas / NF-e** — registro completo com baixa automática de estoque; cancelamento de venda estorna o estoque e cancela as parcelas em aberto
- **Pedidos de Compra** — criação e recebimento com entrada automática no estoque; ao concluir o recebimento, gera automaticamente a NF-e de entrada e as parcelas em Contas a Pagar
- **Estoque** — movimentações, alertas de estoque mínimo, integridade garantida por trigger do banco (nunca permite saldo negativo)

### Financeiro
- Contas a Pagar e a Receber (com vencimento, status e filtros)
- **DRE** (Demonstrativo de Resultado) por período — Receita Bruta, CMV, Margem Bruta, Resultado Operacional
- **Fluxo de Caixa** por mês — entradas e saídas de contas

### Sistema
- **Metas / KPIs** — defina metas de faturamento, vendas ou clientes e acompanhe o progresso
- **Tokens de API** — gere e gerencie tokens para integração externa (armazenados com hash, nunca em texto puro)
- **Usuários** — criação e gestão de usuários, perfis e permissões extras
- **Colaboradores** — cadastro de funcionários e cargos
- **Relatórios / Logs / Auditoria** — histórico de atividades e trilha de auditoria campo a campo (valor antigo → novo) para alterações sensíveis (perfil, status, senha, preço, permissões)
- **Notificações** — alertas em tempo real com badge na topbar

### Dashboards de área
- Dashboard Financeiro (`/app/pages/dashboard-financeiro.html`)
- Dashboard de Estoque (`/app/pages/dashboard-estoque.html`)
- Dashboard de Atendimento (`/app/pages/dashboard-atendimento.html`)

---

## Sobre a NF-e (registro fiscal interno)

A "NF-e" deste sistema é um **registro fiscal interno** — usada para vincular vendas/recebimentos de pedidos de compra a parcelas de Contas a Pagar/Receber e ao controle de estoque. **Não há integração real com a SEFAZ** (não emite XML autorizado, não consulta o webservice da Receita, não gera DANFE válido para circulação de mercadoria). Se você precisa de emissão fiscal real, será necessário integrar um provedor de NF-e (ex.: Focus NFe, eNotas, ou certificado A1 direto com a SEFAZ) antes de usar este módulo em produção fiscal.

---

## Estrutura de arquivos

```
Sistema_Kaneko/
├── README.md                        ← resumo com link para esta pasta
├── Dockerfile                       ← imagem única (backend + frontend estático)
├── docker-compose.yml               ← app + MySQL
├── .env.example                     ← modelo de variáveis para o docker-compose
├── .dockerignore
├── .gitignore
│
├── Como usar o sistema/
│   ├── README.md                    ← este arquivo (guia completo)
│   └── start.bat                    ← script de inicialização (Windows, sem Docker)
│
├── Backend/
│   ├── server.js                    ← API REST principal
│   ├── package.json
│   ├── jest.config.js
│   ├── tests/                       ← testes de integração (Jest + Supertest)
│   ├── .env                         ← criado pelo usuário (não incluído no git)
│   ├── .env.example                 ← modelo de variáveis de ambiente (uso local, sem Docker)
│   ├── .env.test                    ← criado pelo usuário, para rodar os testes (não incluído no git)
│   ├── BD_completo_Kaneko.sql       ← esquema completo do banco (+ dados de exemplo)
│   └── seed_brasil.sql              ← dados auxiliares (países, estados, cidades)
│
└── Frontend/
    ├── Sistema_RQShop.html          ← SPA principal
    ├── css/
    │   └── style.css                ← estilos (tema dark/light)
    ├── assets/
    │   └── logo.png
    ├── js/
    │   ├── app.js                   ← lógica frontend
    │   ├── auth.js                  ← helpers de autenticação
    │   ├── permissions.js           ← mapeamento de permissões por perfil
    │   ├── guard.js                 ← proteção de rotas de área
    │   ├── sidebar.js                ← sidebar dinâmica com RBAC
    │   └── topbar.js                ← topbar com RBAC para páginas de área
    └── pages/
        ├── dashboard-financeiro.html
        ├── dashboard-estoque.html
        ├── dashboard-atendimento.html
        ├── acesso-negado.html
        ├── banco-dados.html         ← visualizador de tabelas (admin)
        └── logs-tecnico.html        ← logs do sistema (admin)
```

---

## Endpoints da API

Todas as rotas `/api/*` exigem `Authorization: Bearer <token>` no header (JWT ou token de API).

### Autenticação
| Método | Rota                    | Descrição                                    |
|--------|-------------------------|-----------------------------------------------|
| POST   | /auth/login             | Login — retorna JWT token                     |
| GET    | /auth/profile           | Perfil do usuário logado                      |
| PUT    | /auth/senha             | Trocar a própria senha                        |
| POST   | /auth/esqueci-senha     | Solicitar link de redefinição de senha por e-mail |
| POST   | /auth/resetar-senha     | Confirmar redefinição de senha via token       |
| POST   | /auth/refresh           | Renovar o token JWT                           |
| GET    | /api/me                 | Dados completos do usuário logado             |
| PUT    | /api/me                 | Editar os próprios dados                      |

### Cadastros
| Método | Rota                          | Descrição                              |
|--------|-------------------------------|------------------------------------------|
| GET/POST/PUT/DELETE | /api/paises, /api/estados, /api/cidades | Localidades |
| GET/POST/PUT/DELETE | /api/clientes             | Clientes                                 |
| POST   | /api/clientes/importar-csv    | Importação em massa de clientes via CSV  |
| GET/POST/PUT/DELETE | /api/fornecedores         | Fornecedores                             |
| GET/POST/PUT/DELETE | /api/produtos             | Produtos                                 |
| POST   | /api/produtos/importar-csv    | Importação em massa de produtos via CSV  |
| GET/POST/PUT/DELETE | /api/funcionarios         | Funcionários / Colaboradores             |
| GET/POST/PUT/DELETE | /api/cargos               | Cargos                                   |

### Operações
| Método | Rota                              | Descrição                                        |
|--------|-----------------------------------|----------------------------------------------------|
| GET/POST | /api/orcamentos                 | Orçamentos                                          |
| POST   | /api/orcamentos/:id/converter     | Converter orçamento em venda                        |
| GET/POST | /api/vendas                     | Vendas                                              |
| POST   | /api/vendas/:id/cancelar          | Cancelar venda (estorna estoque e parcelas)         |
| GET/POST | /api/pedidos-compra              | Pedidos de compra                                   |
| POST   | /api/pedidos-compra/:id/receber   | Receber pedido (entrada no estoque + gera NF-e/Contas a Pagar) |
| GET    | /api/estoque                       | Consultar estoque / alertas                         |
| POST   | /api/estoque/ajuste                | Ajuste manual de estoque                            |
| GET/POST/PUT/DELETE | /api/nfe                 | NF-e (registro fiscal interno — [ver observação](#sobre-a-nf-e-registro-fiscal-interno)) |

### Financeiro
| Método | Rota                     | Descrição                    |
|--------|--------------------------|------------------------------|
| GET    | /api/contas-pagar        | Listar contas a pagar        |
| PUT    | /api/contas-pagar/:idNfe/:numParcela | Editar parcela (status, data de pagamento) |
| GET    | /api/contas-receber      | Listar contas a receber      |
| GET    | /api/dre                 | DRE do período (?mes=&ano=)  |
| GET    | /api/fluxo-caixa         | Fluxo de caixa (?meses=N)    |

### Sistema
| Método | Rota                            | Descrição                              |
|--------|---------------------------------|------------------------------------------|
| GET/POST/PUT/DELETE | /api/metas         | Metas / KPIs                             |
| GET/POST/DELETE | /api/tokens             | Tokens de API (hash no banco)            |
| GET/POST/PUT/DELETE | /api/usuarios      | Usuários                                  |
| GET/PUT | /api/usuarios/:id/permissoes    | Permissões extras por usuário             |
| GET    | /api/auditoria                   | Trilha de auditoria campo a campo (SUPERVISOR) |
| GET    | /api/logs                        | Logs do sistema (SUPERVISOR)             |
| DELETE | /api/logs                        | Limpar logs (ADMIN)                      |
| GET    | /api/notificacoes/nao-lidas       | Contagem de notificações                 |
| GET    | /health                          | Health check do servidor                 |

---

## Tecnologias utilizadas

**Backend**
- Node.js 18+
- Express 4
- MySQL 8 (via `mysql2/promise`)
- JSON Web Tokens (`jsonwebtoken`) com revogação por `token_version`
- Bcrypt (`bcryptjs`) para senhas, SHA-256 para tokens de API
- Rate limiting (`express-rate-limit`)
- Validação (`joi`)
- Upload/CSV (`multer`, `csv-parse`)
- E-mail (`nodemailer`, com fallback de log em console sem SMTP configurado)
- Testes (`jest`, `supertest`)
- Dotenv

**Frontend**
- HTML5 / CSS3 / JavaScript ES2022 (sem frameworks)
- Fetch API para comunicação com o backend
- LocalStorage para sessão JWT
- Google Fonts (Inter)

**Infraestrutura**
- Docker + Docker Compose (app + MySQL)

---

*Última atualização: 2026-07-03*
