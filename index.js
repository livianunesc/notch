import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './server.js';

const directory = process.env.PROVA_DATA_DIR
  ? resolve(process.env.PROVA_DATA_DIR)
  : fileURLToPath(new URL('./data/', import.meta.url));
const app = await createApp({ directory });
app.listen(Number(process.env.PORT || 3000), process.env.HOST || '0.0.0.0', () => {
  console.log('Prova em Ponto disponível na porta ' + app.address().port);
});
