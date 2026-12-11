'use strict';

// Regras de governança (alçadas e segregação de funções) num lugar só. Os limites podem ser
// ajustados por variável de ambiente sem mexer no código.

const { HttpError } = require('../utils/http');

// Perfis com alçada de gestão: aprovam o que foge da operação normal (desconto acima do
// limite, estorno, cancelamento de título, entrada de estoque por inventário, aprovação de
// pedido de compra).
const PERFIS_GESTORES = ['ADMIN', 'SUPERVISOR'];
const ehGestor = (user) => PERFIS_GESTORES.includes(user?.perfil);

// Desconto máximo (% sobre o valor bruto) que um operador pode conceder sem um gestor.
const DESCONTO_MAX_PERCENTUAL = Number(process.env.DESCONTO_MAX_PERCENTUAL ?? 10);

function verificarAlcadaDesconto(user, valorBruto, desconto) {
  if (ehGestor(user) || !(valorBruto > 0) || !(desconto > 0)) return;
  const percentual = (desconto / valorBruto) * 100;
  if (percentual > DESCONTO_MAX_PERCENTUAL + 1e-9) {
    throw new HttpError(403,
      `Desconto de ${percentual.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% acima da sua alçada (máximo ${DESCONTO_MAX_PERCENTUAL}%) — solicite a um supervisor`);
  }
}

// Motivos aceitos no ajuste manual de estoque. Entrada manual só por INVENTARIO (contagem
// física) e só por gestor — toda entrada normal de mercadoria vem da nota de compra.
const MOTIVOS_AJUSTE = ['PERDA', 'QUEBRA', 'VENCIMENTO', 'USO_INTERNO', 'INVENTARIO', 'OUTRO'];

// Saída manual máxima (% do saldo atual) que o operador de estoque lança sem supervisor.
// Zerar o estoque por ajuste também exige supervisor — perda/inventário que some com todo o
// saldo é exatamente o padrão de quem desvia mercadoria.
const AJUSTE_SAIDA_MAX_PERCENTUAL = Number(process.env.AJUSTE_SAIDA_MAX_PERCENTUAL ?? 20);

// Motivo/justificativa textual mínima (evita "." ou "x" só para passar).
const MOTIVO_MIN = 5;
function exigirMotivo(motivo, acao) {
  const m = String(motivo || '').trim();
  if (m.length < MOTIVO_MIN) throw new HttpError(400, `Informe o motivo (mínimo ${MOTIVO_MIN} caracteres) para ${acao}`);
  return m.slice(0, 255);
}

function exigirGestor(user, acao) {
  if (!ehGestor(user)) throw new HttpError(403, `Somente supervisor ou administrador pode ${acao}`);
}

// Logs técnicos de acesso são mantidos por tempo (não por quantidade): antes eram só os
// últimos 2.000 registros, o que cobria poucas horas de uso. A auditoria nunca é podada.
const LOG_RETENCAO_DIAS = Number(process.env.LOG_RETENCAO_DIAS ?? 180);

// Venda que conta como faturamento em TODOS os indicadores (dashboard, DRE, relatórios,
// metas). Antes cada tela usava um filtro: o dashboard ignorava ENTREGUE e o relatório
// contava até venda com status ORCAMENTO — os números não batiam entre telas.
const STATUS_VENDA_VALIDA = ['CONFIRMADA', 'FATURADA', 'ENTREGUE'];
const SQL_VENDA_VALIDA = (alias = '') => `${alias ? `${alias}.` : ''}status IN ('${STATUS_VENDA_VALIDA.join("','")}')`;

module.exports = {
  STATUS_VENDA_VALIDA, SQL_VENDA_VALIDA,
  PERFIS_GESTORES, ehGestor, exigirGestor, exigirMotivo,
  DESCONTO_MAX_PERCENTUAL, verificarAlcadaDesconto,
  MOTIVOS_AJUSTE, AJUSTE_SAIDA_MAX_PERCENTUAL, LOG_RETENCAO_DIAS,
};
