'use strict';

// Política de senha única, usada em todos os pontos que definem/alteram senha
// (criar usuário, editar usuário, trocar a própria senha, resetar por e-mail) —
// antes cada rota tinha sua própria regra e elas divergiam (uma exigia letra+número,
// outra só o comprimento mínimo, deixando passar senhas como "11111111").
const SENHA_MIN = 8;
const SENHA_MAX = 100;

// Retorna uma string de erro se a senha for inválida, ou null se estiver ok.
function validarPoliticaSenha(senha) {
  if (typeof senha !== 'string' || senha.length < SENHA_MIN)
    return `A senha deve ter ao menos ${SENHA_MIN} caracteres`;
  if (senha.length > SENHA_MAX)
    return `A senha deve ter no máximo ${SENHA_MAX} caracteres`;
  if (!/[A-Za-z]/.test(senha) || !/[0-9]/.test(senha))
    return 'A senha deve conter letras e números';
  return null;
}

module.exports = { validarPoliticaSenha, SENHA_MIN, SENHA_MAX };
