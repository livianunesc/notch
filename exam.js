import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

export const institutions = {
  Inep: { exam: 'ENEM', archive: 'https://www.gov.br/inep/pt-br/areas-de-atuacao/avaliacao-e-exames-educacionais/enem/provas-e-gabaritos' },
  FUVEST: { exam: 'FUVEST', archive: 'https://www.fuvest.br/acervo-vestibular/' },
  Comvest: { exam: 'Unicamp', archive: 'https://www.comvest.unicamp.br/vestibulares-anteriores/' },
  Vunesp: { exam: 'Unesp', archive: 'https://www.vunesp.com.br/' }
};

export function examPlan(meta) {
  if (meta.institution !== 'Inep') {
    const start = meta.questionStart ?? 1;
    return [{ start, end: start + meta.count - 1, area: 'Conhecimentos gerais' }];
  }
  return meta.day === 1
    ? [{ start: 1, end: 45, area: 'Linguagens' }, { start: 46, end: 90, area: 'Ciências Humanas' }]
    : [{ start: 91, end: 135, area: 'Ciências da Natureza' }, { start: 136, end: 180, area: 'Matemática' }];
}

export function expectedQuestions(meta) {
  return examPlan(meta).flatMap(({ start, end, area }) =>
    Array.from({ length: end - start + 1 }, (_, index) => start + index).flatMap(number =>
      (meta.institution === 'Inep' && meta.day === 1 && number <= 5 ? ['en', 'es'] : ['']).map(language =>
        ({ number, language, area, id: language ? number + '-' + language : String(number) }))));
}

export async function extractPdf(file) {
  const { stdout } = await execute('pdftotext', ['-layout', file, '-'], { maxBuffer: 8 * 1024 * 1024, timeout: 20000 });
  return stdout.replace(/\f\s*$/, '').split('\f');
}

export function suggestQuestions(meta, booklet, keyPages) {
  const rows = expectedQuestions(meta);
  const pages = new Map();
  const keys = new Map();
  const essayPage = booklet.findIndex(page => /PROPOSTA DE REDA[CÇ][AÃ]O/i.test(page)) + 1;
  booklet.forEach((page, index) => {
    for (const match of page.matchAll(/\bquest[aã]o\s*(?:n[º°.]\s*)?(\d{1,3})\b/gi)) {
      const list = pages.get(Number(match[1])) ?? [];
      list.push(index + 1);
      pages.set(Number(match[1]), list);
    }
  });
  for (const page of keyPages) {
    for (const line of page.split('\n')) {
      for (const match of line.matchAll(/(?:^\s*|\s{2,})(\d{1,3})\s*(?:[-–:]\s*)?(ANULAD[AO]|[A-E]|\*)(?=\s|$)/gi)) {
        const list = keys.get(Number(match[1])) ?? [];
        list.push(match[2].length > 1 || match[2] === '*' ? 'X' : match[2].toUpperCase());
        keys.set(Number(match[1]), list);
      }
    }
  }
  return {
    essayPage,
    rows: rows.map(row => {
      const index = row.language === 'es' ? 1 : 0;
      const bookletPages = pages.get(row.number) ?? [];
      const answers = keys.get(row.number) ?? [];
      const expected = row.language ? 2 : 1;
      return {
        ...row,
        page: bookletPages.length === expected ? bookletPages[index] : null,
        key: answers.length === expected ? answers[index] : ''
      };
    })
  };
}

export function validateReview(exam, input) {
  const expected = expectedQuestions(exam.meta);
  if (input.confirmed !== true || !Array.isArray(input.rows) || input.rows.length !== expected.length) {
    throw new Error('Confira a versão, a sequência, as alternativas e o gabarito antes de disponibilizar a prova.');
  }
  const rows = expected.map((question, index) => {
    const row = input.rows[index];
    const page = Number(row?.page);
    const support = row?.support ? Number(row.support) : null;
    if (question.id !== row?.id || !Number.isInteger(page) || page < 1 || page > exam.pageCount ||
        (support !== null && (!Number.isInteger(support) || support < 1 || support > exam.pageCount || support === page)) ||
        (typeof row.key !== 'string' || row.key.length !== 1 || !((exam.meta.alternatives || 'ABCDE') + 'X').includes(row.key))) {
      throw new Error('Confira a questão ' + question.id + ': página, apoio e gabarito.');
    }
    return { ...question, page, support, key: row.key, difficulty: 'Sem classificação' };
  });
  const essayPage = Number(input.essayPage);
  if (exam.meta.essay && (!Number.isInteger(essayPage) || essayPage < 1 || essayPage > exam.pageCount)) {
    throw new Error('Informe a página da proposta de redação.');
  }
  return { rows, essayPage: exam.meta.essay ? essayPage : null };
}

export const isDiscursive = row => row.type === 'discursive' || row.type === 'open';

export function report(questions, answers, openAnswers = {}, selfReview = {}) {
  const difficulties = ['Fácil', 'Média', 'Difícil', 'Sem classificação'];
  const empty = () => ({ total: 0, correct: 0, wrong: 0, blank: 0, invalid: 0 });
  const overall = empty();
  const areas = {};
  const difficulty = Object.fromEntries(difficulties.map(label => [label, empty()]));
  const discursive = questions.filter(isDiscursive).map(question => ({
    ...question, answer: openAnswers[question.id] ?? '', selfAssessment: selfReview[question.id] ?? ''
  }));
  const review = questions.filter(question => !isDiscursive(question)).map(question => {
    const answer = answers[question.id] ?? null;
    const result = question.key === 'X' ? 'invalid' : !answer ? 'blank' : answer === question.key ? 'correct' : 'wrong';
    areas[question.area] ??= empty();
    for (const stat of [overall, areas[question.area], difficulty[question.difficulty] ?? difficulty['Sem classificação']]) {
      stat[result]++;
      if (result !== 'invalid') stat.total++;
    }
    return { ...question, answer, result };
  });
  return { overall, areas, difficulty, review, discursive };
}

export async function extractLayout(file) {
  const { stdout } = await execute('pdftotext', ['-bbox-layout', file, '-'], { maxBuffer: 32 * 1024 * 1024, timeout: 25000 });
  const plain = value => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity) => {
    if (entity[0] === '#') {
      const number = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return Number.isInteger(number) && number <= 0x10ffff ? String.fromCodePoint(number) : '';
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity] ?? '';
  });
  return [...stdout.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)].map(([, width, height, content]) => ({
    width: Number(width), height: Number(height),
    lines: [...content.matchAll(/<line xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([\s\S]*?)<\/line>/g)]
      .map(([, x, y, right, bottom, line]) => ({
        x: Number(x), y: Number(y), right: Number(right), bottom: Number(bottom),
        text: [...line.matchAll(/<word[^>]*>([\s\S]*?)<\/word>/g)].map(([, text]) => plain(text)).join(' ')
      }))
  }));
}

export function questionLayout(layout, rows, alternatives = 'ABCDE') {
  if (!layout?.lines.length) return {};
  const { width, height, lines } = layout;
  const headings = lines.flatMap(line => {
    const match = line.text.match(/^\s*quest[aã]o\s*(?:n[º°.]\s*)?(\d{1,3})\b/i);
    return match ? [{ ...line, number: Number(match[1]) }] : [];
  });
  const regions = new Map();
  for (const row of rows) {
    const matching = headings.filter(item => item.number === row.number).sort((a, b) => a.x - b.x || a.y - b.y);
    const appearsTwice = rows.filter(other => other.number === row.number).length === 2;
    if (matching.length !== (appearsTwice ? 2 : 1)) continue;
    const heading = matching[appearsTwice && row.language === 'es' ? 1 : 0];
    const isTwoColumn = headings.some(item => Math.abs(item.x - heading.x) > width * .37);
    const left = isTwoColumn && heading.x > width * .45 ? width * .49 : 0;
    const right = isTwoColumn && left === 0 ? width * .51 : width;
    const sameColumn = headings.filter(item => item.x >= left && item.x < right && item !== heading);
    const before = sameColumn.some(item => item.y < heading.y);
    const next = Math.min(height, ...sameColumn.filter(item => item.y > heading.y).map(item => item.y));
    const y = before ? Math.max(0, heading.y - 6) : 0;
    const sectionLines = lines.filter(line => line.x >= left && line.x < right && line.y > heading.y && line.y < next)
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const options = {};
    const statement = [];
    let letter = '';
    let unsafe = false;
    for (const line of sectionLines) {
      const match = line.text.match(/^\s*\(?([A-E])\s*[).:\-]\s+(.+)$/);
      if (match) {
        if (match[1] !== alternatives[Object.keys(options).length]) unsafe = true;
        letter = match[1];
        options[letter] = match[2];
      } else if (letter) {
        options[letter] += ' ' + line.text;
      } else {
        statement.push(line.text);
      }
    }
    regions.set(row.id, {
      crop: { x: left / width, y: y / height, width: (right - left) / width, height: (next - y) / height, ratio: (right - left) / (next - y) },
      text: statement.join('\n'),
      options: !unsafe && Object.keys(options).join('') === alternatives ? options : undefined
    });
  }
  return Object.fromEntries(regions);
}
