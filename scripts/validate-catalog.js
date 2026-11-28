import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { catalogDocuments, loadCatalog } from '../catalog.js';

const directory = fileURLToPath(new URL('../catalog/', import.meta.url));
const records = await loadCatalog(directory);
for (const record of records) {
  const { bookletHash, keyHash } = await catalogDocuments(directory, record);
  const expectedBooklet = record.bookletSha256 ?? record.documents?.booklet?.sha256;
  const expectedKey = record.keySha256 ?? record.documents?.key?.sha256;
  if (expectedBooklet && bookletHash !== expectedBooklet || expectedKey && keyHash !== expectedKey) {
    throw new Error('Arquivo divergente do manifesto: ' + record.id);
  }
  const pages = new Set();
  if (record.essayPage) pages.add(record.essayPage);
  for (const question of record.questions) {
    pages.add(question.page);
    if (question.support) pages.add(question.support);
    for (const part of [...(question.context ?? []), ...(question.supportSections ?? []), ...(question.continuation ?? [])]) {
      pages.add(part.page);
    }
  }
  for (const page of pages) {
    const image = await readFile(join(directory, 'pages', record.id, page + '.webp'));
    if (image.toString('ascii', 0, 4) !== 'RIFF' || image.toString('ascii', 8, 12) !== 'WEBP') {
      throw new Error('Página WebP inválida: ' + record.id + '/' + page);
    }
  }
  console.log(record.id + ' · ' + record.meta.count + ' questões · ' + pages.size + ' páginas');
}
console.log(records.length + ' sessões verificadas.');
