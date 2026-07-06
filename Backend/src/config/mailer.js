'use strict';

const nodemailer = require('nodemailer');
const env = require('./env');

const mailer = env.SMTP_CONFIGURADO ? nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 587),
  secure: process.env.SMTP_SECURE === 'true',
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
}) : null;

async function enviarEmail({ to, subject, html }) {
  if (!mailer) {
    console.log(`✉ [e-mail não enviado — SMTP não configurado] Para: ${to} | Assunto: ${subject}\n${html.replace(/<[^>]+>/g, ' ')}`);
    return;
  }
  await mailer.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, html });
}

module.exports = { enviarEmail };
