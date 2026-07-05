// Carregado por `setupFiles` do Jest — roda DENTRO de cada worker de teste, antes do
// arquivo de teste importar server.js, garantindo que ele conecte no banco de teste.
require('dotenv').config({
  path: require('path').resolve(__dirname, '../.env.test'),
  override: true,
});
