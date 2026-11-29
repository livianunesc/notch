import { clockDisplay } from './clock.js';

const records = new Map();
const fields = ['paper', 'strokes', 'highlights', 'textHighlights', 'eliminated', 'guess', 'note'];
const empty = () => ({ paper: 'plain', strokes: [], highlights: {}, textHighlights: {}, eliminated: [], guess: false, note: '' });
const normalize = state => ({ ...empty(), ...state });
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const pathFor = (attempt, question) => '/api/attempts/' + encodeURIComponent(attempt.id) + '/annotations/' + encodeURIComponent(question);
const duration = ms => clockDisplay(Math.floor(Math.max(0, ms ?? 0) / 1000));
let detachStudio;

export function closeAttemptStudio() {
  detachStudio?.();
  detachStudio = undefined;
}

function store(record) {
  try {
    if (same(record.state, record.base) && !record.conflict) localStorage.removeItem(record.storageKey);
    else localStorage.setItem(record.storageKey, JSON.stringify({
      revision: record.revision, base: record.base, state: record.state, conflict: record.conflict
    }));
    return true;
  } catch { return false; }
}

function emit(record, message) {
  record.message = message;
  record.listener?.();
}

function update(record, changes) {
  if (record.readonly || record.conflict) return;
  record.state = { ...record.state, ...changes };
  record.backup = store(record);
  emit(record, record.backup ? 'Anotação no navegador · enviando…' : 'Anotação nesta aba · enviando…');
  clearTimeout(record.timer);
  record.timer = setTimeout(() => void synchronizeRecord(record), 320);
}

function finishSync(record, incoming) {
  const remote = normalize(incoming.state);
  const merged = { ...remote };
  let conflict = record.conflict;
  for (const field of fields) {
    if (same(record.state[field], record.base[field])) continue;
    if (!same(record.state[field], remote[field]) && !same(record.base[field], remote[field])) conflict = true;
    merged[field] = record.state[field];
  }
  record.conflict = conflict;
  record.revision = incoming.revision;
  record.base = remote;
  record.state = merged;
  record.checked = true;
  record.backup = store(record);
}

async function synchronizeRecord(record) {
  if (record.inflight) return record.inflight;
  if (record.readonly || record.conflict) return;
  if (!navigator.onLine) {
    if (!same(record.state, record.base)) emit(record, record.backup ?
      'Sem conexão · anotação no navegador' : 'Sem conexão · anotação somente nesta aba');
    return;
  }
  record.inflight = (async () => {
    try {
      if (!record.checked) {
        finishSync(record, await record.api(record.url));
        if (record.conflict) return;
      }
      while (!record.readonly && !same(record.base, record.state)) {
        const sent = record.state;
        if (record.conflict) return;
        const saved = await record.api(record.url, 'PATCH', { revision: record.revision, state: sent });
        record.revision = saved.revision;
        record.base = normalize(saved.state);
        if (record.state === sent) record.state = record.base;
        record.backup = store(record);
      }
      emit(record, 'Anotação salva');
    } catch (error) {
      if (error.status === 409) {
        try { finishSync(record, await record.api(record.url)); }
        catch { record.checked = false; }
      }
      if (!record.conflict) {
        const local = record.backup ? 'Rascunho neste navegador.' : 'Rascunho somente nesta aba.';
        emit(record, !navigator.onLine || error instanceof TypeError ?
          'Sem conexão · ' + local : 'Anotação não sincronizada. ' + local);
      }
    } finally {
      if (record.conflict) emit(record, 'Há outra versão desta anotação no servidor.');
      record.inflight = null;
    }
  })();
  return record.inflight;
}

function getRecord(attempt, question, api) {
  const key = 'notch:annotation:' + attempt.scope + ':' + attempt.id + ':' + question;
  if (records.has(key)) {
    const record = records.get(key);
    record.readonly = attempt.finished !== null;
    return record;
  }
  const record = { attemptId: attempt.id, storageKey: key, api, url: pathFor(attempt, question),
    base: empty(), state: empty(), revision: 0, checked: false, backup: true, conflict: false,
    controls: { open: false, layout: 43, active: '', scratchTool: 'pen', pdfTool: 'pen' },
    redo: [], message: 'Carregando anotações…', readonly: attempt.finished !== null };
  try {
    const previous = JSON.parse(localStorage.getItem(key));
    if (previous?.state && previous?.base) {
      record.revision = previous.revision;
      record.base = normalize(previous.base);
      record.state = normalize(previous.state);
      record.conflict = Boolean(previous.conflict);
      record.message = 'Rascunho neste navegador';
    }
  } catch { record.backup = false; }
  records.set(key, record);
  return record;
}

export async function flushAttemptStudio(attempt) {
  if (!attempt) return 0;
  const pending = [...records.values()].filter(record => record.attemptId === attempt.id && !same(record.state, record.base));
  await Promise.all(pending.map(record => {
    clearTimeout(record.timer);
    return synchronizeRecord(record);
  }));
  return pending.filter(record => !same(record.state, record.base)).length;
}

window.addEventListener('online', () => {
  for (const record of records.values()) void synchronizeRecord(record);
});
window.addEventListener('beforeunload', event => {
  if (![...records.values()].some(record => !record.readonly && !record.backup && !same(record.state, record.base))) return;
  event.preventDefault();
  event.returnValue = '';
});

function action(label, attributes = '') {
  return `<button type="button" class="button secondary studio-small" ${attributes}>${label}</button>`;
}

function canvasLayer(canvas, strokes, faded = false) {
  const bounds = canvas.getBoundingClientRect();
  if (bounds.width < 1 || bounds.height < 1) return;
  const scale = Math.min(devicePixelRatio || 1, 2);
  const width = Math.round(bounds.width * scale);
  const height = Math.round(bounds.height * scale);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, bounds.width, bounds.height);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const stroke of strokes) {
    const point = stroke.points;
    if (!point?.length) continue;
    context.beginPath();
    context.globalAlpha = stroke.tool === 'eraser' ? 1 : faded ? .43 : 1;
    context.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
    context.strokeStyle = stroke.color;
    context.lineWidth = Math.max(1, stroke.width * bounds.width);
    context.moveTo(point[0] * bounds.width, point[1] * bounds.height);
    if (point.length === 2) context.lineTo(point[0] * bounds.width + .1, point[1] * bounds.height);
    else for (let index = 2; index < point.length; index += 2) context.lineTo(point[index] * bounds.width, point[index + 1] * bounds.height);
    context.stroke();
  }
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
}

function inkPoint(event, canvas) {
  const bounds = canvas.getBoundingClientRect();
  const fraction = value => Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;
  return [fraction((event.clientX - bounds.left) / bounds.width), fraction((event.clientY - bounds.top) / bounds.height)];
}

function paragraphContent(paragraph, text, highlights) {
  const ranges = highlights.map(({ start, end }) => [Math.max(0, start), Math.min(text.length, end)])
    .filter(([start, end]) => end > start).sort(([a], [b]) => a - b);
  const union = [];
  for (const range of ranges) {
    const last = union.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else union.push(range);
  }
  const fragment = document.createDocumentFragment();
  let position = 0;
  for (const [start, end] of union) {
    fragment.append(document.createTextNode(text.slice(position, start)));
    const mark = document.createElement('mark');
    mark.className = 'studio-text-mark';
    mark.textContent = text.slice(start, end);
    fragment.append(mark);
    position = end;
  }
  fragment.append(document.createTextNode(text.slice(position)));
  paragraph.replaceChildren(fragment);
}

function textSelection(paragraphs) {
  const selection = getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const index = paragraphs.findIndex(item => item && item.node.contains(range.startContainer) && item.node.contains(range.endContainer));
  if (index < 0) return null;
  const before = range.cloneRange();
  before.selectNodeContents(paragraphs[index].node);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { index, start, end: start + range.toString().length };
}

function attachPdfLayers(reader, className) {
  return [...reader.querySelectorAll('figure.pdf-page')].map(figure => {
    const anchor = figure.querySelector(':scope > a');
    if (!anchor) return null;
    anchor.classList.add('studio-pdf-surface');
    const canvas = document.createElement('canvas');
    canvas.className = className;
    canvas.setAttribute('aria-hidden', 'true');
    anchor.append(canvas);
    return canvas;
  });
}

export function mountAttemptStudio(panel, { attempt, row, api, blocked }) {
  closeAttemptStudio();
  const reader = panel.querySelector('.studio-reader');
  if (!reader) return;
  const record = getRecord(attempt, row.id, api);
  const abort = new AbortController();
  const add = (element, type, handler) => element?.addEventListener(type, handler, { signal: abort.signal });
  const layout = document.createElement('div');
  layout.className = 'studio-layout';
  reader.before(layout);
  layout.append(reader);
  const tools = document.createElement('details');
  tools.className = 'studio-tools';
  tools.open = record.controls.open || Boolean(record.controls.active);
  tools.innerHTML = `<summary>Ferramentas da questão</summary>
    <div class="studio-tool-row">
      ${action('Folha de rascunho', 'data-studio="scratch" aria-expanded="false"')}
      ${action('Grifar trecho', 'data-studio="text" title="Selecione um trecho do texto extraído"')}
      ${action('Grifar PDF', 'data-studio="pdf" aria-pressed="false"')}
      ${action('Desfazer grifo', 'data-studio="undo-highlight"')}
      ${attempt.mode === 'free' ? action('Sinalizar chute', 'data-studio="guess" aria-pressed="false"') : ''}
      <details class="studio-notes"><summary>Nota digitada</summary><label>Anotação privada<textarea maxlength="2000" rows="3" data-studio="notes"></textarea></label></details>
      <details class="studio-report"><summary>Reportar erro neste item</summary>
        <form><label>Tipo de erro<select name="reason">
          <option value="enunciado">Enunciado</option><option value="imagem">Imagem ou recorte</option>
          <option value="alternativas">Alternativas</option><option value="gabarito">Gabarito</option>
          <option value="classificacao">Classificação da questão</option><option value="outro">Outro</option>
        </select></label><label>Detalhes (opcional)<textarea name="note" maxlength="800" rows="2"></textarea></label>
        <button type="submit" class="button secondary studio-small">Enviar relato</button><p class="studio-inline-status" aria-live="polite"></p></form>
      </details>
    </div>
    <div class="studio-pdf-control" hidden>${action('Marca-texto', 'data-studio="pdf-pen" aria-pressed="true"')}${action('Borracha do PDF', 'data-studio="pdf-eraser" aria-pressed="false"')}
      <label>Cor do grifo<input name="marker-color" type="color" value="#FFD34E"></label>
      <p>Arraste sobre o enunciado. Ao sair do modo de grifo, o PDF volta a abrir ao clicar.</p>
    </div>`;
  layout.before(tools);
  const status = document.createElement('p');
  status.className = 'studio-save';
  status.setAttribute('role', 'status');
  layout.before(status);
  const conflict = document.createElement('div');
  conflict.className = 'studio-conflict';
  conflict.hidden = true;
  conflict.innerHTML = `<p>A versão salva e o rascunho são diferentes.</p><div class="actions">
    ${action('Manter este rascunho', 'data-resolve="local"')}${action('Usar versão do servidor', 'data-resolve="server"')}</div>`;
  layout.before(conflict);
  const sheet = document.createElement('aside');
  sheet.className = 'studio-sheet';
  sheet.hidden = true;
  sheet.innerHTML = `<div class="studio-sheet-head"><h3>Minha folha</h3>${action('Voltar à questão', 'data-studio="back"')}</div>
    <div class="studio-pencil-row">
      ${action('Caneta', 'data-studio="scratch-pen" aria-pressed="true"')}${action('Borracha', 'data-studio="scratch-eraser" aria-pressed="false"')}
      <label>Cor <input name="pen-color" type="color" value="#172344"></label>
      <label>Traço <select name="pen-width"><option value="2">Fino</option><option value="4" selected>Médio</option><option value="7">Grosso</option></select></label>
      ${action('Desfazer', 'data-studio="undo"')}${action('Refazer', 'data-studio="redo"')}
      <label>Papel <select name="paper"><option value="plain">Branco</option><option value="grid">Quadriculado</option></select></label>
    </div>
    <label class="studio-width">Largura da folha<input type="range" min="32" max="58" value="${record.controls.layout}"></label>
    <canvas class="studio-canvas" aria-label="Folha de rascunho. Use Nota digitada como alternativa." role="img"></canvas>`;
  layout.append(sheet);
  const show = name => panel.querySelector('[data-studio="' + name + '"]');
  const note = show('notes');
  const scratch = sheet.querySelector('.studio-canvas');
  const pdf = attachPdfLayers(reader, 'studio-highlight-canvas');
  const paragraphs = [...reader.querySelectorAll('figure.pdf-page')].map(figure => {
    const node = figure.querySelector('details .essay-text');
    return node ? { node, text: node.textContent, rendered: '' } : null;
  });
  const options = [...reader.querySelectorAll('label.option')].map(label => {
    const input = label.querySelector('input[name="answer"]');
    if (!input) return null;
    const wrapper = document.createElement('div');
    wrapper.className = 'studio-option';
    label.before(wrapper);
    wrapper.append(label);
    const strike = document.createElement('button');
    strike.className = 'button secondary studio-small studio-eliminate';
    strike.type = 'button';
    strike.textContent = 'Riscar';
    wrapper.append(strike);
    add(strike, 'click', () => {
      const set = new Set(record.state.eliminated);
      if (set.has(input.value)) set.delete(input.value);
      else set.add(input.value);
      update(record, { eliminated: [...set] });
    });
    return { wrapper, input, strike };
  }).filter(Boolean);
  if (options.length && options.some(({ wrapper }) => !wrapper.querySelector('label > span:last-child')?.textContent.trim())) {
    const hint = document.createElement('p');
    hint.className = 'muted studio-option-hint';
    hint.textContent = 'As alternativas sem texto extraído aparecem com as letras correspondentes no caderno acima. Use o link do PDF para ampliar.';
    reader.querySelector('.answers').before(hint);
  }
  let drawing = null;
  let frame = null;
  let returnScroll = null;
  let selectedText = null;
  let paragraphState = record.state.textHighlights;
  const mobile = matchMedia('(max-width: 880px)');

  function paint(canvas) {
    const index = pdf.indexOf(canvas);
    const lines = canvas === scratch ? record.state.strokes : record.state.highlights[index] ?? [];
    canvasLayer(canvas, drawing?.canvas === canvas ? [...lines, drawing.stroke] : lines, canvas !== scratch);
  }
  function paintAll() {
    paint(scratch);
    for (const canvas of pdf) if (canvas) paint(canvas);
  }
  function displayState() {
    const disabled = blocked || record.readonly || record.conflict;
    status.textContent = record.message.startsWith('Anotação salva') && same(record.state, empty()) ? '' : record.message;
    conflict.hidden = !record.conflict;
    if (note.value !== record.state.note) note.value = record.state.note;
    note.disabled = disabled;
    scratch.dataset.paper = record.state.paper;
    sheet.querySelector('[name="paper"]').value = record.state.paper;
    show('guess')?.setAttribute('aria-pressed', String(record.state.guess));
    for (const { wrapper, input, strike } of options) {
      const crossed = record.state.eliminated.includes(input.value);
      strike.disabled = disabled;
      strike.setAttribute('aria-pressed', String(crossed));
      strike.setAttribute('aria-label', (crossed ? 'Restaurar' : 'Riscar') + ' alternativa ' + input.value);
      strike.textContent = crossed ? 'Restaurar' : 'Riscar';
      wrapper.classList.toggle('studio-crossed', crossed);
    }
    const writable = [show('text'), show('pdf'), show('undo-highlight'), show('guess'), sheet.querySelector('[name="paper"]')];
    for (const control of writable) if (control) control.disabled = disabled;
    show('undo').disabled = disabled || !record.state.strokes.length;
    show('redo').disabled = disabled || !record.redo.length;
    if (disabled && record.controls.active === 'pdf') record.controls.active = '';
    for (let index = 0; index < paragraphs.length; index++) {
      const item = paragraphs[index];
      if (!item) continue;
      const list = record.state.textHighlights[index] ?? [];
      const encoded = JSON.stringify(list);
      if (encoded === item.rendered) continue;
      paragraphContent(item.node, item.text, list);
      item.rendered = encoded;
    }
    paragraphState = record.state.textHighlights;
    displayMode();
    paintAll();
  }
  function displayMode() {
    const isScratch = record.controls.active === 'scratch';
    const isPdf = record.controls.active === 'pdf';
    sheet.hidden = !isScratch;
    reader.hidden = isScratch && mobile.matches;
    layout.classList.toggle('studio-side-by-side', isScratch && !mobile.matches);
    panel.classList.toggle('studio-pdf-on', isPdf);
    layout.style.setProperty('--studio-sheet-width', record.controls.layout + '%');
    tools.querySelector('.studio-pdf-control').hidden = !isPdf;
    show('scratch').setAttribute('aria-expanded', String(isScratch));
    show('pdf').setAttribute('aria-pressed', String(isPdf));
    show('pdf-pen').setAttribute('aria-pressed', String(record.controls.pdfTool === 'pen'));
    show('pdf-eraser').setAttribute('aria-pressed', String(record.controls.pdfTool === 'eraser'));
    show('scratch-pen').setAttribute('aria-pressed', String(record.controls.scratchTool === 'pen'));
    show('scratch-eraser').setAttribute('aria-pressed', String(record.controls.scratchTool === 'eraser'));
    if (isScratch) requestAnimationFrame(() => paint(scratch));
  }
  function changeMode(next) {
    record.controls.active = record.controls.active === next ? '' : next;
    if (mobile.matches && record.controls.active === 'scratch') {
      returnScroll = window.scrollY;
      sheet.querySelector('.studio-sheet-head').scrollIntoView({ block: 'nearest' });
    } else if (returnScroll !== null) {
      requestAnimationFrame(() => window.scrollTo(0, returnScroll));
      returnScroll = null;
    }
    displayMode();
  }

  add(tools, 'toggle', () => { record.controls.open = tools.open; });
  add(show('scratch'), 'click', () => changeMode('scratch'));
  add(show('back'), 'click', () => {
    changeMode('scratch');
    show('scratch').focus({ preventScroll: true });
  });
  add(show('pdf'), 'click', () => changeMode('pdf'));
  add(show('notes'), 'input', () => update(record, { note: note.value }));
  add(show('guess'), 'click', () => update(record, { guess: !record.state.guess }));
  add(sheet.querySelector('[name="paper"]'), 'change', event => update(record, { paper: event.target.value }));
  add(sheet.querySelector('input[type="range"]'), 'input', event => {
    record.controls.layout = Number(event.target.value);
    displayMode();
  });
  add(mobile, 'change', displayMode);

  for (const [name, tool, field] of [['pdf-pen', 'pen', 'pdfTool'], ['pdf-eraser', 'eraser', 'pdfTool'],
    ['scratch-pen', 'pen', 'scratchTool'], ['scratch-eraser', 'eraser', 'scratchTool']]) {
    add(show(name), 'click', () => {
      record.controls[field] = tool;
      displayMode();
    });
  }
  add(show('undo'), 'click', () => {
    const removed = record.state.strokes.at(-1);
    if (!removed) return;
    record.redo.push(removed);
    update(record, { strokes: record.state.strokes.slice(0, -1) });
  });
  add(show('redo'), 'click', () => {
    const stroke = record.redo.pop();
    if (stroke) update(record, { strokes: [...record.state.strokes, stroke] });
  });
  add(document, 'selectionchange', () => { selectedText = textSelection(paragraphs) ?? selectedText; });
  add(show('text'), 'pointerdown', event => {
    const selected = textSelection(paragraphs);
    if (selected) {
      selectedText = selected;
      if (event.pointerType === 'mouse') event.preventDefault();
    }
  });
  add(show('text'), 'click', () => {
    const selected = textSelection(paragraphs) ?? selectedText;
    if (!selected) {
      emit(record, 'Abra “Texto extraído da página”, selecione um trecho e toque em Grifar trecho.');
      return;
    }
    const ranges = paragraphState[selected.index] ?? [];
    if (ranges.length >= 80) {
      emit(record, 'Limite de grifos neste trecho. Desfaça um grifo para continuar.');
      return;
    }
    const range = { start: selected.start, end: selected.end };
    record.lastHighlight = { type: 'textHighlights', index: selected.index };
    update(record, { textHighlights: { ...paragraphState, [selected.index]: [...ranges, range] } });
    getSelection()?.removeAllRanges();
    selectedText = null;
  });
  add(show('undo-highlight'), 'click', () => {
    const fallback = fields.slice(2, 4).reverse().flatMap(type =>
      Object.keys(record.state[type]).filter(key => record.state[type][key].length).map(index => ({ type, index }))).at(-1);
    const latest = record.lastHighlight ?? fallback;
    if (!latest || !record.state[latest.type][latest.index]?.length) return;
    const layer = record.state[latest.type];
    update(record, { [latest.type]: { ...layer, [latest.index]: layer[latest.index].slice(0, -1) } });
    if (!record.state[latest.type][latest.index].length) record.lastHighlight = null;
  });

  for (const canvas of [scratch, ...pdf].filter(Boolean)) {
    const index = pdf.indexOf(canvas);
    const isScratch = canvas === scratch;
    add(canvas, 'pointerdown', event => {
      if (drawing || blocked || record.conflict || record.readonly || event.button !== 0 ||
          record.controls.active !== (isScratch ? 'scratch' : 'pdf')) return;
      const lines = isScratch ? record.state.strokes : record.state.highlights[index] ?? [];
      if (lines.length >= 100) {
        emit(record, 'A folha atingiu o limite de traços. Desfaça um traço para continuar.');
        return;
      }
      const tool = isScratch ? record.controls.scratchTool : record.controls.pdfTool;
      const color = isScratch ? sheet.querySelector('[name="pen-color"]').value : tools.querySelector('[name="marker-color"]').value;
      const pixels = tool === 'eraser' ? 25 : isScratch ? Number(sheet.querySelector('[name="pen-width"]').value) : 19;
      const width = Math.min(.1, Math.max(.001, Math.round(pixels / canvas.getBoundingClientRect().width * 10_000) / 10_000));
      drawing = { canvas, pointer: event.pointerId, stroke: { tool, color, width, points: inkPoint(event, canvas) } };
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
      paint(canvas);
    });
    add(canvas, 'pointermove', event => {
      if (drawing?.canvas !== canvas || drawing.pointer !== event.pointerId) return;
      const points = drawing.stroke.points;
      const [x, y] = inkPoint(event, canvas);
      if (points.length >= 600 || Math.hypot(points.at(-2) - x, points.at(-1) - y) < .0012) return;
      points.push(x, y);
      if (frame === null) frame = requestAnimationFrame(() => { frame = null; paint(canvas); });
    });
    add(canvas, 'pointerup', event => {
      if (drawing?.canvas !== canvas || drawing.pointer !== event.pointerId) return;
      const stroke = drawing.stroke;
      drawing = null;
      if (isScratch) {
        record.redo = [];
        update(record, { strokes: [...record.state.strokes, stroke] });
      } else {
        record.lastHighlight = { type: 'highlights', index };
        update(record, { highlights: { ...record.state.highlights, [index]: [...(record.state.highlights[index] ?? []), stroke] } });
      }
    });
    add(canvas, 'pointercancel', event => {
      if (drawing?.pointer !== event.pointerId) return;
      drawing = null;
      paint(canvas);
    });
    if (!isScratch) add(canvas.parentElement, 'click', event => {
      if (record.controls.active === 'pdf') event.preventDefault();
    });
  }
  for (const button of conflict.querySelectorAll('button')) add(button, 'click', () => {
    if (button.dataset.resolve === 'server') record.state = record.base;
    record.conflict = false;
    record.backup = store(record);
    emit(record, 'Versão escolhida · sincronizando…');
    void synchronizeRecord(record);
  });

  const report = tools.querySelector('.studio-report form');
  add(report, 'submit', async event => {
    event.preventDefault();
    const button = report.querySelector('button');
    const output = report.querySelector('.studio-inline-status');
    button.disabled = true;
    try {
      await api('/api/attempts/' + encodeURIComponent(attempt.id) + '/report-item', 'POST', {
        questionId: row.id, reason: report.elements.reason.value, note: report.elements.note.value
      });
      report.reset();
      output.textContent = 'Relato registrado.';
    } catch (error) { output.textContent = error.message; }
    finally { button.disabled = false; }
  });

  const observer = new ResizeObserver(entries => { for (const entry of entries) paint(entry.target); });
  for (const canvas of [scratch, ...pdf].filter(Boolean)) observer.observe(canvas);
  record.listener = displayState;
  detachStudio = () => {
    abort.abort();
    observer.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
    record.listener = null;
  };
  displayState();
  void synchronizeRecord(record);
}

function readOnlyAnnotation(host, picture, raw, title) {
  const state = normalize(raw);
  if (same(state, empty())) return () => {};
  const box = document.createElement('section');
  box.className = 'studio-readonly';
  box.innerHTML = `<h4>${escape(title)}</h4>
    ${state.eliminated.length ? `<p>Alternativas riscadas · ${escape(state.eliminated.join(', '))}</p>` : ''}
    ${state.guess ? '<p>Chute sinalizado.</p>' : ''}
    ${state.note ? `<p class="studio-note-text">${escape(state.note)}</p>` : ''}
    ${state.strokes.length ? '<canvas class="studio-delivered-canvas" aria-label="Desenho salvo nesta tentativa" role="img"></canvas>' : ''}`;
  host.append(box);
  const scratch = box.querySelector('canvas');
  const pdf = Object.values(state.highlights).some(list => list.length) ? attachPdfLayers(picture, 'studio-highlight-canvas') : [];
  const figures = picture.querySelectorAll('figure.pdf-page');
  for (const [index, list] of Object.entries(state.textHighlights)) {
    const paragraph = figures[Number(index)]?.querySelector('details .essay-text');
    if (paragraph) paragraphContent(paragraph, paragraph.textContent, list);
  }
  if (scratch) scratch.dataset.paper = state.paper;
  const observer = new ResizeObserver(entries => {
    for (const { target } of entries) canvasLayer(target, target === scratch ?
      state.strokes : state.highlights[pdf.indexOf(target)] ?? [], target !== scratch);
  });
  for (const canvas of [scratch, ...pdf].filter(Boolean)) observer.observe(canvas);
  return () => observer.disconnect();
}

const resultTabs = [
  ['summary', 'Resumo'], ['questions', 'Por questão'], ['replay', 'Replay']
];
const measuredTime = [
  ['visibleMs', 'Questões visíveis', 'questions'],
  ['essayMs', 'Redação visível', 'summary'],
  ['pausedMs', 'Pausa', 'replay'],
  ['hiddenMs', 'Aba oculta', 'replay'],
  ['unmeasuredMs', 'Sem medição', 'replay']
];

export function mountResultStudio(main, { attempt, api, questionMaterial, labelQuestion }) {
  closeAttemptStudio();
  for (const record of records.values()) if (record.attemptId === attempt.id) record.readonly = true;
  const root = main.querySelector('.results');
  const hero = root.querySelector('#completion');
  const abort = new AbortController();
  const add = (element, type, handler) => element.addEventListener(type, handler, { signal: abort.signal });
  const cleanups = new Set();
  detachStudio = () => {
    abort.abort();
    for (const cleanup of cleanups) cleanup();
  };
  const page = '/api/attempts/' + encodeURIComponent(attempt.id);
  const tabs = document.createElement('div');
  tabs.className = 'studio-report-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Relatório da prova');
  tabs.innerHTML = resultTabs.map(([id, name]) => `<button type="button" id="studio-tab-${id}" data-tab="${id}" role="tab"
    aria-selected="false" tabindex="-1" aria-controls="studio-pane-${id}">${name}</button>`).join('');
  hero.after(tabs);

  const panels = Object.fromEntries(resultTabs.map(([id]) => {
    const panel = document.createElement('div');
    panel.id = 'studio-pane-' + id;
    panel.className = 'studio-report-panel';
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', 'studio-tab-' + id);
    panel.tabIndex = 0;
    return [id, panel];
  }));
  for (const element of [...root.children]) {
    if (element === hero || element === tabs || !element.matches('section')) continue;
    panels[element.id === 'review-diagnosis' ? 'questions' : 'summary'].append(element);
  }
  let after = tabs;
  for (const panel of Object.values(panels)) { after.after(panel); after = panel; }
  if (!panels.questions.childElementCount) panels.questions.innerHTML = '<section class="panel form-panel"><h2>Por questão</h2><p>Esta tentativa não tem questões objetivas para revisar.</p></section>';

  const summary = document.createElement('section');
  summary.className = 'panel form-panel studio-time-details';
  panels.summary.append(summary);
  summary.innerHTML = '<h2>Tempo registrado</h2><p role="status">Consultando a medição da tentativa…</p>';
  const byQuestion = document.createElement('section');
  byQuestion.className = 'panel form-panel studio-questions-measured';
  panels.questions.prepend(byQuestion);
  byQuestion.innerHTML = '<h2>Visitas às questões</h2><p role="status">Consultando a medição da tentativa…</p>';
  panels.replay.innerHTML = `<section class="panel form-panel studio-replay-body">
    <div class="section-head"><div><h2>Replay da prova</h2><p>Selecione um marco para rever a questão e as anotações que estavam salvas.</p></div>
    <button type="button" class="button secondary" id="studio-restart">Refazer em folha limpa</button></div>
    <div class="studio-replay-content"><p role="status">Carregando os marcos…</p></div><p id="studio-restart-status" role="alert"></p>
    </section>`;

  const restart = panels.replay.querySelector('#studio-restart');
  add(restart, 'click', async () => {
    restart.disabled = true;
    const status = panels.replay.querySelector('#studio-restart-status');
    status.textContent = '';
    try {
      const next = await api(page + '/restart', 'POST', {});
      if (!abort.signal.aborted) location.hash = '#prova/' + next.id;
    } catch (error) { if (!abort.signal.aborted) status.textContent = error.message; }
    finally { restart.disabled = false; }
  });

  let opened = false;
  let current;
  function select(id, { focus = false, remember = true } = {}) {
    if (!Object.hasOwn(panels, id)) id = 'summary';
    current = id;
    for (const button of tabs.querySelectorAll('button')) {
      const selected = button.dataset.tab === current;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      panels[button.dataset.tab].hidden = !selected;
      if (selected && focus) button.focus();
    }
    if (remember) {
      const [route, search] = location.hash.split('?');
      const params = new URLSearchParams(search);
      if (id === 'summary') params.delete('relatorio');
      else params.set('relatorio', id);
      history.replaceState(history.state, '', route + (params.size ? '?' + params : ''));
    }
    if (id === 'replay' && !opened) {
      opened = true;
      void api(page + '/replay-open', 'POST', {}).catch(() => { opened = false; });
    }
  }
  for (const button of tabs.querySelectorAll('button')) add(button, 'click', () => select(button.dataset.tab));
  add(tabs, 'keydown', event => {
    const index = resultTabs.findIndex(([id]) => current === id);
    const byKey = { ArrowLeft: (index + 2) % 3, ArrowRight: (index + 1) % 3, Home: 0, End: 2 };
    if (!Object.hasOwn(byKey, event.key)) return;
    event.preventDefault();
    select(resultTabs[byKey[event.key]][0], { focus: true });
  });
  select(new URLSearchParams(location.hash.split('?')[1]).get('relatorio'), { remember: false });

  const rows = new Map([...(attempt.result.review ?? []), ...(attempt.result.discursive ?? [])].map(row => [row.id, row]));
  const questionName = id => rows.has(id) ? 'Questão ' + labelQuestion(rows.get(id)) : 'Questão ' + id;
  const reserved = new WeakSet();
  let insights;

  function openQuestion(id) {
    select('questions');
    const node = () => [...panels.questions.querySelectorAll('.review-item')].find(item => item.dataset.id === id);
    let detail = node();
    if (!detail) {
      const filters = panels.questions.querySelector('.review-filters');
      if (filters) {
        for (const control of filters.querySelectorAll('select')) control.value = '';
        filters.dispatchEvent(new Event('change', { bubbles: true }));
        detail = node();
      }
    }
    if (!detail) return;
    detail.open = true;
    detail.querySelector('summary')?.focus();
    detail.scrollIntoView({ block: 'center' });
  }

  function renderInsights(data) {
    insights = data;
    if (!data.available) {
      const unavailable = '<p>Dados indisponíveis nesta tentativa.</p>';
      summary.innerHTML = '<h2>Tempo registrado</h2>' + unavailable;
      byQuestion.innerHTML = '<h2>Visitas às questões</h2>' + unavailable;
      panels.replay.querySelector('.studio-replay-content').innerHTML = unavailable;
      return;
    }
    const total = measuredTime.reduce((sum, [id]) => sum + (data.time[id] || 0), 0);
    summary.innerHTML = `<h2>Tempo registrado</h2><p>O indicador mede o que estava visível. Ele não avalia concentração.</p>
      ${total ? `<div class="studio-time-strip" aria-hidden="true">${measuredTime.map(([id]) => `<span class="studio-time-segment ${id}" style="--segment:${100 * (data.time[id] || 0) / total}%"></span>`).join('')}</div>` : ''}
      <ul class="studio-time-legend">${measuredTime.map(([id, label, target]) => `<li>
        <button class="button secondary studio-small" type="button" data-time="${target}">
          <span class="studio-time-segment ${id}" aria-hidden="true"></span>${label} <strong>${duration(data.time[id])}</strong>
        </button></li>`).join('')}</ul>
      ${data.recommendation ? `<div class="studio-recommendation"><p>Uma questão ficou em branco após ${data.recommendation.visits} visitas. Experimente marcar para rever, avançar e voltar depois.</p>
        ${data.recommendation.skill ? `<p>Habilidade: ${escape(data.recommendation.skill)} · ${escape(data.recommendation.source)}</p>
          <button type="button" class="button primary" data-studio-practice>${escape(data.recommendation.label)}</button><p role="alert"></p>` :
          `<a class="button secondary" href="${escape(data.recommendation.href)}">${escape(data.recommendation.label)}</a>`}</div>` : ''}`;
    const practice = summary.querySelector('[data-studio-practice]');
    if (practice) add(practice, 'click', async () => {
      practice.disabled = true;
      try {
        const next = await api(page + '/practice', 'POST', {});
        if (!abort.signal.aborted) location.hash = '#prova/' + next.id;
      } catch (error) { summary.querySelector('[role="alert"]').textContent = error.message; }
      finally { practice.disabled = false; }
    });
    for (const button of summary.querySelectorAll('[data-time]')) add(button, 'click', () => {
      if (button.dataset.time === 'summary') {
        const essay = [...panels.summary.children].find(section => section.querySelector('h2')?.textContent === 'Redação');
        (essay ?? panels.summary).scrollIntoView({ block: 'start' });
        if (essay) {
          const heading = essay.querySelector('h2');
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        }
      } else select(button.dataset.time, { focus: true });
    });
    const measuredQuestions = data.questions.filter(item => item.visits || item.visibleMs || item.changes || item.clears);
    byQuestion.innerHTML = `<h2>Visitas às questões</h2><p>Uma troca é uma nova alternativa após a primeira escolha. Limpar a resposta tem contagem própria.</p>
      ${measuredQuestions.length ? `<details><summary>Ver medição de ${measuredQuestions.length} ${measuredQuestions.length === 1 ? 'questão' : 'questões'}</summary>
        <div class="table-wrap"><table><thead><tr><th>Questão</th><th>Visitas</th><th>Tempo visível</th><th>Trocas</th><th>Limpezas</th></tr></thead><tbody>
        ${measuredQuestions.map(item => `<tr><th scope="row"><button class="plain studio-question-jump" type="button" data-question="${escape(item.id)}">${escape(questionName(item.id))}</button></th>
          <td>${item.visits}</td><td>${duration(item.visibleMs)}</td><td>${item.changes}</td><td>${item.clears}</td></tr>`).join('')}
        </tbody></table></div></details>` : '<p>Nenhuma visita a questão foi medida.</p>'}`;
    for (const button of byQuestion.querySelectorAll('[data-question]')) add(button, 'click', () => openQuestion(button.dataset.question));
    drawReplay(data.points);
  }

  function drawReplay(points) {
    const area = panels.replay.querySelector('.studio-replay-content');
    if (!points.length) {
      area.innerHTML = '<p>Nenhum marco disponível nesta tentativa.</p>';
      return;
    }
    area.innerHTML = `<div class="studio-laps" role="group" aria-label="Marcos do relógio">${points.map((point, index) =>
      `<button class="button secondary studio-small" type="button" data-lap="${index}" aria-pressed="false">${point.elapsedMs ? duration(point.elapsedMs) : 'Início'}</button>`).join('')}</div>
      <div class="studio-replay-point"></div>`;
    const viewport = area.querySelector('.studio-replay-point');
    let clear;
    const buttons = [...area.querySelectorAll('[data-lap]')];
    function activate(position) {
      const point = points[position];
      const row = rows.get(point.questionId);
      if (clear) { clear(); cleanups.delete(clear); }
      for (const button of buttons) button.setAttribute('aria-pressed', String(Number(button.dataset.lap) === position));
      viewport.innerHTML = `<h3>${row ? escape(questionName(row.id)) : point.questionId === 'essay' ? 'Redação' : 'Sem questão registrada neste marco'}</h3>
        ${row ? `<p>Alternativa neste marco · ${escape(point.answer || 'Em branco')}</p><div class="studio-replay-question">${questionMaterial(row)}</div>` : ''}`;
      if (row && point.annotation) {
        clear = readOnlyAnnotation(viewport, viewport.querySelector('.studio-replay-question'), point.annotation, 'Anotações até este marco');
        cleanups.add(clear);
      }
    }
    for (const button of buttons) add(button, 'click', () => activate(Number(button.dataset.lap)));
    activate(0);
  }

  function bindQuestion(detail, row, picture) {
    if (reserved.has(detail)) return;
    reserved.add(detail);
    const box = document.createElement('section');
    box.className = 'studio-reflection';
    const statistics = insights?.questions.find(item => item.id === row.id);
    box.innerHTML = `${statistics ? `<p>${statistics.visits} visitas · ${duration(statistics.visibleMs)} visíveis · ${statistics.changes} trocas · ${statistics.clears} limpezas</p>` : ''}
      <form><label>Por que você errou ou acertou? <textarea name="motive" rows="2" maxlength="400" placeholder="Ex.: Marquei por chute e vou rever o conceito.">${escape(insights?.reflections[row.id])}</textarea></label>
      <button type="submit" class="button secondary studio-small">Salvar reflexão</button><p class="studio-inline-status" aria-live="polite"></p></form>`;
    detail.querySelector('.review-body').append(box);
    const form = box.querySelector('form');
    const input = form.elements.motive;
    const output = form.querySelector('.studio-inline-status');
    add(form, 'submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await api(page + '/reflection', 'POST', { questionId: row.id, motive: input.value });
        output.textContent = 'Reflexão salva.';
      } catch (error) { output.textContent = error.message; }
      finally { button.disabled = false; }
    });
    void api(pathFor(attempt, row.id)).then(value => {
      if (!abort.signal.aborted && box.isConnected) cleanups.add(readOnlyAnnotation(box, picture, value.state, 'Rascunho entregue'));
    }).catch(error => { if (!abort.signal.aborted && box.isConnected) output.textContent = error.message; });
  }

  void api(page + '/insights').then(data => {
    if (!abort.signal.aborted) renderInsights(data);
  }).catch(error => {
    if (abort.signal.aborted) return;
    for (const box of [summary, byQuestion, panels.replay.querySelector('.studio-replay-content')]) {
      const text = box.querySelector('[role="status"]');
      if (text) text.textContent = error.message;
    }
  });
  return { select, bindQuestion };
}
