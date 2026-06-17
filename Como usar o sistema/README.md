# RQShop — Sistema ERP de Vendas

Sistema ERP completo com frontend em HTML/CSS/JavaScript puro e backend em Node.js + Express + MySQL. Inclui controle de vendas, estoque, clientes, fornecedores, financeiro, orçamentos, pedidos de compra, metas e relatórios, com autenticação JWT e RBAC (controle de acesso por perfil).

---

## Sumário

1. [Pré-requisitos](#pré-requisitos)
2. [Instalação](#instalação)
3. [Configuração (.env)](#configuração-env)
4. [Como executar](#como-executar)
5. [Acesso ao sistema](#acesso-ao-sistema)
6. [Credenciais padrão](#credenciais-padrão)
7. [Perfis de acesso](#perfis-de-acesso)
8. [Funcionalidades](#funcionalidades)
9. [Estrutura de arquivos](#estrutura-de-arquivos)
10. [Endpoints da API](#endpoints-da-api)

---

## Pré-requisitos

| Ferramenta | Versão mínima | Link de download |
|------------|---------------|------------------|
| Node.js    | 18 LTS        | https://nodejs.org |
| MySQL      | 8.0           | https://dev.mysql.com/downloads/mysql/ |

> O banco de dados é criado automaticamente na primeira execução. Não é necessário rodar scripts SQL manualmente.

---

## Instalação

```bash
# 1. Clone ou descompacte o projeto
git clone <url-do-repositorio>
cd Sistema_Kaneko/Backend

# 2. Instale as dependências do backend
npm install
```

---

## Banco de Dados

O sistema **cria todas as tabelas automaticamente** na primeira execução — não é necessário rodar nenhum script SQL para o esquema.

Para iniciar o sistema **com dados de exemplo** (produtos, clientes, vendas, etc.), importe o dump antes de rodar o servidor:

```bash
# Importar banco completo com dados de exemplo
mysql -u root -p < Backend/BD_completo_Kaneko.sql

# (Opcional) Importar dados auxiliares de países, estados e cidades
mysql -u root -p bd_kaneko_completo < Backend/seed_brasil.sql
```

> O dump já cria o banco `bd_kaneko_completo` e todas as tabelas com dados.  
> Após importar, configure o `.env` com o mesmo nome de banco (`DB_NAME=bd_kaneko_completo`) e inicie o servidor normalmente.

Se preferir começar com o banco **vazio**, pule esta etapa — o servidor cria o esquema sozinho e você cadastra os dados pelo sistema usando o login `admin / admin123`.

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
```

> **Importante:** O campo `JWT_SECRET` deve ser uma string longa e aleatória em produção.  
> Para gerar: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

---

## Como executar

### Opção 1 — Script automático (Windows)

Dê um duplo clique em `start.bat` na pasta raiz do projeto.  
O servidor sobe e o navegador abre automaticamente em `http://localhost:3000/app`.

### Opção 2 — Manual (qualquer OS)

```bash
# Na pasta Backend/
cd Backend
node server.js
```

O servidor inicia na porta configurada em `PORT` (padrão: **3000**).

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
Novos usuários são criados pelo ADMIN dentro do sistema em **Sistema → Usuários**.

---

## Perfis de acesso

| Perfil      | Acesso                                                          | Dashboard inicial   |
|-------------|------------------------------------------------------------------|---------------------|
| ADMIN       | Acesso total — logs, usuários, tokens, tudo                     | Geral               |
| SUPERVISOR  | Todas as operações, exceto usuários e tokens                    | Geral               |
| VENDAS      | Clientes, produtos, orçamentos, vendas                          | Geral               |
| COMPRAS     | Fornecedores, produtos, pedidos de compra, estoque              | Estoque             |
| FINANCEIRO  | Contas a pagar/receber, DRE, fluxo de caixa                    | Financeiro          |
| ESTOQUE     | Produtos, fornecedores, estoque                                 | Estoque             |
| ATENDENTE   | Clientes, vendas                                                | Atendimento         |

---

## Funcionalidades

### Cadastros
- Clientes (com validação de CPF/CNPJ, CEP via ViaCEP)
- Fornecedores (com validação de CPF/CNPJ)
- Colaboradores / Funcionários
- Produtos (com preço de custo, venda, estoque mínimo)

### Operações
- **Orçamentos** — crie orçamentos e converta para venda com um clique
- **Vendas / NF-e** — registro completo com baixa automática de estoque
- **Pedidos de Compra** — criação e recebimento com entrada automática no estoque
- **Estoque** — movimentações, alertas de estoque mínimo

### Financeiro
- Contas a Pagar e a Receber (com vencimento, status e filtros)
- **DRE** (Demonstrativo de Resultado) por período — Receita Bruta, CMV, Margem Bruta, Resultado Operacional
- **Fluxo de Caixa** por mês — entradas e saídas de contas

### Sistema
- **Metas / KPIs** — defina metas de faturamento, vendas ou clientes e acompanhe o progresso
- **Tokens de API** — gere e gerencie tokens para integração externa
- **Usuários** — criação e gestão de usuários e perfis
- **Relatórios / Logs** — histórico de atividades do sistema
- **Notificações** — alertas em tempo real com badge na topbar

### Dashboards de área
- Dashboard Financeiro (`/app/pages/dashboard-financeiro.html`)
- Dashboard de Estoque (`/app/pages/dashboard-estoque.html`)
- Dashboard de Atendimento (`/app/pages/dashboard-atendimento.html`)

---

## Estrutura de arquivos

```
Sistema_Kaneko/
├── README.md                        ← resumo com link para esta pasta
├── .gitignore
│
├── Como usar o sistema/
│   ├── README.md                    ← este arquivo (guia completo)
│   └── start.bat                    ← script de inicialização (Windows)
│
├── Backend/
│   ├── server.js                    ← API REST principal (~2050 linhas)
│   ├── package.json
│   ├── .env                         ← criado pelo usuário (não incluído no git)
│   ├── .env.example                 ← modelo de variáveis de ambiente
│   ├── BD_completo_Kaneko.sql       ← dump opcional do banco
│   └── seed_brasil.sql              ← dados auxiliares (países, estados, cidades)
│
└── Frontend/
    ├── Sistema_RQShop.html          ← SPA principal
    ├── css/
    │   └── style.css                ← estilos (tema dark/light)
    ├── assets/
    │   └── logo.png
    ├── js/
    │   ├── app.js                   ← lógica frontend (~4200 linhas)
    │   ├── auth.js                  ← helpers de autenticação
    │   ├── permissions.js           ← mapeamento de permissões por perfil
    │   ├── guard.js                 ← proteção de rotas de área
    │   ├── sidebar.js               ← sidebar dinâmica com RBAC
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

Todas as rotas `/api/*` exigem `Authorization: Bearer <token>` no header.

### Autenticação
| Método | Rota            | Descrição                    |
|--------|-----------------|------------------------------|
| POST   | /auth/login     | Login — retorna JWT token    |
| GET    | /auth/profile   | Perfil do usuário logado     |
| GET    | /api/me         | Dados completos do usuário   |

### Cadastros
| Método | Rota                       | Descrição          |
|--------|----------------------------|--------------------|
| GET    | /api/clientes              | Listar clientes    |
| POST   | /api/clientes              | Criar cliente      |
| PUT    | /api/clientes/:id          | Editar cliente     |
| DELETE | /api/clientes/:id          | Excluir cliente    |
| GET    | /api/fornecedores          | Listar fornecedores|
| POST   | /api/fornecedores          | Criar fornecedor   |
| GET    | /api/produtos              | Listar produtos    |
| POST   | /api/produtos              | Criar produto      |
| GET    | /api/funcionarios          | Listar funcionários|
| POST   | /api/funcionarios          | Criar funcionário  |

### Operações
| Método | Rota                              | Descrição                           |
|--------|-----------------------------------|--------------------------------------|
| GET    | /api/orcamentos                   | Listar orçamentos                   |
| POST   | /api/orcamentos                   | Criar orçamento                     |
| POST   | /api/orcamentos/:id/converter     | Converter orçamento em venda        |
| GET    | /api/vendas                       | Listar vendas                       |
| POST   | /api/vendas                       | Registrar venda                     |
| GET    | /api/pedidos-compra               | Listar pedidos de compra            |
| POST   | /api/pedidos-compra               | Criar pedido de compra              |
| POST   | /api/pedidos-compra/:id/receber   | Receber pedido (entrada no estoque) |
| GET    | /api/estoque                      | Consultar estoque / alertas         |

### Financeiro
| Método | Rota                     | Descrição                    |
|--------|--------------------------|------------------------------|
| GET    | /api/contas-pagar        | Listar contas a pagar        |
| POST   | /api/contas-pagar        | Criar conta a pagar          |
| GET    | /api/contas-receber      | Listar contas a receber      |
| GET    | /api/dre                 | DRE do período (?mes=&ano=)  |
| GET    | /api/fluxo-caixa         | Fluxo de caixa (?meses=N)    |

### Sistema
| Método | Rota                            | Descrição                      |
|--------|---------------------------------|--------------------------------|
| GET    | /api/metas                      | Listar metas com progresso     |
| POST   | /api/metas                      | Criar meta                     |
| GET    | /api/tokens                     | Listar tokens de API           |
| POST   | /api/tokens                     | Gerar novo token               |
| DELETE | /api/tokens/:id                 | Revogar token                  |
| GET    | /api/notificacoes/nao-lidas     | Contagem de notificações       |
| GET    | /api/logs                       | Logs do sistema (ADMIN)        |
| GET    | /health                         | Health check do servidor       |

---

## Tecnologias utilizadas

**Backend**
- Node.js 18+
- Express 4
- MySQL 8 (via `mysql2/promise`)
- JSON Web Tokens (`jsonwebtoken`)
- Bcrypt (`bcryptjs`)
- Rate limiting (`express-rate-limit`)
- Validação (`joi`)
- Dotenv

**Frontend**
- HTML5 / CSS3 / JavaScript ES2022 (sem frameworks)
- Fetch API para comunicação com o backend
- LocalStorage para sessão JWT
- Google Fonts (Inter)

---

*Última atualização: 2026-06-17*
