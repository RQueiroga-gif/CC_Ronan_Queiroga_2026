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

module.exports = { validarCPF, validarCNPJ, validarCpfCnpjMiddleware };
