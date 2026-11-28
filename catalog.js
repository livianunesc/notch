import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expectedQuestions, institutions, isDiscursive } from './exam.js';

export const officialOwner = '@official';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const supplemental = ['fuvest-comvest.json', 'vunesp.json'];
const formats = ['objective', 'mixed', 'discursive'];

export function keyVersion(questions, pdfHash) {
  return hash(JSON.stringify([pdfHash, questions.map(({ id, key, type, expectedAnswer, criteria }) =>
    [id, key, type, expectedAnswer, criteria])]));
}

async function readPdf(directory, file) {
  if (typeof file !== 'string' || !/^(?:[\w-]+\/)*[\w-]+\.pdf$/.test(file)) {
    throw new Error('Nome inválido de PDF no catálogo: ' + file);
  }
  const bytes = await readFile(join(directory, file));
  if (bytes.toString('ascii', 0, 5) !== '%PDF-') throw new Error('PDF inválido no catálogo: ' + file);
  return bytes;
}

function validateRecord(record) {
  const { id, meta, pageCount, essayPage, questions } = record;
  const validPage = page => Number.isInteger(page) && page >= 1 && page <= pageCount;
  const validCrop = crop => crop == null || (crop.x >= 0 && crop.y >= 0 &&
    crop.width > 0 && crop.height > 0 && crop.x + crop.width <= 1.001 &&
    crop.y + crop.height <= 1.001 && Number.isFinite(crop.ratio) && crop.ratio > 0);
  const extraPages = row => [...(row.context ?? []), ...(row.supportSections ?? []), ...(row.continuation ?? [])];
  const fail = message => { throw new Error(message + ' no catálogo: ' + id); };
  if (!/^[a-z]+-\d{4}-[\w-]+$/.test(id) || !Object.hasOwn(institutions, meta?.institution) ||
      !Number.isInteger(meta.year) || meta.year < 1998 ||
      !Number.isSafeInteger(meta.count) || meta.count < 1 || meta.count > 200 ||
      !Number.isSafeInteger(meta.duration) || meta.duration < 15 || meta.duration > 720 ||
      !Number.isSafeInteger(pageCount) || pageCount < 1 || !Array.isArray(questions) ||
      (meta.essay && !validPage(essayPage)) || !meta.bookletSource?.startsWith('https://')) {
    fail('Identificação ou metadados inválidos');
  }
  const expected = meta.institution === 'Inep' ? expectedQuestions(meta) : null;
  if (expected ? questions.length !== expected.length || expected.some((row, index) =>
    ['id', 'number', 'language', 'area'].some(field => row[field] !== questions[index]?.[field]))
    : questions.length !== meta.count || new Set(questions.map(row => row.id)).size !== meta.count) {
    fail('Sequência ou quantidade inválida');
  }
  const letters = meta.alternatives ?? 'ABCDE';
  for (const row of questions) {
    if (typeof row.id !== 'string' || !/^\w[\w-]*$/.test(row.id) ||
        !Number.isInteger(row.number) || row.number < 1 || !row.area || typeof row.language !== 'string' ||
        !validPage(row.page) || !validCrop(row.crop) || (row.support != null && !validPage(row.support)) ||
        extraPages(row).some(part => !validPage(part.page) || !validCrop(part.crop))) fail('Questão inválida');
    if (isDiscursive(row) ? row.key != null :
      typeof row.key !== 'string' || row.key.length !== 1 || !(letters + 'X').includes(row.key)) {
      fail('Gabarito inválido na questão ' + row.id);
    }
  }
  const objective = questions.filter(row => !isDiscursive(row)).length;
  const format = !objective ? 'discursive' : objective < questions.length || meta.essay ? 'mixed' : 'objective';
  if (meta.format && (!formats.includes(meta.format) || meta.format !== format)) fail('Formato incompatível');
  if (objective && (!record.key || !meta.keySource?.startsWith('https://'))) fail('Gabarito oficial ausente');
  return { ...record, meta: { ...meta, format, canonicalId: meta.canonicalId ??
    [meta.institution, meta.year, meta.edition ?? '', meta.phase, meta.day].join(':').toLowerCase() } };
}

export async function loadCatalog(directory) {
  const manifests = await Promise.all(['manifest.json', ...supplemental].map(async (file, index) => {
    try {
      const records = JSON.parse(await readFile(join(directory, file), 'utf8'));
      if (!Array.isArray(records) || (!index && !records.length)) throw new Error('Manifesto vazio ou inválido: ' + file);
      return records;
    } catch (error) {
      if (index && error.code === 'ENOENT') return [];
      throw error;
    }
  }));
  let subjects = {};
  try { subjects = JSON.parse(await readFile(join(directory, 'subjects.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const seen = new Set();
  const records = manifests.flat().map(raw => {
    if (seen.has(raw.id)) throw new Error('Sessão duplicada no catálogo: ' + raw.id);
    seen.add(raw.id);
    const record = validateRecord(raw);
    const labels = Object.entries(subjects[raw.id] ?? {});
    for (const [id, classification] of labels) {
      const row = record.questions.find(question => question.id === id);
      if (!row || !Array.isArray(classification) || classification.some(value => typeof value !== 'string' || !value)) {
        throw new Error('Classificação editorial inválida: ' + raw.id + '/' + id);
      }
      const [subject, topic, ...tags] = classification;
      Object.assign(row, { subject, topic, tags });
    }
    return record;
  });
  for (const id of Object.keys(subjects)) if (!seen.has(id)) throw new Error('Classificação sem prova: ' + id);
  return records;
}

export async function catalogDocuments(directory, record) {
  const [booklet, key] = await Promise.all([
    readPdf(directory, record.booklet),
    record.key ? readPdf(directory, record.key) : Buffer.alloc(0)
  ]);
  return { booklet, key, bookletHash: hash(booklet), keyHash: hash(key) };
}

export async function seedCatalog(db, directory) {
  const manifest = await loadCatalog(directory);
  db.exec(`
    CREATE TABLE IF NOT EXISTS exam_key_versions (
      exam_id TEXT NOT NULL, version TEXT NOT NULL, recorded_at INTEGER NOT NULL,
      keys_json TEXT NOT NULL, PRIMARY KEY(exam_id,version)
    );
  `);
  const existing = db.prepare('SELECT meta,questions,booklet_hash,key_hash FROM exams WHERE id=? AND owner=?');
  const insert = db.prepare(`INSERT INTO exams
    (id,owner,identity,meta,status,booklet,answer_key,booklet_hash,key_hash,page_count,essay_page,questions)
    VALUES (?,?,?,?,'published',?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET meta=excluded.meta,booklet=excluded.booklet,answer_key=excluded.answer_key,
      booklet_hash=excluded.booklet_hash,key_hash=excluded.key_hash,page_count=excluded.page_count,
      essay_page=excluded.essay_page,questions=excluded.questions WHERE exams.owner=excluded.owner`);
  const saveVersion = db.prepare('INSERT OR IGNORE INTO exam_key_versions VALUES(?,?,?,?)');
  const store = (id, questions, pdfHash) => saveVersion.run(id, keyVersion(questions, pdfHash),
    Date.now(), JSON.stringify(questions.map(({ id: question, key }) => [question, key])));
  for (const record of manifest) {
    const { id, meta, pageCount, essayPage = null, questions } = record;
    const { booklet, key, bookletHash, keyHash } = await catalogDocuments(directory, record);
    const prior = existing.get(id, officialOwner);
    const metadata = JSON.stringify({ ...meta, keyLabel: meta.keyVersion, keyVersion: keyVersion(questions, keyHash) });
    const rows = JSON.stringify(questions);
    if (prior?.meta === metadata && prior.questions === rows && prior.booklet_hash === bookletHash && prior.key_hash === keyHash) {
      continue;
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (prior) store(id, JSON.parse(prior.questions), prior.key_hash);
      store(id, questions, keyHash);
      insert.run(id, officialOwner, id, metadata, booklet, key, bookletHash, keyHash, pageCount, essayPage, rows);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}
