const minute = 60_000;
const path = '/api/revision';
const names = { timer: 'Timer', pomodoro: 'Pomodoro', stopwatch: 'Cronômetro' };
const labels = { pending: 'Pendente', recovered: 'Acertei ao refazer', confirmed: 'Confirmei em questão nova', blank: 'Em branco' };
const confirmationLabels = {
  offer: 'Agendar questão nova', scheduled: 'Ver confirmação agendada', ready: 'Abrir questão nova',
  open: 'Continuar confirmação', confirmed: 'Ver acerto confirmado', incorrect: 'Ver tentativa da questão nova'
};
const confirmationUrl = id => '#revisao/confirmar?item=' + encodeURIComponent(id);
const symbols = {
  Matemática: 'calculator', Biologia: 'leaf', Química: 'flask', Física: 'lightning', História: 'hourglass',
  Geografia: 'earth', Inglês: 'language', Espanhol: 'language', 'Ciências da Natureza': 'leaf',
  'Ciências Humanas': 'hourglass', Linguagens: 'language'
};
const paths = {
  calculator: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
  leaf: '<path d="M20 4c-8 0-15 4-15 10a5 5 0 0 0 5 5c6 0 10-7 10-15ZM3 21l10-10"/>',
  flask: '<path d="M10 3h4m-3 0v7l-6 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-6-8V3M8 15h8"/>',
  lightning: '<path d="m13 2-8 12h6l-1 8 9-12h-6l1-8z"/>',
  hourglass: '<path d="M7 3h10M7 21h10M8 3c0 4 1 5 4 9-3 4-4 5-4 9M16 3c0 4-1 5-4 9 3 4 4 5 4 9"/>',
  earth: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18Z"/>',
  language: '<path d="M3 5h11v8H9l-3 3v-3H3V5Zm13 5h5v8h-3v3l-3-3h-4v-3"/>',
  book: '<path d="M5 3h13a1 1 0 0 1 1 1v16H7a2 2 0 0 1-2-2V3Zm0 14c0-1.1.9-2 2-2h12M9 7h6M9 10h6"/>'
};
const notebookSubjects = [...Object.keys(symbols), 'Português', 'Filosofia', 'Sociologia'];
const topicsFor = entry => [entry.question.topic, ...(entry.question.tags || [])].filter(Boolean);
const termDate = stamp => stamp ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(stamp) : '—';
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const subjectUrl = subject => '#revisao/materia?nome=' + encodeURIComponent(subject);
const sessionUrl = id => '#revisao/' + encodeURIComponent(id);
const button = (href, label, primary = false) => `<a class="button ${primary ? 'primary' : 'secondary'}" href="${escape(href)}">${escape(label)}</a>`;
const subjectIcon = subject => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[symbols[subject]] || paths.book}</svg>`;
const labelExam = exam => `${exam.exam} ${exam.year}${exam.day ? ' · dia ' + exam.day : ''}`;
const option = (value, label, current = '') => `<option value="${escape(value)}" ${value === current ? 'selected' : ''}>${escape(label)}</option>`;

let generation = 0;
let sessionContext;

export function closeRevision() {
  generation++;
  if (sessionContext) {
    clearInterval(sessionContext.interval);
    window.removeEventListener('online', sessionContext.online);
    document.removeEventListener('visibilitychange', sessionContext.visible);
    sessionContext = undefined;
  }
}

function trimName(value) {
  return String(value || '').slice(0, 90);
}

export function chalkBlocks(duration, block = 15) {
  const values = [];
  for (let rest = duration; rest > 0; rest -= block) values.push(Math.min(rest, block));
  return values;
}

function formatTime(ms, countUp = false) {
  const seconds = countUp ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const parts = [minutes % 60, seconds % 60].map(part => String(part).padStart(2, '0'));
  return (minutes >= 60 ? Math.floor(minutes / 60) + ':' : '') + parts.join(':');
}

function focusSummary(ms) {
  const full = Math.floor(ms / (15 * minute));
  const rest = Math.floor(ms / minute) % 15;
  return [full ? full + (full === 1 ? ' bloco de 15 min' : ' blocos de 15 min') : '', rest ? rest + ' min' : '']
    .filter(Boolean).join(' + ') || 'Menos de 1 min de foco';
}

function renderShelf(main, data) {
  const summary = new Map(data.subjects.map(group => [group.name, group]));
  const subjects = [...new Set([...notebookSubjects, ...summary.keys()])]
    .sort((a, b) => (summary.get(b)?.pending || 0) - (summary.get(a)?.pending || 0) || a.localeCompare(b, 'pt-BR'));
  main.innerHTML = `<section class="revision-page">
    <header class="revision-heading"><p class="revision-label">Revisão</p><h1>Estante de cadernos</h1>
      <p>Retome seus erros por matéria e acompanhe o que já recuperou.</p><img class="revision-shelf-mascot" src="./mascote-revisao.webp" alt="" width="92" height="92"></header>
    ${data.active.length ? `<section class="review-ticket"><div><b>Revisão em andamento</b><p>${data.active[0].total} questões · ${names[data.active[0].mode]}</p></div>
      ${button(sessionUrl(data.active[0].id), 'Continuar revisão', true)}</section>` : ''}
    ${data.mission ? `<section class="review-ticket"><div><b>Missão da semana · ${escape(data.mission.subject)}</b>
      <p>${data.mission.recovered} de ${data.mission.target} questões recuperadas ${data.mission.recovered >= data.mission.target ? '· ★ Selo conquistado' : ''}</p></div>
      ${button(subjectUrl(data.mission.subject), 'Abrir caderno')}</section>` : ''}
    ${data.confirmations?.length ? `<section class="review-ticket"><div><b>Próximas questões de confirmação</b>
      <p>${data.confirmations.length} ${data.confirmations.length === 1 ? 'revisão agendada' : 'revisões agendadas'}</p></div>
      ${button(data.confirmations[0].href, 'Ver próxima questão')}${button('#agenda', 'Abrir agenda')}</section>` : ''}
    <div class="revision-shelf">${subjects.map((subject, index) => {
      const group = summary.get(subject);
      return `<a class="revision-book book-${index % 6}" href="${escape(subjectUrl(subject))}">
        <span class="revision-book-icon">${subjectIcon(subject)}</span><span><strong>${escape(subject)}</strong>
        <small>${group?.pending ? group.pending + ' para revisar' : 'Sem questões pendentes'}</small>
        ${group?.recovered ? `<small>${group.recovered} ${group.recovered === 1 ? 'recuperada' : 'recuperadas'}</small>` : ''}${group?.blank ? `<small>${group.blank} em branco</small>` : ''}</span>
        <span class="revision-notch" aria-hidden="true">✦</span></a>`;
    }).join('')}</div>
    <section class="revision-history"><h2>Histórico de revisão</h2>
      ${data.history.length ? `<ul>${data.history.map(item => `<li>
        <div><strong>${names[item.mode]} · ${item.total} questões</strong>
        <small>${termDate(item.finished)} · ${focusSummary(item.focusMs)} · ${item.recovered} recuperadas</small></div>
        ${button(sessionUrl(item.id), 'Ver revisão')}</li>`).join('')}</ul>` : '<p>As revisões entregues aparecem aqui.</p>'}
    </section></section>`;
}

function setPreview(main) {
  const form = main.querySelector('#rev-start');
  if (!form) return;
  const mode = form.elements.mode.value;
  const timer = form.querySelector('[data-mode=timer]');
  const pomo = form.querySelector('[data-mode=pomodoro]');
  for (const fields of [timer, pomo]) {
    const active = fields.dataset.mode === mode;
    fields.hidden = !active;
    fields.disabled = !active;
  }
  const duration = mode === 'timer' ? Number(form.elements.minutes.value) :
    mode === 'pomodoro' ? Number(form.elements.focusMinutes.value) : 15;
  const blocks = duration >= 1 && duration <= 720 ? chalkBlocks(duration) : [];
  const extra = mode === 'pomodoro' ? `<p>Descanso de ${Number(form.elements.restMinutes.value) || 0} min · ${Number(form.elements.cycles.value) || 0} ciclos</p>` :
    mode === 'stopwatch' ? '<p>Uma nova marca aparece a cada 15 minutos de foco.</p>' : '';
  form.querySelector('#rev-preview').innerHTML = `<p>${mode === 'stopwatch' ? 'Primeiro bloco' : 'Marcas de foco'}</p>
    <div class="revision-chalk" role="list">${blocks.map(value => `<span role="listitem">${value} min</span>`).join('')}</div>${extra}`;
}

function renderSubject(main, api, subject, entries, token) {
  const banks = [...new Set(entries.map(entry => entry.exam.exam))].sort();
  const topics = [...new Set(entries.flatMap(topicsFor))].sort();
  const selected = new Set();
  let filtered = [];
  main.innerHTML = `<section class="revision-page revision-notebook">
    <a class="back" href="#revisao">← Voltar à estante</a><header class="revision-heading">
      <p class="revision-label">Caderno de revisão</p><h1>${escape(subject)}</h1><p>Selecione as questões para praticar.</p></header>
    ${entries.length ? `<div class="revision-columns">
      <div>
        <section class="panel revision-filter" aria-label="Filtros do caderno">
          <label>Estado<select name="state">${option('', 'Todos')}${Object.entries(labels).map(([value, name]) => option(value, name, 'pending')).join('')}</select></label>
          <label>Banca<select name="bank">${option('', 'Todas')}${banks.map(name => option(name, name)).join('')}</select></label>
          <label>Assunto<select name="topic">${option('', 'Todos')}${topics.map(name => option(name, name)).join('')}</select></label>
        </section>
        <div id="rev-entries" class="revision-list"></div>
      </div>
      <form class="panel revision-start" id="rev-start"><h2>Começar revisão</h2>
        <p id="rev-count" role="status"></p>
        <label>Questões<select name="selection"><option value="five">Até cinco mais antigas</option><option value="all">Todas deste filtro</option><option value="manual">Seleção manual</option></select></label>
        <label>Controle de foco<select name="mode">${Object.entries(names).map(([mode, name]) => option(mode, name)).join('')}</select></label>
        <fieldset data-mode="timer"><label>Minutos <input required type="number" name="minutes" min="1" max="720" value="40"></label></fieldset>
        <fieldset data-mode="pomodoro" hidden disabled><legend>Intervalos do Pomodoro</legend>
          <label>Foco (min) <input required type="number" name="focusMinutes" min="1" max="180" value="25"></label>
          <label>Descanso (min) <input required type="number" name="restMinutes" min="1" max="120" value="5"></label>
          <label>Ciclos <input required type="number" name="cycles" min="1" max="12" value="2"></label></fieldset>
        <section id="rev-preview" class="revision-preview" aria-label="Prévia da lousa"></section>
        <p id="rev-form-error" role="alert" class="form-error"></p><button type="submit" class="button primary">Iniciar revisão</button>
      </form>
    </div>` : `<section class="panel revision-empty"><h2>Seu caderno está vazio</h2>
      <p>Seus erros de ${escape(subject)} vão aparecer aqui.</p>${button('#catalogo', 'Explorar provas', true)}</section>`}
  </section>`;
  if (!entries.length) return;
  const filters = main.querySelector('.revision-filter');
  const form = main.querySelector('#rev-start');
  const list = main.querySelector('#rev-entries');
  const count = main.querySelector('#rev-count');
  function updateCount() {
    const eligible = filtered.filter(entry => entry.state !== 'blank');
    const choices = form.elements.selection.value;
    const chosen = choices === 'manual' ? eligible.filter(entry => selected.has(entry.id)).length :
      choices === 'five' ? Math.min(5, eligible.length) : eligible.length;
    count.textContent = `${chosen} de ${eligible.length} questões únicas selecionadas.`;
    form.querySelector('button[type=submit]').disabled = !chosen;
  }
  function update() {
    const state = filters.querySelector('[name=state]').value;
    const bank = filters.querySelector('[name=bank]').value;
    const topic = filters.querySelector('[name=topic]').value;
    filtered = entries.filter(entry => (!state || entry.state === state) && (!bank || entry.exam.exam === bank) &&
      (!topic || topicsFor(entry).includes(topic)));
    const isManual = form.elements.selection.value === 'manual';
    list.innerHTML = filtered.length ? filtered.map(entry => `<article class="panel revision-entry" data-entry="${escape(entry.id)}">
      ${isManual && entry.state !== 'blank' ? `<label class="revision-check"><input type="checkbox" value="${escape(entry.id)}" ${selected.has(entry.id) ? 'checked' : ''}>
        Selecionar questão ${escape(entry.question.number)}</label>` : ''}
      <span class="revision-entry-state state-${entry.state}">${labels[entry.state]}</span>
      <h3>Questão ${escape(entry.question.number)} · ${escape(labelExam(entry.exam))}</h3>
      <p>${entry.wrongs} ${entry.wrongs === 1 ? 'erro' : 'erros'} ${entry.lastWrong ? '· último em ' + termDate(entry.lastWrong) : ''}</p>
      ${topicsFor(entry).length ? `<p>${escape(topicsFor(entry).join(' · '))}</p>` : ''}
      ${['recovered', 'confirmed'].includes(entry.state) ? button(confirmationUrl(entry.id), confirmationLabels[entry.confirmation?.status] ?? 'Ver questão equivalente') : ''}
      ${entry.state === 'blank' ? '<button type="button" class="button secondary" data-add>Adicionar à revisão</button>' : ''}
      <details><summary>Questão, histórico e anotação</summary><div class="revision-material"></div>
        ${entry.trail.length ? `<ul>${entry.trail.map(item => `<li>${termDate(item.at)} · ${item.event === 'add' ? 'Adicionada manualmente' : item.event === 'wrong' ? 'Erro' : item.event === 'correct' ? 'Acerto' : 'Em branco'}
          ${item.kind === 'manual' ? '' : button((item.kind === 'attempt' ? '#prova/' : '#revisao/') + item.origin, item.kind === 'attempt' ? 'Abrir tentativa' : 'Abrir revisão')}</li>`).join('')}</ul>` : ''}
        <label>Anotação privada <textarea maxlength="5000" rows="3">${escape(entry.note)}</textarea></label>
        <button type="button" class="button secondary" data-note>Salvar anotação</button><p data-message role="status"></p>
      </details></article>`).join('') : '<p class="panel revision-empty">Este filtro está vazio.</p>';
    for (const detail of list.querySelectorAll('details')) detail.addEventListener('toggle', () => {
      const content = detail.querySelector('.revision-material');
      if (!detail.open || content.childElementCount) return;
      const entry = entries.find(item => item.id === detail.closest('[data-entry]').dataset.entry);
      content.innerHTML = material(entry);
    });
    updateCount();
  }
  filters.onchange = update;
  form.elements.selection.onchange = update;
  form.oninput = () => setPreview(main);
  list.onchange = event => {
    if (event.target.type !== 'checkbox') return;
    if (event.target.checked) selected.add(event.target.value);
    else selected.delete(event.target.value);
    updateCount();
  };
  list.onclick = async event => {
    const target = event.target.closest('[data-add], [data-note]');
    if (!target) return;
    const article = target.closest('[data-entry]');
    const message = article.querySelector('[data-message]');
    const add = target.hasAttribute('data-add');
    target.disabled = true;
    try {
      const patch = add ? { add: true } : { note: article.querySelector('textarea').value };
      const changed = await api(path + '/items/' + article.dataset.entry, 'PATCH', patch);
      if (token !== generation) return;
      entries[entries.findIndex(entry => entry.id === changed.id)] = changed;
      if (add) {
        filters.querySelector('[name=state]').value = 'pending';
        update();
        list.querySelector(`[data-entry="${changed.id}"] summary`)?.focus();
      } else message.textContent = 'Anotação salva.';
    } catch (error) {
      if (add) target.insertAdjacentText('afterend', ' ' + error.message);
      else message.textContent = error.message;
    } finally {
      target.disabled = false;
    }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(form));
    const state = filters.querySelector('[name=state]').value;
    const eligible = filtered.filter(entry => entry.state !== 'blank');
    const ids = eligible.filter(entry => fields.selection !== 'manual' || selected.has(entry.id)).map(entry => entry.id);
    if (fields.selection === 'five') ids.splice(5);
    form.querySelector('button[type=submit]').disabled = true;
    main.querySelector('#rev-form-error').textContent = '';
    try {
      const session = await api(path + '/sessions', 'POST', { ...fields, selection: 'manual', ids, subject,
        includeRecovered: state !== 'pending' });
      if (token === generation) location.hash = sessionUrl(session.id);
    } catch (error) {
      if (token === generation) main.querySelector('#rev-form-error').textContent = error.message;
      updateCount();
    }
  };
  setPreview(main);
  update();
}

function page(exam, number, label, crop) {
  const id = encodeURIComponent(exam.id);
  const url = `/api/exams/${id}/booklet#page=${Number(number)}`;
  const style = crop ? ` style="--ratio:${Number(crop.ratio)};--width:${100 / Number(crop.width)}%;--left:${-Number(crop.x) / Number(crop.width) * 100}%;--top:${-Number(crop.y) / Number(crop.height) * 100}%;"` : '';
  return `<figure class="pdf-page"><a${crop ? ' class="cropped"' : ''}${style} href="${url}" target="_blank" rel="noopener"
    aria-label="Ampliar ${escape(label)} no PDF"><img src="/api/exams/${id}/page/${Number(number)}" alt="${escape(label)}" loading="lazy"></a>
    <figcaption><a class="source" href="${url}" target="_blank" rel="noopener">Abrir página ${Number(number)} original</a></figcaption></figure>`;
}

function material(item) {
  const row = item.question;
  return (row.support ? page(item.exam, row.support, 'Texto de apoio') : '') +
    [...(row.context ?? []), ...(row.supportSections ?? [])]
      .map(segment => page(item.exam, segment.page, 'Texto de apoio', segment.crop)).join('') +
    (row.page ? page(item.exam, row.page, 'Enunciado', row.crop) : '') +
    (row.continuation ?? []).map(segment => page(item.exam, segment.page, 'Continuação da questão', segment.crop)).join('') +
    (row.text ? `<details class="revision-original-text"><summary>Ler versão em texto</summary><p>${escape(row.text)}</p></details>` : '');
}

function renderOutcome(main, view) {
  const result = view.result;
  const correct = result.items.filter(item => item.status === 'correct').length;
  main.innerHTML = `<section class="revision-page">
    <a class="back" href="#revisao">← Voltar à estante</a>
    <header class="revision-heading revision-result-marker"><p class="revision-label">Revisão concluída</p>
      <h1>${result.recovered} ${result.recovered === 1 ? 'questão recuperada' : 'questões recuperadas'}</h1>
      <p>${correct} de ${view.items.length} respondidas corretamente · ${focusSummary(view.clock.focusMs)}</p></header>
    <div class="revision-result-list">${view.items.map((item, index) => {
      const graded = result.items[index];
      const source = /^https:\/\//.test(item.exam.keySource || '') ? ` · <a class="source" href="${escape(item.exam.keySource)}" target="_blank" rel="noopener">Fonte do gabarito</a>` : '';
      return `<details class="panel revision-result" data-item="${escape(item.id)}">
        <summary>Questão ${escape(item.question.number)} · ${escape(labelExam(item.exam))}
          <b>${graded.status === 'correct' ? '✓ Acerto' : graded.status === 'wrong' ? '× Erro' : '— Em branco'}</b></summary>
        <p>Resposta anterior ${escape(item.previous || 'em branco')} · Sua revisão ${escape(graded.answer || 'em branco')} · Gabarito ${escape(item.key)}${source}</p>
        ${graded.status === 'correct' ? button(confirmationUrl(item.id), 'Confirmar com outra questão') : ''}
        <div class="revision-material"></div>
      </details>`;
    }).join('')}</div>
  </section>`;
  for (const detail of main.querySelectorAll('.revision-result')) detail.addEventListener('toggle', () => {
    const target = detail.querySelector('.revision-material');
    if (detail.open && !target.childElementCount) {
      target.innerHTML = material(view.items.find(item => item.id === detail.dataset.item));
    }
  });
}

const draftKey = id => 'notch.revisao.' + id;
function draft(context, keep) {
  try {
    if (keep) {
      const { id, answers, marked, current, version } = context.view;
      localStorage.setItem(draftKey(id), JSON.stringify({ answers, marked, current, version }));
    } else localStorage.removeItem(draftKey(context.view.id));
  } catch { /* Storage can be unavailable in private browsing. */ }
}

function estimate(view) {
  const elapsed = Math.max(0, performance.now() - (view.offset ?? performance.now()));
  const ticking = view.clock.phase === 'focus';
  const running = ticking || view.clock.phase === 'rest';
  const remaining = view.clock.remainingMs === null ? null :
    Math.max(0, view.clock.remainingMs - (running ? elapsed : 0));
  return { elapsed, block: view.clock.blockMs + (ticking ? elapsed : 0),
    focus: view.clock.focusMs + (ticking ? elapsed : 0), remaining };
}

function updateBoard(context) {
  const { main, view } = context;
  const { clock } = view;
  const state = estimate(view);
  const board = main.querySelector('#revision-board');
  if (!board) return;
  const runningStopwatch = clock.mode === 'stopwatch';
  const rest = clock.phase === 'rest';
  const old = context.marks;
  let markerCount;
  let marks;
  let message;
  if (rest) {
    markerCount = -2;
    marks = [];
    message = 'Descanso';
  } else if (clock.phase === 'ready') {
    markerCount = -3;
    marks = [];
    message = 'Descanso concluído';
  } else if (runningStopwatch) {
    markerCount = Math.floor(state.focus / (15 * minute));
    marks = [{ value: 15, erased: false }];
    message = markerCount + (markerCount === 1 ? ' bloco concluído' : ' blocos concluídos');
  } else {
    const values = chalkBlocks(clock.focus / minute);
    let boundary = 0;
    marks = values.map(value => {
      boundary += value * minute;
      return { value, erased: state.block >= boundary };
    });
    markerCount = marks.filter(mark => mark.erased).length;
    const remaining = Math.ceil(state.remaining / minute);
    message = remaining === 1 ? 'Resta 1 minuto' : `Restam ${remaining} minutos`;
  }
  board.querySelector('[data-clock]').textContent = formatTime(!rest && runningStopwatch ? state.focus : state.remaining ?? 0,
    !rest && runningStopwatch);
  if (markerCount !== old) {
    const slate = board.querySelector('.revision-chalk');
    if (runningStopwatch && markerCount > old && slate.firstChild && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const previous = slate.firstChild;
      previous.classList.add('chalk-erased');
      previous.setAttribute('aria-hidden', 'true');
      setTimeout(() => previous.remove(), 260);
    } else if (slate.childElementCount === marks.length) {
      marks.forEach(({ value, erased }, index) => {
        const mark = slate.children[index];
        mark.classList.toggle('chalk-erased', erased);
        mark.setAttribute('aria-label', `${value} minutos, ${erased ? 'concluídos' : 'por fazer'}`);
      });
      marks = [];
    } else {
      slate.replaceChildren();
    }
    for (const { value, erased } of marks) {
      slate.insertAdjacentHTML('beforeend', `<span role="listitem" class="${erased ? 'chalk-erased' : ''}" aria-label="${value} minutos, ${erased ? 'concluídos' : 'por fazer'}">${value} min</span>`);
    }
    board.querySelector('[data-chalk-status]').textContent = message;
    context.marks = markerCount;
  }
  if (!context.syncing && state.remaining === 0 && (clock.phase === 'rest' || clock.phase === 'focus')) {
    void synchronize(context);
  }
}

function status(context, message) {
  const field = context.main.querySelector('#rev-save');
  if (field) field.textContent = message;
}

function renew(context, next, refreshed = false) {
  const previous = context.view;
  next.offset = performance.now();
  context.view = next;
  if (next.finished !== null) {
    draft(context, false);
    clearInterval(context.interval);
    renderOutcome(context.main, next);
  } else if (refreshed || previous.clock.phase !== next.clock.phase) {
    context.marks = undefined;
    renderSession(context);
  } else updateBoard(context);
}

async function synchronize(context) {
  if (context.syncing) return;
  context.syncing = true;
  try {
    const next = await context.api(path + '/sessions/' + context.view.id);
    if (sessionContext !== context) return;
    if (context.dirty && next.clock.phase === 'focus' && next.version === context.view.version) {
      context.view.offset = performance.now();
      context.view.clock = next.clock;
      void save(context);
    } else {
      const pendingLost = context.dirty && (next.finished !== null || next.clock.phase !== 'focus');
      const conflict = context.dirty && !pendingLost && next.version !== context.view.version;
      context.dirty = false;
      draft(context, false);
      renew(context, next, true);
      if (pendingLost) {
        const message = 'O prazo desta etapa encerrou. Valeram as respostas já salvas no servidor.';
        if (next.finished !== null) context.main.querySelector('.revision-heading').insertAdjacentText('beforeend', message);
        else status(context, message);
      }
      if (conflict) status(context, 'Esta revisão mudou em outra sessão. Foi retomada a versão salva no servidor.');
    }
  } catch (error) {
    if (sessionContext === context) status(context, 'Sem conexão · ' + error.message);
    setTimeout(() => { context.syncing = false; }, 1500);
    return;
  }
  context.syncing = false;
}

function save(context) {
  if (context.saving) return context.saving;
  context.saving = (async () => {
    while (context.dirty && sessionContext === context && context.view.clock.phase === 'focus') {
      context.dirty = false;
      const { id, answers, marked, current, version } = context.view;
      status(context, 'Salvando…');
      try {
        const next = await context.api(path + '/sessions/' + id, 'PATCH', {
          answers: { ...answers }, marked: [...marked], current, version
        });
        if (sessionContext !== context) return;
        if (next.finished !== null || next.clock.phase !== 'focus') {
          const pendingLost = context.dirty;
          context.dirty = false;
          draft(context, false);
          renew(context, next, true);
          if (pendingLost && next.finished !== null) {
            context.main.querySelector('.revision-heading').insertAdjacentText('beforeend', 'Rascunhos sem sincronização ficaram fora da correção.');
          }
          return;
        }
        context.view.version = next.version;
        context.view.clock = next.clock;
        context.view.offset = performance.now();
        draft(context, context.dirty);
        status(context, 'Salvo');
      } catch (error) {
        context.dirty = true;
        draft(context, true);
        status(context, navigator.onLine ? error.message : 'Sem conexão · Rascunho salvo neste navegador');
        return;
      }
    }
  })().finally(() => { context.saving = null; });
  return context.saving;
}

function changed(context) {
  context.dirty = true;
  draft(context, true);
  void save(context);
}

function renderCurrent(context, focus = false) {
  const { main, view } = context;
  const active = view.clock.phase === 'focus';
  const item = view.items.find(entry => entry.id === view.current) || view.items[0];
  const index = view.items.indexOf(item);
  const marked = view.marked.includes(item.id);
  const selected = view.answers[item.id];
  const question = main.querySelector('#revision-question');
  question.innerHTML = `<div class="revision-question-head"><div><p class="revision-label">${escape(labelExam(item.exam))}</p>
    <h2 tabindex="-1">Questão ${escape(item.question.number)}</h2></div>
    <button type="button" class="button secondary" data-mark aria-pressed="${marked}" ${active ? '' : 'disabled'}>${marked ? '⚑ Marcada' : '⚐ Marcar'}</button></div>
    ${material(item)}
    <fieldset class="answers" ${active ? '' : 'disabled'}><legend>Selecione sua alternativa</legend>
    ${[...item.exam.alternatives].map(letter => `<label class="option"><input type="radio" name="revision-answer" value="${letter}" ${selected === letter ? 'checked' : ''}>
      <span class="letter">${letter}</span><span>${escape(item.question.options?.[letter] || 'Alternativa ' + letter)}</span></label>`).join('')}</fieldset>
    <button type="button" class="button secondary" data-clear ${active && selected ? '' : 'disabled'}>Limpar resposta</button>
    <div class="revision-question-actions">
      <button type="button" class="button secondary" data-position="-1" ${active && index ? '' : 'disabled'}>Anterior</button>
      <button type="button" class="button primary" data-position="1" ${active && index < view.items.length - 1 ? '' : 'disabled'}>Próxima</button>
    </div>`;
  const map = main.querySelector('#revision-map');
  map.innerHTML = `<div class="question-map">${view.items.map((row, position) => {
    const answer = !!view.answers[row.id];
    const flag = view.marked.includes(row.id);
    return `<button type="button" class="map-number ${answer ? 'answered' : ''} ${flag ? 'marked' : ''}"
      data-item="${escape(row.id)}" aria-label="Item ${position + 1}, ${answer ? 'respondido' : 'pendente'}${flag ? ', marcado' : ''}"
      ${row.id === item.id ? 'aria-current="step"' : ''} ${active ? '' : 'disabled'}>${position + 1}${flag ? ' ⚑' : answer ? ' ✓' : ''}</button>`;
  }).join('')}</div>`;
  question.querySelector('.answers').onchange = event => {
    view.answers[item.id] = event.target.value;
    question.querySelector('[data-clear]').disabled = false;
    main.querySelector('#rev-answered').textContent = Object.keys(view.answers).length + '/' + view.items.length + ' respondidas';
    const cell = map.querySelector(`[data-item="${item.id}"]`);
    cell.classList.add('answered');
    cell.textContent = (index + 1) + (marked ? ' ⚑' : ' ✓');
    cell.setAttribute('aria-label', 'Item ' + (index + 1) + ', respondido' + (marked ? ', marcado' : ''));
    changed(context);
  };
  question.onclick = event => {
    const target = event.target.closest('button');
    if (!target || !active) return;
    if (target.hasAttribute('data-clear')) delete view.answers[item.id];
    else if (target.hasAttribute('data-mark')) view.marked = marked ?
      view.marked.filter(id => id !== item.id) : [...view.marked, item.id];
    else if (target.hasAttribute('data-position')) view.current = view.items[index + Number(target.dataset.position)].id;
    else return;
    renderCurrent(context, true);
    changed(context);
  };
  map.onclick = event => {
    const target = event.target.closest('[data-item]');
    if (!target || !active) return;
    view.current = target.dataset.item;
    renderCurrent(context, true);
    changed(context);
  };
  main.querySelector('#rev-answered').textContent = Object.keys(view.answers).length + '/' + view.items.length + ' respondidas';
  if (focus) question.querySelector('h2').focus();
}

function renderSession(context) {
  const { main, view } = context;
  const phase = view.clock.phase;
  const active = phase === 'focus';
  const action = active ? ['pause', 'Pausar foco'] : phase === 'pause' ? ['resume', 'Retomar foco'] :
    phase === 'ready' ? ['next', 'Iniciar próximo foco'] : null;
  main.innerHTML = `<section class="revision-page revision-room">
    <a class="back" href="#revisao">← Voltar à estante</a>
    <header class="revision-room-head"><div><p class="revision-label">Revisão · ${names[view.clock.mode]}</p>
      <h1>${phase === 'pause' ? 'Foco pausado' : phase === 'rest' ? 'Hora do descanso' : phase === 'ready' ? 'Pronto para retomar' : 'Sessão de revisão'}</h1></div>
      <div class="revision-room-actions">
        ${action ? `<button type="button" class="button secondary" data-action="${action[0]}">${action[1]}</button>` : ''}
        <button type="button" class="button primary" data-finish>Entregar revisão</button>
      </div>
    </header>
    <section id="revision-board" class="revision-board" aria-label="Lousa de foco">
      <div><p>${phase === 'rest' ? 'Tempo de descanso' : view.clock.mode === 'stopwatch' ? 'Tempo de foco' : 'Tempo restante'}
        ${view.clock.mode === 'pomodoro' ? ` · ciclo ${view.clock.cycle}/${view.clock.cycles}` : ''}</p>
        <strong data-clock role="timer" aria-live="off"></strong></div>
      <div><div class="revision-chalk" role="list"></div><p data-chalk-status role="status"></p></div>
    </section>
    <div class="revision-room-status"><span id="rev-answered"></span><span id="rev-save" role="status">${context.dirty ? 'Rascunho neste navegador' : 'Salvo'}</span></div>
    <div class="revision-session-layout">
      <article class="panel question-panel" id="revision-question"></article>
      <details open class="panel map-panel"><summary>Mapa das questões</summary><div id="revision-map"></div></details>
    </div>
    <dialog id="rev-confirm"><form method="dialog">
      <h2>Entregar revisão?</h2><p id="rev-confirm-copy"></p>
      <div class="revision-room-actions"><button value="cancel" class="button secondary">Voltar à revisão</button>
      <button value="finish" class="button primary">Entregar agora</button></div>
    </form></dialog></section>`;
  const runAction = async kind => {
    const buttons = main.querySelectorAll('[data-action], [data-finish]');
    buttons.forEach(button => { button.disabled = true; });
    try {
      if (context.saving) await context.saving;
      if (context.dirty) await save(context);
      if (sessionContext !== context) return;
      if (context.dirty) throw new Error('Reconecte-se para salvar suas últimas respostas antes de continuar.');
      const next = await context.api(path + '/sessions/' + view.id + '/action', 'POST', {
        action: kind, version: context.view.version
      });
      if (sessionContext !== context) return;
      draft(context, false);
      renew(context, next, true);
    } catch (error) {
      if (sessionContext === context) status(context, error.message);
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  };
  const transition = main.querySelector('[data-action]');
  if (transition) transition.onclick = () => void runAction(transition.dataset.action);
  const confirm = main.querySelector('#rev-confirm');
  main.querySelector('[data-finish]').onclick = () => {
    const blanks = view.items.length - Object.keys(view.answers).length;
    main.querySelector('#rev-confirm-copy').textContent = blanks ?
      `${blanks} ${blanks === 1 ? 'questão está' : 'questões estão'} em branco e vão manter o estado anterior.` : 'Suas respostas serão corrigidas.';
    confirm.returnValue = 'cancel';
    confirm.showModal();
  };
  confirm.onclose = () => { if (confirm.returnValue === 'finish') void runAction('finish'); };
  updateBoard(context);
  renderCurrent(context);
}

function openSession(main, api, view) {
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(draftKey(view.id)));
  } catch { /* A corrupt browser draft is ignored. */ }
  if (view.finished !== null) {
    draft({ view }, false);
    renderOutcome(main, view);
    if (stored) main.querySelector('.revision-heading').insertAdjacentText('beforeend',
      'Rascunhos sem sincronização ficaram fora da correção.');
    return;
  }
  const context = { main, api, view, dirty: false, marks: undefined };
  view.offset = performance.now();
  if (stored && stored.version === view.version && view.clock.phase === 'focus') {
    Object.assign(view, stored);
    context.dirty = true;
  } else draft(context, false);
  sessionContext = context;
  context.online = () => void synchronize(context);
  context.visible = () => { if (!document.hidden) void synchronize(context); };
  window.addEventListener('online', context.online);
  document.addEventListener('visibilitychange', context.visible);
  renderSession(context);
  if (stored && !context.dirty) status(context, 'Foi retomada a versão já confirmada pelo servidor.');
  context.interval = setInterval(() => updateBoard(context), 250);
  if (context.dirty) void save(context);
}

async function renderConfirmation(main, api, id, token) {
  if (!id) throw new Error('Selecione uma questão do seu caderno.');
  const route = path + '/confirmations/' + encodeURIComponent(id);
  function view(data) {
    if (token !== generation) return;
    const status = data.status;
    const item = data.item;
    const answered = status === 'confirmed' || status === 'incorrect';
    const formatTime = stamp => new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'full', timeStyle: 'short', timeZone: data.zone
    }).format(stamp);
    main.innerHTML = `<section class="revision-page">
      <a class="back" href="${escape(subjectUrl(data.subject))}">← Voltar ao caderno</a>
      <header class="revision-heading"><p class="revision-label">Revisão espaçada</p>
      <h1>${status === 'confirmed' ? 'Habilidade confirmada' : 'Confirme em uma questão nova'}</h1>
      <p>${escape(data.subject)}${data.editorial ? ' · ' + escape(data.editorial.skill) : ''}</p></header>
      <section class="panel form-panel">
      ${data.editorial ? `<p>${escape(data.editorial.reason)}</p><p class="muted">Pareamento editorial · ${escape(data.editorial.source)} · ${escape(data.editorial.reviewedAt)}</p>` : ''}
      ${['invalid', 'unavailable'].includes(status) ? '<p>Ainda não há uma questão equivalente verificada para este item. Você pode continuar a revisão pelo caderno.</p>' : ''}
      ${status === 'scheduled' ? `<p>Agendada para ${escape(formatTime(data.startsAt))} (${escape(data.zone)}).</p>` : ''}
      ${status === 'ready' ? '<form data-action="open"><button class="button primary" type="submit">Abrir questão</button><p role="alert"></p></form>' : ''}
      ${['offer', 'scheduled', 'ready'].includes(status) ? `<form class="friend-form" data-action="schedule">
        <p>${status === 'offer' ? 'Agende para outro dia. A questão fica disponível no horário marcado.' : 'Reagendar confirmação'}</p>
        <label>Data e hora no seu aparelho<input type="datetime-local" name="date"></label>
        <p class="muted">Se deixar o horário em branco, a Notch sugere ${escape(formatTime(data.suggestedAt))}.</p>
        <div class="actions"><button class="button secondary" type="submit">${status === 'offer' ? 'Agendar' : 'Reagendar'}</button>${button('#agenda', 'Ver agenda')}</div>
        <p role="alert"></p></form>` : ''}
      ${item ? `<h2>Questão ${escape(item.question.number)} · ${escape(labelExam(item.exam))}</h2>
        <div class="revision-material">${material(item)}</div>
        ${answered ? `<p>${status === 'confirmed' ? 'Você acertou a questão nova.' : 'A resposta ainda precisa de revisão.'}
          Sua resposta: <strong>${escape(data.mark)}</strong>. Gabarito: <strong>${escape(item.key)}</strong>.</p>
          ${data.versionAtAnswer !== item.version ? `<p>O gabarito foi retificado. Na entrega era ${escape(data.keyAtAnswer)}.</p>` : ''}
          ${item.exam.keySource && /^https:\/\//.test(item.exam.keySource) ? `<a class="source" href="${escape(item.exam.keySource)}" target="_blank" rel="noopener">Consultar gabarito oficial</a>` : ''}` :
          `<form class="friend-form" data-action="answer"><fieldset class="answers"><legend>Sua resposta</legend>
            ${[...item.exam.alternatives].map(letter => `<label class="option"><input type="radio" name="mark" value="${letter}" required><span class="letter">${letter}</span>
              <span>${escape(item.question.options?.[letter])}</span></label>`).join('')}</fieldset>
            <label class="check-field"><input name="guess" type="checkbox"> Respondi por chute</label>
            <label>Observação particular<textarea name="reason" maxlength="1000" rows="2"></textarea></label>
            <button class="button primary" type="submit">Conferir minha resposta</button><p role="alert"></p></form>`}` : ''}
      </section></section>`;
    for (const form of main.querySelectorAll('[data-action]')) form.onsubmit = async event => {
      event.preventDefault();
      const action = form.dataset.action;
      const fields = new FormData(form);
      const output = form.querySelector('[role="alert"]');
      const submit = event.submitter;
      submit.disabled = true;
      const data = {};
      if (action === 'schedule' && fields.get('date')) data.startsAt = new Date(fields.get('date')).getTime();
      if (action === 'answer') Object.assign(data, { mark: fields.get('mark'), guess: fields.has('guess'), reason: fields.get('reason') });
      try { view(await api(route + '/' + action, 'POST', data)); }
      catch (error) { output.textContent = error.message; }
      finally { submit.disabled = false; }
    };
  }
  view(await api(route));
}

export async function renderRevision(main, api, id, params = new URLSearchParams()) {
  closeRevision();
  const token = generation;
  main.innerHTML = '<p class="revision-loading" role="status">Abrindo revisão…</p>';
  try {
    if (!id) {
      const data = await api(path);
      if (token === generation) renderShelf(main, data);
    } else if (id === 'confirmar') {
      await renderConfirmation(main, api, params.get('item'), token);
    } else if (id === 'materia') {
      const subject = trimName(params.get('nome'));
      if (!subject) throw new Error('Selecione um caderno na estante.');
      const data = await api(path + '/items?subject=' + encodeURIComponent(subject));
      if (token === generation) renderSubject(main, api, subject, data.entries, token);
    } else {
      const view = await api(path + '/sessions/' + encodeURIComponent(id));
      if (token === generation) openSession(main, api, view);
    }
  } catch (error) {
    if (token === generation) main.innerHTML = `<section class="panel revision-empty"><h1>Não foi possível abrir a revisão</h1>
      <p>${escape(error.message)}</p>${button('#revisao', 'Voltar à estante')}</section>`;
  }
}
