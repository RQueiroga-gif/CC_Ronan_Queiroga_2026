'use strict';

// Camada de models do sistema (sem ORM — acesso via mysql2, como o restante do backend).
// Cada model descreve a sua tabela (TABELA, CHAVE_PRIMARIA, COLUNAS, RELACIONAMENTOS), o
// schema Joi de entrada e as consultas; as funções recebem `conn` (pool ou a conexão de
// uma transação), para poderem compor uma operação atômica.

module.exports = {
  Produto:              require('./produto'),
  NotaFiscalEletronica: require('./notaFiscalEletronica'),
  Compra:               require('./compra'),
  ItemCompra:           require('./itemCompra'),
};
