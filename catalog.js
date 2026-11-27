import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expectedQuestions, validateReview } from './exam.js';

export const officialOwner = '@official';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function readPdf(directory, file) {
  if (!/^(?:[\w-]+\/)*[\w-]+\.pdf$/.test(file)) throw new Error('Nome inválido de PDF no catálogo.');
  const bytes = await readFile(join(directory, file));
  if (bytes.toString('ascii', 0, 5) !== '%PDF-') throw new Error('PDF inválido no catálogo: ' + file);
  return bytes;
}

export async function seedCatalog(db, directory) {
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  if (!Array.isArray(manifest) || !manifest.length) throw new Error('O catálogo oficial está vazio.');
  const exists = db.prepare('SELECT 1 AS ok FROM exams WHERE id=? AND owner=?');
  const insert = db.prepare(`INSERT INTO exams
    (id,owner,identity,meta,status,booklet,answer_key,booklet_hash,key_hash,page_count,essay_page,questions)
    VALUES (?,?,?,?,'published',?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`);

  for (const record of manifest) {
    const { id, meta, pageCount = 0, essayPage = null, questions } = record;
    if (!/^enem-\d{4}-dia-[12](?:-[\w-]+)?$/.test(id) ||
        meta.institution !== 'Inep' || meta.exam !== 'ENEM' || meta.count !== 90 ||
        ![1, 2].includes(meta.day) || !Number.isSafeInteger(meta.duration) || meta.duration < 30) {
      throw new Error('Identificação inválida no catálogo: ' + id);
    }
    if (exists.get(id, officialOwner)) continue;
    const expected = expectedQuestions(meta);
    if (questions.length !== expected.length || expected.some((question, index) => {
      const row = questions[index];
      return question.id !== row.id || question.number !== row.number || question.language !== row.language ||
        question.area !== row.area || !/^[A-EX]$/.test(row.key) || row.difficulty !== 'Sem classificação';
    })) throw new Error('Sequência ou gabarito inválido no catálogo: ' + id);

    validateReview({ meta, pageCount }, { rows: questions, essayPage, confirmed: true });
    const [booklet, key] = await Promise.all([readPdf(directory, record.booklet), readPdf(directory, record.key)]);
    insert.run(id, officialOwner, id, JSON.stringify(meta), booklet, key, hash(booklet), hash(key),
      pageCount, essayPage, JSON.stringify(questions));
  }
}
