'use strict';

/* Validação de CPF e CNPJ com dígito verificador */
function validarCPF(cpf) {
  const n = cpf.replace(/\D/g, '');
  if (n.length !== 11 || /^(\d)\1+$/.test(n)) return false;
  let s = 0;
  for (let i = 0; i < 9; i++) s += +n[i] * (10 - i);
  let r = (s * 10) % 11; if (r === 10 || r === 11) r = 0;
  if (r !== +n[9]) return false;
  s = 0;
  for (let i = 0; i < 10; i++) s += +n[i] * (11 - i);
  r = (s * 10) % 11; if (r === 10 || r === 11) r = 0;
  return r === +n[10];
}

function validarCNPJ(cnpj) {
  const n = cnpj.replace(/\D/g, '');
  if (n.length !== 14 || /^(\d)\1+$/.test(n)) return false;
  const calc = (len) => {
    let s = 0, p = len - 7;
    for (let i = 0; i < len; i++) { s += +n[i] * p--; if (p < 2) p = 9; }
    const r = s % 11; return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === +n[12] && calc(13) === +n[13];
}

// CNH (registro nacional): 11 dígitos, os 2 últimos são verificadores (algoritmo do DENATRAN).
function validarCNH(cnh) {
  const n = String(cnh ?? '').replace(/\D/g, '');
  if (n.length !== 11 || /^(\d)\1+$/.test(n)) return false;
  let soma = 0;
  for (let i = 0, peso = 9; i < 9; i++, peso--) soma += +n[i] * peso;
  let dv1 = soma % 11, desconto = 0;
  if (dv1 >= 10) { dv1 = 0; desconto = 2; }
  soma = 0;
  for (let i = 0, peso = 1; i < 9; i++, peso++) soma += +n[i] * peso;
  const resto = soma % 11;
  const dv2 = resto >= 10 ? 0 : resto - desconto;
  return `${dv1}${dv2}` === n.slice(9);
}

// Código de barras GTIN (EAN-8, UPC-A/GTIN-12, EAN-13, GTIN-14): último dígito é o verificador
// (módulo 10, pesos 3 e 1 alternados a partir da direita).
function validarGTIN(codigo) {
  const n = String(codigo ?? '').replace(/\D/g, '');
  if (![8, 12, 13, 14].includes(n.length)) return false;
  const digitos = n.split('').map(Number);
  const dv = digitos.pop();
  const soma = digitos.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (soma % 10)) % 10 === dv;
}

function validarCpfCnpjMiddleware(campo) {
  return (req, res, next) => {
    const val = req.body[campo];
    if (!val) return next();
    const digits = String(val).replace(/\D/g, '');
    const ok = digits.length === 11 ? validarCPF(digits) : digits.length === 14 ? validarCNPJ(digits) : false;
    if (!ok) return res.status(400).json({ error: `${campo === 'cpf_cnpj' ? 'CPF/CNPJ' : campo} inválido — verifique os dígitos` });
    next();
  };
}

module.exports = { validarCPF, validarCNPJ, validarCNH, validarGTIN, validarCpfCnpjMiddleware };
