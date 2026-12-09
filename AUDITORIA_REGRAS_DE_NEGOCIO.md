# Auditoria de Gestão de Negócio — RQShop / Sistema Kaneko

> Auditoria feita em 09/12/2026 lendo o código real: `Backend/src/services/` (vendas, compras, parcelas, titulos), `Backend/src/routes/` (vendas, orcamentos, compras, pedidosCompra, estoque, contasPagar, contasReceber, financeiro, cadastrosAuxiliares, nfe), `Backend/BD_completo_Kaneko.sql` (tabelas, FKs, CHECKs, triggers, views) e `Frontend/js/app.js`.
> O defeito de parcelamento (achado 1) foi reproduzido simulando a mesma conta de `gerarParcelas()`. Os demais achados vêm da leitura do código.

## Status das correções (fases 1 e 2 — 09/12/2026)

Testes: `Backend/tests/regras_negocio_fase1.test.js` (14 casos) e `regras_negocio_fase2.test.js` (12 casos). Bateria completa: 135 testes, todos passando.

| Achado | Status | O que foi feito |
|---|---|---|
| 1. Parcela 0% / negativa | ✅ Corrigido | `gerarParcelas` usa `?? 100`, recusa parcela ≤ 0 e confere a soma; API exige 0 < % ≤ 100, dias ≥ 0 e em ordem; tela redistribui em vez de criar 0%; CHECKs no banco (parcelas e títulos `valor > 0`) |
| 2. Venda com status `ORCAMENTO` | ✅ Corrigido | Schema só aceita `CONFIRMADA`; o service sempre grava `CONFIRMADA` e sempre emite a NF-e |
| 3. Venda à vista sem título | ✅ Corrigido | Gera parcela única já RECEBIDA com a baixa no ato; cancelar estorna a baixa e avisa para devolver o valor. Vendas à vista antigas não ganham título retroativo |
| 4. Estorno de compra | ✅ Corrigido | `POST /api/compras/:id/estornar` (gestor + motivo, botão na tela): tira os itens pelo custo de entrada, recalcula o custo médio, cancela as parcelas e devolve o saldo ao pedido. Recusado se parte já saiu ou alguma parcela foi paga. Devolução **parcial** ao fornecedor ainda não existe |
| 5. Baixa parcial / juros / multa | ✅ Corrigido | Tabela `baixas_titulo` + `valor_baixado` nas parcelas. Baixa parcial; juros (% a.m. pro rata), multa e desconto da condição aplicados por padrão; dispensar juros ou dar desconto maior exige gestor; estorno por baixa. Fluxo de caixa realizado lê as baixas. Parcelas já quitadas viraram baixas na migração |
| 6. Compra direta sem aprovação | ✅ Corrigido | Confirmar compra sem pedido exige gestor (`exigirGestor`) |
| 7. Excluir condição/forma apaga o histórico | ✅ Corrigido | `fk_venda_cond`, `fk_venda_forma`, `fk_compra_cond`, `fk_pc_cond` → `RESTRICT` (schema e migração); exclusão em uso dá 409 — inativar |
| 8. Limite de crédito em vendas simultâneas | ✅ Corrigido | Cliente lido com `FOR UPDATE` em `registrarVenda` |
| 9. Devolução de venda | ✅ Corrigido | `POST /api/vendas/:id/devolucao` (botão "Devolver"): parcial ou total, estoque volta pelo custo da venda, abate parcelas em aberto e informa o reembolso; DRE desconta devoluções. Venda ENTREGUE não se cancela mais. Não emite NF-e de devolução; frete não é devolvido |
| 10. Custos acessórios no custo médio | ✅ Corrigido | Frete, seguro, outras despesas (rateio pelo valor líquido) e IPI do item entram no custo de entrada; a soma bate com o total da nota. Vale para compras confirmadas daqui para frente |
| 11. Recebimento de pedido | 🟡 Parcial | Quantidade acima do pedido agora é **recusada** (400). Preço da nota real ainda não |
| 12. Encerrar pedido parcial | ✅ Corrigido | `PARCIAL → CANCELADO` por gestor e com motivo; o que chegou continua no estoque |
| 13. Fluxo de caixa por vencimento | ✅ Corrigido | Realizado agrupado pela data da baixa; pendente, pelo vencimento (mesmos campos na API) |
| 14. Compra sem condição | ✅ Corrigido | Confirmação exige condição (400); no recebimento de pedido sem condição, ela pode vir no corpo |
| 15. Alçada de ajuste fatiada | ✅ Corrigido | Soma as saídas manuais do usuário no produto nas últimas 24 h |
| 16. Kardex alterável | 🟡 Parcial | Triggers contra UPDATE/DELETE e `CHECK (quantidade > 0)` (impede o `AJUSTE` negativo). Falta o relatório de conciliação saldo × movimentos |
| 17. Rateio do desconto geral | ✅ Corrigido | Desconto geral distribuído nos itens (último absorve o arredondamento): soma dos itens = total − frete. `itens_nfe` ainda não grava desconto por item |
| 18. Lacunas menores | 🟡 Parcial | Feito: motivo no cancelamento de compra, auditoria na exclusão de orçamento, baixa ≥ data de origem, Joi no PUT de condição (juros/multa/desconto 0–100). Falta: expirar orçamento automaticamente |

Em bancos existentes, a migração do boot só cria cada CHECK se nenhum registro o viola; se violar, aparece como pendência no log, sem alterar dados.

---

## 0. Como o sistema está montado hoje (base para os achados)

| Domínio | Modelo real |
|---|---|
| **Saldo de estoque** | Campo desnormalizado `ProdutosEstoque.saldo_atual`, atualizado **só por trigger** (`trg_mov_estoque_ai`) a cada linha inserida no ledger `movimentacao_estoque`. O `trg_mov_estoque_bi` trava o produto e recusa SAÍDA que deixaria saldo negativo. O custo médio ponderado é recalculado no trigger em toda ENTRADA. |
| **Rastreabilidade** | Cada movimento tem `tipo_movimento`, `origem` (COMPRA/VENDA/DEVOLUCAO/AJUSTE/INVENTARIO), `id_venda`/`id_compra`, `id_usuario`, `motivo`, `observacao`, `saldo_apos`, `data_inclusao`. |
| **Condição de pagamento** | `condicoes_pagamento` (juros, multa, desconto) + `condicao_pagamento_parcelas` (nº, dias, %, forma). `gerarParcelas()` cria os títulos; a última parcela absorve o arredondamento. |
| **Títulos** | `contas_receber` (PK venda + parcela) e `contas_pagar` (PK compra + parcela). Status `ABERTA` → `RECEBIDA`/`PAGA` → estorno para `ABERTA` (gestor, com motivo) ou `ABERTA` → `CANCELADA` (gestor, com motivo, final). DELETE responde 405. |
| **Atomicidade** | Venda, cancelamento de venda, conversão de orçamento, confirmação de compra, recebimento de pedido, ajuste de estoque e baixa de título rodam **dentro de transação** (`beginTransaction`/`emTransacao`), com `SELECT … FOR UPDATE` nos registros disputados. Qualquer erro faz ROLLBACK de tudo. |

**O que já está correto:** preço sempre recalculado no servidor; estoque negativo bloqueado em duas camadas; venda não editável (só cancelável); parcelas não apagáveis; compra só mexe no estoque ao ser confirmada; recebimento de pedido nunca passa da quantidade pedida; trava contra conversão e recebimento duplos; CMV usa o custo gravado no momento da venda.

---

## 1. Achados

### 🔴 1. Parcela com 0% vira 100% e gera parcelas negativas
- **Domínio e severidade:** Condições de pagamento / contas a receber e a pagar — **Crítico**. Arquivos: `services/parcelas.js` (`gerarParcelas`), `routes/cadastrosAuxiliares.js` (`validarParcelasCondicao`), `Frontend/js/app.js` (`adicionarParcelaCondicaoPagamento`). Tabelas: `condicao_pagamento_parcelas`, `contas_receber`, `contas_pagar`.
- **O que está errado:** uma condição com uma parcela de 0% gera títulos com valores absurdos. A soma continua batendo com o total, então a validação não pega. Reproduzido com venda de R$ 100:
  - condição `[50%, 0%, 50%]` gera parcelas de R$ 50,00, **R$ 100,00** e **−R$ 50,00**;
  - condição `[100%, 0%]` gera uma parcela de **R$ 0,00**;
  - pela API, `[110%, −10%]` é aceita e gera uma parcela de **−R$ 10,00**.
- **Causa raiz:**
  - em `gerarParcelas`, a expressão `parseFloat(p.percentual || 100)` trata 0 como "falso" e usa 100%;
  - `validarParcelasCondicao` confere só a soma (100%), sem exigir que cada percentual seja maior que zero;
  - a tabela `condicao_pagamento_parcelas` não tem `CHECK`;
  - a própria tela facilita o erro: "adicionar parcela" cria a nova linha com `percentual: restante || 0`, ou seja, 0% quando a soma já é 100%.
- **Como arrumar:**
  1. Em `gerarParcelas`, usar `p.percentual ?? 100`, recusar parcela com valor ≤ 0 e conferir que a soma gerada é igual a `valor_total` antes de gravar.
  2. Em `validarParcelasCondicao`, exigir `0 < percentual ≤ 100` e `dias_vencimento ≥ 0`, com dias em ordem crescente.
  3. No schema, adicionar `CHECK (percentual > 0 AND percentual <= 100)`, `CHECK (dias_vencimento >= 0)` em `condicao_pagamento_parcelas` e `CHECK (valor > 0)` em `contas_receber` e `contas_pagar`. Replicar em `migracoes.js`.
  4. Na tela, não criar a nova parcela com 0%: redistribuir os percentuais ou exigir valor antes de salvar.
  5. Antes de aplicar o CHECK, procurar condições existentes com percentual ≤ 0.

### 🟠 2. `POST /api/vendas` com status `ORCAMENTO` baixa estoque e gera cobrança "fantasma"
- **Domínio e severidade:** Vendas / estoque / contas a receber — **Alto**. Arquivos: `validations/schemas.js` (`venda.status` aceita `ORCAMENTO`), `services/vendas.js` (`statusFinal`), `routes/vendas.js` (`AVANCO_STATUS`).
- **O que está errado:** uma venda enviada com `status: "ORCAMENTO"`:
  - **tira o produto do estoque** (SAÍDA no Kardex) e **gera contas a receber**;
  - **não emite NF-e** e **não conta como faturamento** (fica fora de `STATUS_VENDA_VALIDA`);
  - fica travada nesse status, porque `AVANCO_STATUS` não tem transição saindo de ORCAMENTO.
  A mercadoria sai e a receita não aparece em lugar nenhum. A tela sempre envia `CONFIRMADA`, então o problema só acontece pela API.
- **Causa raiz:** o status ORCAMENTO é resto de quando o orçamento morava dentro de `vendas`. Hoje existe o módulo `orcamentos`, mas o schema da venda e o service ainda aceitam o status.
- **Como arrumar:** tirar `status` do schema de criação; o service sempre grava `CONFIRMADA`. Depois de verificar com `SELECT … WHERE status='ORCAMENTO'` que não há registros nesse status, remover `ORCAMENTO` do ENUM de `vendas.status`.

### 🟠 3. Venda à vista não gera nenhum registro financeiro
- **Domínio e severidade:** Contas a receber / caixa — **Alto (lacuna)**. Arquivos: `services/vendas.js` (só gera parcelas se houver `id_condicao_pagamento`), `routes/financeiro.js` (`/api/fluxo-caixa`).
- **O que está errado:** a venda com `id_forma_pagamento` e sem condição grava só a forma de pagamento na própria venda. Não existe título, recebimento nem caixa. Consequências:
  - o fluxo de caixa só lê `contas_receber`, então **o dinheiro à vista não aparece**;
  - não há como conciliar o que entrou com o que foi vendido;
  - no cancelamento, o sistema só mostra um aviso de "devolva R$ X", sem registrar a devolução.
- **Causa raiz:** o módulo de caixa (`caixas`, `caixa_movimentos`) foi removido. As tabelas continuam no banco, sem uso, e nada o substituiu.
- **Como arrumar:** gerar sempre um título para a venda à vista: 1 parcela, vencimento hoje, já `RECEBIDA` com `data_recebimento = hoje`. Assim fluxo de caixa, DRE de caixa e cancelamento ficam no mesmo modelo. No cancelamento de venda à vista, exigir o estorno do título (gestor, com motivo) e registrar a devolução. Alternativa: reativar um módulo de caixa com abertura e fechamento.

### 🟠 4. Compra confirmada não tem estorno nem devolução ao fornecedor
- **Domínio e severidade:** Compras / estoque / contas a pagar — **Alto (lacuna)**. Arquivo: `routes/compras.js` (cancelar e excluir só funcionam em `RASCUNHO`).
- **O que está errado:** uma nota lançada errada, ou mercadoria devolvida ao fornecedor, não tem caminho de volta. O único contorno é manual e incompleto:
  - ajuste de SAÍDA no estoque, limitado pela alçada e que **não desfaz o custo médio**;
  - cancelamento das parcelas uma a uma pelo gestor.
  Nada liga essas correções à compra original, e a nota continua `CONFIRMADA`.
- **Causa raiz:** `Compras.statusCompra` não tem um status de estorno, e não existe a origem "devolução de compra" no Kardex.
- **Como arrumar:** criar `POST /api/compras/:id/estornar` (gestor, com motivo), numa única transação:
  1. trava a compra;
  2. recusa se houver parcela `PAGA` (exigir estorno da baixa antes, como já é feito na venda);
  3. insere uma SAÍDA por item com `origem='DEVOLUCAO'` e `id_compra`;
  4. cancela as parcelas `ABERTA`;
  5. muda o status para `CANCELADA` e audita.

  Para devolução parcial, criar a compra-devolução por item. Ao estornar, recalcular o custo médio ou registrar a diferença.

### 🟠 5. Sem baixa parcial, juros, multa ou desconto: os campos da condição nunca são usados
- **Domínio e severidade:** Contas a receber e a pagar — **Alto (lacuna)**. Arquivos: `services/titulos.js`, tabelas `contas_receber`, `contas_pagar` e `condicoes_pagamento` (`juros`, `multa`, `desconto`).
- **O que está errado:**
  - a baixa é sempre pelo **valor integral** da parcela; não há como registrar pagamento parcial;
  - não há juros nem multa por atraso, nem desconto por antecipação;
  - não existe status `PARCIAL` nem `VENCIDA` (o atraso só é calculado na view `vw_receber_abertas`);
  - `juros`, `multa` e `desconto` são gravados no cadastro da condição e **nenhum código os usa**.
- **Causa raiz:** os títulos não têm colunas `valor_pago`, `valor_juros`, `valor_multa` e `valor_desconto`, nem uma tabela de baixas. Hoje, um título equivale a uma baixa.
- **Como arrumar:**
  1. Criar a tabela `baixas_titulo`: título, data, valor, juros, multa, desconto, forma, usuário, `estornada`.
  2. O status passa a ser calculado: `ABERTA`, depois `PARCIAL`, depois `RECEBIDA`/`PAGA` quando o saldo zera.
  3. Os juros e a multa padrão vêm da condição, calculados pelos dias de atraso. Desconto acima da alçada exige gestor.
  4. O estorno passa a ser por baixa, e não do título inteiro.
  5. O fluxo de caixa passa a somar as baixas pela data real de pagamento.

### 🟠 6. Compra direta dispensa aprovação e gera dívida sem o financeiro
- **Domínio e severidade:** Compras / contas a pagar / governança — **Alto**. Arquivos: `routes/compras.js` (`PERFIS = ['ADMIN','SUPERVISOR','COMPRAS','ESTOQUE']` podem criar **e** confirmar).
- **O que está errado:** o pedido de compra exige aprovação do gestor (`exigirGestor` em RASCUNHO → ENVIADO), mas **a compra direta (`POST /api/compras` + `/confirmar`) contorna isso**. Um usuário de ESTOQUE ou COMPRAS lança a nota, confirma, dá entrada no estoque e **cria contas a pagar**, sem nenhum gestor e sem o FINANCEIRO.
- **Causa raiz:** a segregação de funções foi aplicada só ao fluxo de pedidos. A rota de compra usa a mesma lista de perfis para criar e para confirmar.
- **Como arrumar:** exigir gestor para confirmar compra **sem** `idPedido`, ou exigir que o confirmador seja diferente de quem lançou (`Compras.idUsuario ≠ req.user`). Outra opção: tirar ESTOQUE da confirmação e deixar a compra direta só como exceção auditada.

### 🟠 7. Excluir uma condição ou forma de pagamento apaga o vínculo do histórico
- **Domínio e severidade:** Condições de pagamento / vendas / compras — **Alto**. Schema: `fk_venda_cond`, `fk_venda_forma`, `fk_compra_cond` e `fk_pc_cond` são `ON DELETE SET NULL`. Rotas: `DELETE /api/condicoes-pagamento/:id`, `DELETE /api/formas-pagamento/:id`.
- **O que está errado:** excluir uma condição já usada **zera `id_condicao_pagamento` em todas as vendas e compras antigas**, sem aviso. Uma venda a prazo passa a parecer venda sem condição; se também não tinha forma, fica sem nenhuma informação de pagamento. Relatórios e auditoria perdem a origem das parcelas.
- **Causa raiz:** a FK usa `SET NULL` onde o certo seria `RESTRICT`. Já existe precedente no próprio schema: `fk_forma_de_pagamento` em `condicao_pagamento_parcelas` foi trocada para RESTRICT.
- **Como arrumar:** trocar as quatro FKs para `ON DELETE RESTRICT` (no `.sql` e no `migracoes.js`). O erro vira 409 "registro em uso" pelo `sendError`. Na tela, oferecer **inativar** (`ativo = false`), opção que já existe no modelo.

### 🟡 8. Limite de crédito pode ser estourado por vendas simultâneas
- **Domínio e severidade:** Vendas / contas a receber — **Médio**. Arquivo: `services/vendas.js` (soma de `contas_receber` em aberto sem travar o cliente).
- **O que está errado:** duas vendas a prazo do mesmo cliente feitas ao mesmo tempo leem o mesmo valor em aberto e **ambas passam**, somando mais que o limite.
- **Causa raiz:** o produto é travado (`FOR UPDATE`), mas o cliente não: a linha de `clientes` é lida sem trava.
- **Como arrumar:** ler o cliente com `SELECT … FROM clientes WHERE id_cliente = ? FOR UPDATE` no começo de `registrarVenda`, o que serializa as vendas do mesmo cliente. Teste: duas vendas em paralelo que juntas passam do limite → uma tem que falhar.

### 🟡 9. Cancelar venda entregue devolve o estoque automaticamente; não há devolução parcial
- **Domínio e severidade:** Vendas / estoque — **Médio**. Arquivo: `services/vendas.js` (`cancelarVenda`).
- **O que está errado:**
  - o cancelamento vale para qualquer status, inclusive `ENTREGUE`, e sempre lança ENTRADA de 100% dos itens, mesmo que a mercadoria não tenha voltado fisicamente;
  - não existe devolução parcial (só alguns itens);
  - a ENTRADA de devolução usa `custo_unitario = NULL`, então volta pelo **custo médio atual** e não pelo custo gravado na venda (`itens_venda.custo_unitario`).
- **Causa raiz:** cancelamento e devolução são a mesma operação, sem conferência física.
- **Como arrumar:**
  - separar **cancelamento** (antes de faturar ou entregar) de **devolução** (depois de entregue, por item e quantidade, com conferência);
  - na devolução, usar `custo_unitario = itens_venda.custo_unitario`;
  - devolução parcial gera um crédito ou abatimento proporcional nos títulos.

### 🟡 10. Custo médio não inclui frete, seguro, IPI e outras despesas, mas o contas a pagar inclui
- **Domínio e severidade:** Compras / estoque / DRE — **Médio**. Arquivos: `services/compras.js` (`custoUnitario` = valor − desconto unitário), `NotasFiscalEletronica.vlrTotalNfe` (soma frete, seguro, outras despesas e IPI).
- **O que está errado:** o fornecedor é pago pelo total da nota, mas o estoque entra só pelo valor dos produtos. O **CMV fica subestimado e a margem do DRE superestimada** sempre que há frete ou IPI.
- **Causa raiz:** os custos acessórios do cabeçalho da nota não são distribuídos entre os itens.
- **Como arrumar:** distribuir frete, seguro, outras despesas e IPI entre os itens, proporcionalmente ao valor de cada um, e somar ao `custo_unitario` do movimento de ENTRADA. Teste: nota de R$ 100 em produtos + R$ 10 de frete → custo de entrada R$ 110.

### 🟡 11. Recebimento de pedido usa o preço do pedido, não o da nota real
- **Domínio e severidade:** Compras / pedidos — **Médio**. Arquivo: `routes/pedidosCompra.js` (`/receber`).
- **O que está errado:**
  - os itens da compra recebem `valorUnitario = item.preco_unitario` do pedido, mesmo que a nota do fornecedor traga outro preço;
  - quantidade recebida **acima** da pedida é **truncada em silêncio** (`Math.min`), e o excedente físico fica fora do sistema;
  - não há conferência entre pedido, nota e mercadoria recebida.
- **Causa raiz:** o payload de `/receber` só traz quantidades, sem preço por item.
- **Como arrumar:**
  - aceitar o preço por item vindo da nota e mostrar a divergência com o pedido (tolerância configurável, acima dela só com gestor);
  - recusar quantidade acima do saldo com erro 400 claro, em vez de cortar;
  - testes de recebimento com preço diferente e com excesso.

### 🟡 12. Pedido parcialmente recebido não pode ser encerrado
- **Domínio e severidade:** Pedidos de compra — **Médio**. Arquivo: `routes/pedidosCompra.js` (`TRANSICOES_PEDIDO` só aceita RASCUNHO e ENVIADO).
- **O que está errado:** se o fornecedor nunca entregar o resto, o pedido fica `PARCIAL` para sempre, sem como cancelar o saldo. Isso polui os relatórios de pendências.
- **Causa raiz:** falta a transição `PARCIAL → ENCERRADO` (ou `CANCELADO`, mantendo o que já foi recebido).
- **Como arrumar:** permitir encerrar um pedido PARCIAL (gestor, com motivo); o status final mostra que houve recebimento parcial. Teste: encerrar e depois tentar `/receber` → 400.

### 🟡 13. Fluxo de caixa usa o vencimento, não a data em que o dinheiro entrou ou saiu
- **Domínio e severidade:** Financeiro — **Médio**. Arquivo: `routes/financeiro.js` (`/api/fluxo-caixa` agrupa por `vencimento`).
- **O que está errado:** uma parcela vencida em março e paga em abril aparece como "recebida em março". O realizado não bate com o extrato bancário, e as vendas à vista ficam de fora (achado 3).
- **Causa raiz:** a mesma consulta mistura o previsto (vencimento) com o realizado (`data_recebimento`/`data_pagamento`).
- **Como arrumar:** separar o previsto (aberto, por vencimento) do realizado (baixas, por data de baixa). Depois do achado 5, o realizado sai de `baixas_titulo`.

### 🟡 14. Compra sem condição de pagamento confirma sem gerar contas a pagar
- **Domínio e severidade:** Compras / contas a pagar — **Médio**. Arquivos: `services/compras.js` (`if (compra.idCondPagto)`), `Compras.idCondPagto` aceita NULL.
- **O que está errado:** a mercadoria entra no estoque e **nenhuma obrigação é criada**. A dívida com o fornecedor desaparece. É o mesmo problema que já foi corrigido na venda ("sem condição nem forma a venda não gerava cobrança").
- **Causa raiz:** falta a mesma validação que existe em `registrarVenda`.
- **Como arrumar:** exigir condição de pagamento para confirmar, ou forma à vista que gere um título já `PAGA`. Teste: confirmar compra sem condição → 400.

### 🟡 15. A alçada de ajuste de estoque vale por lançamento e pode ser "fatiada"
- **Domínio e severidade:** Estoque / governança — **Médio**. Arquivo: `routes/estoque.js` (`AJUSTE_SAIDA_MAX_PERCENTUAL` aplicado a cada ajuste).
- **O que está errado:** o operador pode tirar 20% do saldo várias vezes seguidas. Após 10 ajustes, sobram cerca de 11% do estoque, sem nenhum gestor. Ele só não pode zerar.
- **Causa raiz:** o limite não considera os ajustes anteriores no período.
- **Como arrumar:** somar as SAÍDAS por ajuste do mesmo produto e usuário (ou de todos) nas últimas 24 horas, ou por período, e aplicar o limite ao acumulado. Teste: 2 ajustes de 15% no mesmo dia → o segundo pede gestor.

### 🟡 16. Kardex alterável no banco, sem conciliação com o saldo
- **Domínio e severidade:** Estoque — **Médio**. Schema: `movimentacao_estoque` não tem trigger contra UPDATE/DELETE (a `auditoria` tem) nem `CHECK (quantidade > 0)`. O `trg_mov_estoque_bi` só valida saldo negativo para `tipo_movimento = 'SAIDA'`; o tipo `AJUSTE` soma a quantidade, que pode ser negativa, sem essa checagem.
- **O que está errado:** a API nunca altera nem apaga movimentos, mas um UPDATE ou DELETE direto no banco (ou um bug futuro) **descasa `saldo_atual` do Kardex** sem ninguém perceber. O tipo `AJUSTE` é um caminho latente para saldo negativo.
- **Causa raiz:** `saldo_atual` é um campo desnormalizado, mantido só por trigger de INSERT, sem rotina de conferência.
- **Como arrumar:**
  - triggers `BEFORE UPDATE/DELETE` em `movimentacao_estoque` com `SIGNAL`, como já é feito na `auditoria`;
  - `CHECK (quantidade > 0)`;
  - remover `AJUSTE` do ENUM de `tipo_movimento` (a aplicação não usa) ou tratá-lo no trigger;
  - um relatório de conciliação `saldo_atual × SUM(movimentos)` por produto.

### 🟢 17. Desconto geral e frete não são rateados nos itens
- **Domínio e severidade:** Vendas / relatórios — **Baixo**. Arquivos: `services/vendas.js` (desconto geral e frete só no cabeçalho), `itens_nfe` grava o preço sem desconto.
- **O que está errado:** a soma de `itens_venda.valor_total` fica diferente de `vendas.valor_total`. Os relatórios por produto e por grupo (`/api/relatorios/vendas`, dashboard "vendas por grupo") somam os itens e não batem com o faturamento. Hoje isso só acontece pela API: a tela envia desconto e frete 0.
- **Como arrumar:** distribuir o desconto geral entre os itens, proporcionalmente, antes de gravar. Manter o frete separado e documentado. Gravar o desconto por item em `itens_nfe`.

### 🟢 18. Lacunas menores de validação e trilha
- **Domínio e severidade:** vários — **Baixo**.
  - `PUT /api/compras/:id/cancelar` aceita cancelar **sem motivo**, ao contrário do resto do sistema → usar `exigirMotivo`.
  - `DELETE /api/orcamentos/:id` apaga **sem auditoria** → usar `registrarExclusao`.
  - A data de baixa pode ser **anterior à emissão** da venda ou da nota → validar `data ≥ data de origem`.
  - `PUT /api/condicoes-pagamento/:id` não passa pelo Joi (juros e multa sem limite) → usar `validatePartial(schemas.condicao_pagamento)`.
  - O orçamento só vira `EXPIRADO` manualmente (a conversão já bloqueia vencidos) → expirar automaticamente na listagem ou com um job.
  - A tela "Nova Venda" não tem campos de desconto e frete. A alçada de desconto só é exercida por orçamento ou pela API. Não é bug, mas é uma limitação funcional.

---

## 2. Regras duplicadas entre front, back e banco

| Regra | Frontend | Backend | Banco | Situação |
|---|---|---|---|---|
| Total da venda | calcula e envia `valor_total` | **ignora e recalcula** | coluna calculada no item | ✅ consistente (o back é a fonte da verdade) |
| Soma dos % = 100 | valida (±0,05) | valida (±0,05) | — | ⚠️ ambos aceitam parcela 0% (achado 1) |
| Estoque suficiente | não valida | valida com trava | trigger valida | ✅ dupla proteção no servidor |
| Alçada de desconto | não existe campo | valida | — | ✅ (só alcançável por API e orçamento) |
| Limite de crédito | não valida | valida | — | ⚠️ sem trava concorrente (achado 8) |
| Parcela ≥ 0 | `min="0"` no input | não valida | sem CHECK | ❌ achado 1 |

Não encontrei regra **contraditória** entre as camadas: onde as duas validam, a regra é a mesma. O risco é de **lacuna** (nenhuma camada valida), não de conflito.

---

## 3. Ranking priorizado de correções

A ordem pensa em não quebrar outras partes: primeiro o que corrompe dados e é barato, depois as mudanças de schema.

| # | Correção | Achado | Por que nesta ordem |
|---|---|---|---|
| 1 | Validar % > 0, corrigir `?? 100`, conferir a soma gerada, CHECKs em parcelas e títulos | 1 | Gera dinheiro errado hoje, pela tela. Correção pequena e isolada |
| 2 | Tirar `ORCAMENTO` do schema e do service de venda | 2 | Fecha uma baixa de estoque sem receita. Uma linha de código |
| 3 | Trocar as FKs de condição e forma para `RESTRICT` e oferecer inativação | 7 | Evita perda irreversível de histórico. Só muda o schema e a migração |
| 4 | Exigir condição ou forma na confirmação da compra | 14 | Mesma lógica que já existe na venda |
| 5 | Travar o cliente (`FOR UPDATE`) na venda a prazo | 8 | Uma linha. Elimina a corrida do limite de crédito |
| 6 | Aprovação ou segregação para compra direta | 6 | Fecha o atalho de governança. Mexe só na rota de confirmação |
| 7 | Títulos para a venda à vista (já baixados) | 3 | **Pré-requisito** de 9 e 10. Unifica o modelo financeiro |
| 8 | Estorno e devolução de compra confirmada | 4 | Precisa da origem DEVOLUCAO ligada à compra. Reaproveita o padrão do cancelamento de venda |
| 9 | Baixas parciais com juros, multa e desconto (`baixas_titulo`) | 5 | Maior mudança de schema. Depende do item 7 para cobrir o à vista |
| 10 | Fluxo de caixa realizado pela data da baixa | 13 | Depende dos itens 7 e 9 |
| 11 | Distribuir os custos acessórios da nota no custo médio | 10 | Muda o CMV daqui para frente. Comunicar antes de aplicar |
| 12 | Preço da nota e conferência no recebimento; recusar excesso | 11 | Mexe no payload de `/receber` e na tela |
| 13 | Encerrar pedido parcial | 12 | Nova transição de status, baixo risco |
| 14 | Separar devolução de venda de cancelamento; custo original na devolução | 9 | Depende do item 9 para abater os títulos parcialmente |
| 15 | Alçada acumulada de ajuste | 15 | Isolado |
| 16 | Kardex imutável, CHECK de quantidade, conciliação | 16 | Rodar a conciliação **antes** de criar os triggers |
| 17 | Rateio do desconto geral; lacunas menores | 17, 18 | Cosmético e trilha |

---

## 4. Casos de teste de negócio essenciais (ponta a ponta)

**Parcelamento**
1. Condição 3× (33,33 / 33,33 / 33,34) numa venda de R$ 100 → parcelas 33,33 + 33,33 + 33,34 = 100,00.
2. Condição com parcela de 0% → **400** no cadastro; nenhuma parcela ≤ 0 em `contas_*`.
3. Condição com percentual negativo pela API → **400**.
4. Compra com nota emitida há 10 dias e condição 30 dias → vencimento = emissão + 30, não hoje + 30.

**Venda**
5. Venda a prazo: o saldo cai pelo total, há SAÍDA com `id_venda` no Kardex, NF-e AUTORIZADA, soma das parcelas = `valor_total`.
6. Venda com `status: "ORCAMENTO"` pela API → recusada (ou gravada como CONFIRMADA), nunca baixa estoque sem NF-e.
7. Venda acima do estoque → 400 e **nada** gravado (venda, itens, Kardex, títulos).
8. Duas vendas simultâneas da última unidade → uma passa, a outra recebe 400.
9. Duas vendas a prazo simultâneas que juntas passam do limite de crédito → uma falha.
10. Desconto de 11% por VENDAS → 403; o mesmo desconto por SUPERVISOR → 201.
11. Venda à vista → (após a correção) título já `RECEBIDA`, aparece no fluxo de caixa realizado.

**Cancelamento e devolução**
12. Cancelar venda com parcelas em aberto → ENTRADA DEVOLUCAO por item, parcelas CANCELADA, NF-e CANCELADA, saldo restaurado.
13. Cancelar venda com parcela RECEBIDA → 409; estornar a baixa (gestor + motivo) → então cancelar → 200.
14. Cancelar duas vezes → a segunda dá 400.

**Compra e pedido**
15. Compra em rascunho não altera saldo nem gera contas a pagar; ao confirmar, ENTRADA + novo custo médio + parcelas.
16. Confirmar duas vezes → 400 na segunda.
17. Compra sem condição → (após a correção) 400.
18. Compra direta confirmada por ESTOQUE → (após a correção) 403 sem gestor.
19. Pedido em RASCUNHO recebido → 400; aprovado por COMPRAS → 403; aprovado por SUPERVISOR → ENVIADO.
20. Recebimento parcial → status PARCIAL, contas a pagar proporcionais; receber acima do saldo → (após a correção) 400.
21. Estornar compra confirmada com parcela PAGA → 409; sem parcela paga → SAÍDA DEVOLUCAO + parcelas canceladas.

**Títulos**
22. Baixa com data futura → 400; baixa hoje → RECEBIDA com data.
23. Estorno por FINANCEIRO → 403; por SUPERVISOR sem motivo → 400; com motivo → ABERTA + auditoria.
24. Cancelar parcela RECEBIDA → 400 (estornar antes); DELETE → 405.
25. (Após o achado 5) baixa parcial de 40% → PARCIAL com saldo 60%; baixa em atraso aplica juros e multa da condição.

**Estoque**
26. Ajuste de ENTRADA por ESTOQUE → 403; por SUPERVISOR com INVENTARIO → ENTRADA com custo médio inalterado.
27. Ajuste de SAÍDA de 25% por ESTOQUE → 403; zerar por SUPERVISOR sem observação → 400.
28. Conciliação: para todo produto, `saldo_atual = Σ entradas − Σ saídas` do Kardex.

**Integridade**
29. Excluir condição usada em vendas → (após a correção) 409; vendas antigas mantêm a condição.
30. Forçar erro no meio da venda (ex.: condição inativa) → ROLLBACK completo, sem SAÍDA órfã no Kardex.
