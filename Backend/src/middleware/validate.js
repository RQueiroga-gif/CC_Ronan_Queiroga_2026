'use strict';

function validate(schema) {
  return (req, res, next) => {
    const { error } = schema.validate(req.body, { abortEarly: false, allowUnknown: true });
    if (error) return res.status(400).json({ error: 'Dados inválidos: ' + error.details.map((d) => d.message).join('; ') });
    next();
  };
}

// Mesma validação do schema de criação, mas com todos os campos opcionais — para
// updates parciais (PUT), onde só os campos enviados devem ser checados.
function validatePartial(schema) {
  const partial = schema.fork(Object.keys(schema.describe().keys), (s) => s.optional());
  return (req, res, next) => {
    const { error } = partial.validate(req.body, { abortEarly: false, allowUnknown: true });
    if (error) return res.status(400).json({ error: 'Dados inválidos: ' + error.details.map((d) => d.message).join('; ') });
    next();
  };
}

module.exports = { validate, validatePartial };
