'use strict';

// Padroniza no servidor os campos que o frontend exibe com máscara (pontos, traços, barras,
// parênteses, espaços): o banco guarda só os dígitos de CPF/CNPJ, CEP, telefone, CNH, código
// de barras etc., e siglas em maiúsculas — qualquer que seja a forma digitada ou o cliente da
// API. Roda antes da validação das rotas, então os schemas validam o valor já limpo.
// Antes, o telefone chegava formatado "(11) 98765-4321" e o CPF/CNPJ só com dígitos, e cada
// campo ficava gravado de um jeito.

const SO_DIGITOS = new Set([
  'cpf_cnpj', 'cep', 'telefone', 'celular', 'cnh', 'codigo_barras',
  'chave_acesso', 'chaveAcessoNfe', 'codigo_ibge', 'ddd', 'ddi',
]);
const MAIUSCULAS = new Set(['uf', 'sigla', 'moeda']);
// RG e Inscrição Estadual: o formato muda de estado para estado (e a IE pode ter letras, como
// "ISENTO" ou o "X" do RG) — guarda só letras e dígitos, em maiúsculas.
const ALFANUMERICOS = new Set(['rg_ins_est', 'registro_geral']);

function normalizar(obj, nivel) {
  if (!obj || typeof obj !== 'object' || nivel > 3) return;
  for (const [campo, valor] of Object.entries(obj)) {
    if (typeof valor === 'string') {
      if (SO_DIGITOS.has(campo)) obj[campo] = valor.replace(/\D/g, '');
      else if (MAIUSCULAS.has(campo)) obj[campo] = valor.trim().toUpperCase();
      else if (ALFANUMERICOS.has(campo)) obj[campo] = valor.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    } else if (valor && typeof valor === 'object') {
      normalizar(valor, nivel + 1); // ex.: { nota: { chaveAcessoNfe } }, itens: [...]
    }
  }
}

function normalizarCampos(req, res, next) {
  normalizar(req.body, 0);
  next();
}

module.exports = { normalizarCampos, SO_DIGITOS, MAIUSCULAS, ALFANUMERICOS };
