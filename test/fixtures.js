function pdf(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, index) => (4 + index * 2) + ' 0 R').join(' ') + '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  ];
  for (const [index, lines] of pages.entries()) {
    const stream = lines.map(({ text, x = 45, y = 740, vector }) => vector ??
      'BT /F1 12 Tf ' + x + ' ' + y + ' Td (' + text.replace(/[()\\]/g, '\\$&') + ') Tj ET').join('\n');
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (5 + index * 2) + ' 0 R >>');
    objects.push('<< /Length ' + Buffer.byteLength(stream, 'latin1') + ' >>\nstream\n' + stream + '\nendstream');
  }
  let file = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(file.length);
    file += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = file.length;
  file += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n';
  file += offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  file += 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(file, 'latin1');
}

export function fixtures(examPlan, keyVersion = 1) {
  const cover = [{ text: 'CADERNO 1' }, { text: 'MATERIAL SINTÉTICO PARA TESTES', y: 700 }];
  const essay = [{ text: 'PROPOSTA DE REDAÇÃO' }, { text: 'Tema: leitura na escola.', y: 700 }];
  const keyPages = [];
  for (let index = 0; index < examPlan.length; index += 42) {
    const entries = examPlan.slice(index, index + 42).map((row, i) => ({ text: row.number + ' ' + (row.language === 'es' ? 'B' : 'A'), y: 705 - i * 16 }));
    keyPages.push(index === 0 ? [{ text: 'CADERNO ' + keyVersion }, ...entries] : entries);
  }
  const questions = examPlan.map(row => [
    { text: 'QUESTÃO ' + row.number },
    { text: row.language === 'es' ? 'Lee el texto.' : 'Leia o texto e observe a figura.', y: 710 },
    { vector: '0.1 0.5 0.3 rg 40 575 80 55 re f' },
    ...[...'ABCDE'].map((letter, index) => ({ text: letter + ') Texto da alternativa ' + letter, y: 540 - index * 20 }))
  ]);
  return { booklet: pdf([cover, essay, ...questions]), key: pdf(keyPages) };
}

export function fixtureForm(documents, version = 'Caderno 1 — Azul') {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    institution: 'Inep', year: '2024', edition: 'Teste sintético', phase: 'Aplicação regular',
    day: '1', duration: '330', version,
    bookletSource: 'https://download.inep.gov.br/caderno-teste.pdf',
    keySource: 'https://download.inep.gov.br/gabarito-teste.pdf'
  })) form.set(key, value);
  form.set('booklet', new Blob([documents.booklet], { type: 'application/pdf' }), 'caderno.pdf');
  form.set('key', new Blob([documents.key], { type: 'application/pdf' }), 'gabarito.pdf');
  return form;
}
