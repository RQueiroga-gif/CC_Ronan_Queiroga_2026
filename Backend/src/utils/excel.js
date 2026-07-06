'use strict';

const ExcelJS = require('exceljs');

// Gera e envia um .xlsx de verdade (não CSV com extensão trocada) — colunas com
// cabeçalho em negrito e largura ajustada ao conteúdo mais longo de cada uma.
async function enviarExcel(res, filename, columns, rows) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Dados');

  sheet.columns = columns.map((col) => ({
    header: col.header,
    key: col.key,
    width: Math.min(60, Math.max(10, col.header.length + 2)),
  }));
  sheet.getRow(1).font = { bold: true };

  for (const row of rows) sheet.addRow(row);

  for (const col of sheet.columns) {
    let maxLen = col.header ? String(col.header).length : 10;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const len = cell.value === null || cell.value === undefined ? 0 : String(cell.value).length;
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(60, Math.max(10, maxLen + 2));
  }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  await workbook.xlsx.write(res);
  res.end();
}

module.exports = { enviarExcel };
