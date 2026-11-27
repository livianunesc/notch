import { clockState, durationText } from './clock.js';

const main = document.querySelector('#main');
const nav = document.querySelector('#navigation');
const notice = document.querySelector('#notice');
const dialog = document.querySelector('#confirm');
const iconPaths = {
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  home: '<path d="m3 11 9-7 9 7v9H3zM9 20v-6h6v6"/>',
  book: '<path d="M12 5v15m0-15C9 3 5 3 3 4v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-2-1-6-1-9 1Z"/>',
  history: '<path d="M3 12a9 9 0 1 1 3 6.7M3 6v6h6m3-5v5l4 2"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  left: '<path d="M20 12H5m6-6-6 6 6 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  filter: '<path d="M4 7h16M7 12h10m-7 5h4"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 8v5l3 2M9 2h6"/>',
  external: '<path d="M13 4h7v7m0-7-9 9m7 0v7H4V6h7"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  flag: '<path d="M5 21V4c4-4 10 4 14 0v10c-4 4-10-4-14 0"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8v.2"/>'
};
const icon = name => '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + iconPaths[name] + '</svg>';
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const date = value => new Intl.DateTimeFormat('pt-BR').format(new Date(value));
const percent = stat => stat.total ? new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(stat.correct / stat.total * 100) + '%' : '—';
const examTitle = meta => meta.exam + ' ' + meta.year + ' · Dia ' + meta.day;
const link = (href, content, className = 'button secondary') => `<a class="${className}" href="${escape(href)}">${content}</a>`;
const outbound = (href, text) => `<a class="source" href="${escape(href)}" target="_blank" rel="noopener">${escape(text)} ${icon('external')}</a>`;
const statusLabels = { correct: 'Acerto', wrong: 'Erro', blank: 'Em branco', invalid: 'Anulada' };
let catalog = { exams: [], attempts: [], institutions: {} };
let active, clockInterval, toastTimeout, lastMark, offset, saving, dirty, endPending, routeVersion;

for (const node of document.querySelectorAll('[data-icon]')) node.innerHTML = icon(node.dataset.icon);

async function api(path, method = 'GET', data) {
  const options = { method };
  if (data instanceof FormData) options.body = data;
  else if (data !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'A solicitação falhou.');
  return value;
}

function toast(message, persistent = false) {
  clearTimeout(toastTimeout);
  notice.textContent = message;
  notice.classList.toggle('visible', !!message);
  if (message && !persistent) toastTimeout = setTimeout(() => toast(''), 8500);
}

function navigation(page) {
  nav.innerHTML = [['inicio', 'home', 'Início'], ['catalogo', 'book', 'Catálogo'], ['historico', 'history', 'Histórico']]
    .map(([id, symbol, label]) => `<a href="#${id}" ${page === id ? 'aria-current="page"' : ''}>${icon(symbol)} ${label}</a>`).join('');
}

function hero() {
  return `<section class="hero">
    <div class="hero-copy"><p class="eyebrow"><span></span> AMBIENTE DE SIMULADO</p>
      <h1>Seu próximo simulado<br>começa <em>no ponto.</em></h1>
      <p>Resolva provas anteriores no tempo oficial e receba seu diagnóstico assim que entregar.</p>
      <div class="actions">${link('#catalogo', 'Explorar provas ' + icon('arrow'), 'button light')}
      ${link('#historico', icon('history') + ' Ver histórico', 'button hero-secondary')}</div>
    </div>
    <div class="hero-art" aria-hidden="true">
      <div class="art-grid"></div>
      <div class="art-orbit"></div><div class="art-paper-back"></div>
      <div class="art-paper">
        <div class="art-paper-top"><div class="art-paper-icon">${icon('timer')}</div><div><b>Tempo de prova</b><small>Quadro da sala</small></div></div>
        <strong>05:30<span>:00</span></strong>
        <div class="art-marks"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
        <div class="art-paper-bottom"><span>INÍCIO</span><span>ENTREGA</span></div>
      </div>
      <div class="art-check">${icon('check')}</div>
    </div>
  </section>`;
}

function activeCard() {
  const current = catalog.attempts.find(item => item.finished === null);
  if (!current) return '';
  return `<section class="resume panel"><span class="tile-icon">${icon('timer')}</span>
    <div><b>Simulado em andamento</b><p>${escape(examTitle(current.exam.meta))} · ${current.answered} de ${current.exam.meta.count} respondidas</p></div>
    ${link('#prova/' + current.id, 'Continuar tentativa ' + icon('arrow'), 'button primary')}</section>`;
}

function examCard(exam) {
  const { meta } = exam;
  const draft = exam.status === 'draft';
  return `<article class="exam-card"><div class="card-top"><span class="tile-icon">${icon('file')}</span><span class="pill ${draft ? 'amber' : 'green'}">${draft ? 'Revisão pendente' : 'Disponível'}</span></div>
    <h3>${escape(examTitle(meta))}</h3><p>${escape(meta.edition)} · ${escape(meta.phase)} · ${escape(meta.version)}</p>
    <div class="card-meta"><span>${icon('timer')} ${durationText(meta.duration)}</span><span>${icon('book')} ${meta.count} questões</span></div>
    ${link('#' + (draft ? 'conferir/' : 'preparar/') + exam.id, (draft ? 'Conferir importação' : 'Ver prova') + ' ' + icon('arrow'), 'card-link')}</article>`;
}

function archiveCards() {
  const names = { Inep: 'ENEM', FUVEST: 'FUVEST', Comvest: 'Unicamp', Vunesp: 'Unesp' };
  const descriptions = { Inep: 'Instituto Nacional de Estudos e Pesquisas Educacionais', FUVEST: 'Fundação Universitária para o Vestibular', Comvest: 'Comissão Permanente para os Vestibulares', Vunesp: 'Fundação para o Vestibular da Unesp' };
  return `<section class="archives"><div class="section-head"><div><h2>Acervos oficiais</h2><p>Encontre os cadernos e gabaritos publicados pelas bancas.</p></div></div>
    <div class="archive-grid">${Object.entries(catalog.institutions).map(([id, item], index) => `<article class="archive-card">
      <div class="card-top"><span class="tile-icon tint-${index}">${icon('book')}</span><span class="pill neutral">Fonte oficial</span></div>
      <h3>${names[id]}</h3><p>${descriptions[id]}</p>${outbound(item.archive, 'Consultar acervo')}</article>`).join('')}</div></section>`;
}

function catalogView(home) {
  main.innerHTML = (home ? hero() + activeCard() : '') + `<section id="catalog-list" class="catalog">
    <div class="section-head"><div><h${home ? 2 : 1}>Catálogo de provas</h${home ? 2 : 1}><p>Escolha uma edição e pratique nas condições da aplicação original.</p></div>
    ${link('#importar', icon('upload') + ' Importar PDF', 'button secondary')}</div>
    <div class="search-row"><label class="search">${icon('search')}<input id="search" type="search" placeholder="Buscar por prova, ano ou caderno..." aria-label="Buscar provas"></label>
    <button type="button" id="toggle-filters" class="button secondary" aria-expanded="false" aria-controls="filters">${icon('filter')} Filtros</button></div>
    <div class="filters" id="filters" hidden>${[['institution','Instituição'],['exam','Vestibular'],['year','Ano'],['edition','Edição'],['phase','Fase'],['day','Dia']].map(([id, label]) =>
      `<label>${label}<select data-filter="${id}"><option value="">Todos</option>${[...new Set(catalog.exams.map(exam => exam.meta[id]))].sort().map(value => `<option>${escape(value)}</option>`).join('')}</select></label>`).join('')}</div>
    <div class="catalog-items grid" id="catalog-items"></div>
  </section>` + archiveCards();
  const search = document.querySelector('#search');
  const filters = document.querySelector('#filters');
  const toggle = document.querySelector('#toggle-filters');
  const update = () => {
    const term = search.value.toLowerCase().trim();
    const exams = catalog.exams.filter(({ meta }) => Object.values(meta).join(' ').toLowerCase().includes(term) &&
      [...filters.querySelectorAll('select')].every(select => !select.value || String(meta[select.dataset.filter]) === select.value));
    document.querySelector('#catalog-items').innerHTML = exams.length ? exams.map(examCard).join('') :
      `<div class="empty"><span class="tile-icon">${icon(catalog.exams.length ? 'search' : 'book')}</span><div>
        <h3>${catalog.exams.length ? 'Nenhuma prova encontrada' : 'Nenhuma prova pronta para simular'}</h3>
        <p>${catalog.exams.length ? 'Tente outro termo ou ajuste os filtros.' : 'Importe um caderno e seu gabarito definitivo para começar.'}</p></div>
        ${catalog.exams.length ? '' : link('#importar', 'Importar primeira prova ' + icon('arrow'), 'button secondary')}</div>`;
  };
  toggle.onclick = () => { filters.hidden = !filters.hidden; toggle.setAttribute('aria-expanded', String(!filters.hidden)); };
  search.oninput = update;
  filters.onchange = update;
  update();
}

function historyView() {
  main.innerHTML = `<section class="subpage"><h1>Histórico de tentativas</h1><p class="lede">Acompanhe seus resultados e percentuais por área ao longo do tempo.</p>${activeCard()}
    <div class="history-list">${catalog.attempts.filter(item => item.result).map(item => `<article class="panel history-card">
      <div><div class="eyebrow dark">${date(item.finished)}</div><h3>${escape(examTitle(item.exam.meta))}</h3>
      <p>${Object.entries(item.result.areas).map(([area, stat]) => escape(area) + ' ' + percent(stat)).join(' · ')}</p></div>
      <strong>${percent(item.result.overall)}</strong>${link('#prova/' + item.id, 'Ver resultado ' + icon('arrow'))}</article>`).join('') ||
      `<div class="empty"><span class="tile-icon">${icon('history')}</span><div><h3>Nenhuma tentativa concluída</h3><p>Seus resultados aparecerão aqui depois da entrega.</p></div></div>`}</div></section>`;
}

function importView() {
  main.innerHTML = `<section class="subpage narrow">${link('#catalogo', icon('left') + ' Voltar ao catálogo', 'back')}
    <h1>Importar prova oficial</h1><p class="lede">Envie o caderno e o gabarito definitivo da mesma edição, dia e versão. A prova ficará disponível após a conferência.</p>
    <form id="import-form" class="panel form-panel">
      <div class="form-grid">
        <label>Instituição<select name="institution">${Object.keys(catalog.institutions).map(name => `<option>${name}</option>`).join('')}</select></label>
        <label>Ano<input name="year" required type="number" min="1998" max="2100" placeholder="2024"></label>
        <label>Edição<input name="edition" required maxlength="60" value="Regular"></label>
        <label>Fase<input name="phase" required maxlength="60" value="Aplicação regular"></label>
        <label>Dia<select name="day"><option value="1">1º dia</option><option value="2">2º dia</option></select></label>
        <label>Versão ou cor do caderno<input name="version" required maxlength="60" placeholder="Caderno 1 — Azul"></label>
        <label>Duração oficial (minutos)<input name="duration" type="number" required min="30" max="720" value="330"></label>
        <label id="count-field" hidden>Questões objetivas<input name="count" type="number" min="1" max="200" value="90"></label>
        <label class="check-field" id="essay-field" hidden><input type="checkbox" name="essay"> Tem redação</label>
        <label>Caderno oficial (PDF)<input required type="file" name="booklet" accept="application/pdf,.pdf"></label>
        <label>Gabarito definitivo (PDF)<input required type="file" name="key" accept="application/pdf,.pdf"></label>
        <label class="wide">Link oficial do caderno<input name="bookletSource" required type="url" placeholder="https://…"></label>
        <label class="wide">Link oficial do gabarito<input name="keySource" required type="url" placeholder="https://…"></label>
      </div>
      <p id="archive-link" class="muted"></p>
      <p class="muted">Use apenas materiais que você tem permissão para reutilizar. As importações ficam no catálogo deste navegador.</p>
      <p class="form-error" role="alert"></p><div class="actions"><button class="button primary">${icon('upload')} Extrair e conferir</button></div>
    </form></section>`;
  const form = document.querySelector('#import-form');
  function update() {
    const institution = form.elements.institution.value;
    document.querySelector('#count-field').hidden = institution === 'Inep';
    document.querySelector('#essay-field').hidden = institution === 'Inep';
    if (institution === 'Inep') form.elements.duration.value = form.elements.day.value === '1' ? 330 : 300;
    document.querySelector('#archive-link').innerHTML = outbound(catalog.institutions[institution].archive, 'Consultar acervo da instituição');
  }
  form.elements.institution.onchange = update;
  form.elements.day.onchange = update;
  update();
  submit(form, async () => {
    const exam = await api('/api/import', 'POST', new FormData(form));
    location.hash = '#' + (exam.status === 'draft' ? 'conferir/' : 'preparar/') + exam.id;
  });
}

function submit(form, callback) {
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"], button:not([type])');
    const error = form.querySelector('.form-error');
    button.disabled = true;
    error.textContent = '';
    try { await callback(); }
    catch (failure) { error.textContent = failure.message; }
    finally { button.disabled = false; }
  };
}

function questionLabel(row) {
  return String(row.number) + (row.language ? ' · ' + (row.language === 'en' ? 'Inglês' : 'Espanhol') : '');
}

async function importReview(id, version) {
  const { exam, rows } = await api('/api/exams/' + id + '/review');
  if (version !== routeVersion) return;
  const gaps = rows.filter(row => !row.page || !row.key).length;
  main.innerHTML = `<section class="subpage narrow">${link('#catalogo', icon('left') + ' Voltar ao catálogo', 'back')}
    <h1>Conferir ${escape(examTitle(exam.meta))}</h1>
    <p class="lede">${escape(exam.meta.version)} · ${exam.pageCount} páginas · ${gaps} linhas com extração incompleta</p>
    <form class="panel form-panel" id="review-form">
      <div class="actions">${outbound('/api/exams/' + id + '/booklet', 'Abrir caderno enviado')}${outbound('/api/exams/' + id + '/key', 'Abrir gabarito enviado')}</div>
      <p class="muted">Confira todos os campos contra os PDFs. Se um texto de apoio estiver em outra página, informe essa página também.</p>
      ${exam.meta.essay ? `<label>Página da proposta de redação<input type="number" name="essayPage" required min="1" max="${exam.pageCount}" value="${exam.essayPage ?? ''}"></label>` : ''}
      <div class="table-wrap"><table><thead><tr><th>Questão</th><th>Página</th><th>Página de apoio</th><th>Gabarito</th></tr></thead>
      <tbody>${rows.map(row => `<tr class="${(!row.page || !row.key) ? 'needs-review' : ''}"><th scope="row">${questionLabel(row)}</th>
        <td><input type="number" aria-label="Página da questão ${questionLabel(row)}" name="page-${row.id}" min="1" max="${exam.pageCount}" required value="${row.page ?? ''}"></td>
        <td><input type="number" aria-label="Página de apoio da questão ${questionLabel(row)}" name="support-${row.id}" min="1" max="${exam.pageCount}"></td>
        <td><select required name="key-${row.id}" aria-label="Gabarito da questão ${questionLabel(row)}"><option value="">Conferir</option>${[...((exam.meta.alternatives || 'ABCDE') + 'X')].map(letter => `<option value="${letter}" ${row.key === letter ? 'selected' : ''}>${letter === 'X' ? 'Anulada' : letter}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table></div>
      <label class="check-field"><input required type="checkbox" name="confirmed"> Conferi a sequência, as alternativas, a versão do caderno e a correspondência com o gabarito definitivo.</label>
      <p class="form-error" role="alert"></p><button class="button primary">Disponibilizar simulado</button>
    </form></section>`;
  const form = document.querySelector('#review-form');
  submit(form, async () => {
    const data = new FormData(form);
    await api('/api/exams/' + id + '/review', 'POST', { confirmed: data.has('confirmed'), essayPage: data.get('essayPage'),
      rows: rows.map(row => ({ id: row.id, page: data.get('page-' + row.id), support: data.get('support-' + row.id), key: data.get('key-' + row.id) })) });
    location.hash = '#preparar/' + id;
  });
}

function prepare(id) {
  const exam = catalog.exams.find(item => item.id === id && item.status === 'published');
  if (!exam) throw new Error('Prova indisponível.');
  const { meta } = exam;
  const areas = meta.institution !== 'Inep' ? 'Conhecimentos gerais' : meta.day === 1 ? 'Linguagens e Ciências Humanas' : 'Ciências da Natureza e Matemática';
  main.innerHTML = `<section class="subpage narrow">${link('#catalogo', icon('left') + ' Voltar ao catálogo', 'back')}
    <span class="pill green">Disponível</span><h1>${escape(examTitle(meta))}</h1><p class="lede">${escape(meta.edition)} · ${escape(meta.phase)} · ${escape(meta.version)}</p>
    <form id="start-form" class="panel form-panel"><div class="summary-grid"><div>${icon('timer')}<strong>${durationText(meta.duration)}</strong><small>Duração oficial</small></div>
      <div>${icon('book')}<strong>${meta.count} questões</strong><small>${escape(areas)}</small></div>
      <div>${icon('file')}<strong>${meta.essay ? 'Com redação' : 'Sem redação'}</strong><small>Mesmo tempo de prova</small></div></div>
      <p>A contagem começa ao iniciar. As respostas são salvas automaticamente e a tentativa é entregue quando o prazo termina.</p>
      ${meta.institution === 'Inep' && meta.day === 1 ? `<fieldset><legend>Língua estrangeira</legend><label class="check-field"><input type="radio" name="language" value="en" required> Inglês</label><label class="check-field"><input type="radio" name="language" value="es" required> Espanhol</label></fieldset>` : ''}
      <p class="form-error" role="alert"></p><button class="button primary">Iniciar simulado ${icon('arrow')}</button>
    </form>
    <div class="sources">${outbound(meta.bookletSource, 'Caderno oficial')} <span>Fonte registrada em ${escape(meta.consulted.split('-').reverse().join('/'))}</span></div>
  </section>`;
  const form = document.querySelector('#start-form');
  submit(form, async () => {
    const attempt = await api('/api/exams/' + id + '/start', 'POST', { language: new FormData(form).get('language') });
    location.hash = '#prova/' + attempt.id;
  });
}

function showAttempt(value) {
  active = value;
  offset = value.now - Date.now();
  lastMark = 0;
  dirty = false;
  endPending = false;
  if (value.finished !== null) return resultView(value);
  const { meta } = value.exam;
  main.innerHTML = `<section class="attempt">
    <div class="section-head attempt-head"><div><p class="eyebrow dark">SIMULADO EM ANDAMENTO</p><h1>${escape(examTitle(meta))}</h1><p>${escape(meta.version)}</p></div>
      <button class="button primary" id="finish">Entregar simulado ${icon('arrow')}</button></div>
    <section class="time-panel panel" aria-label="Quadro de tempo">
      <div class="time-readout"><span class="tile-icon">${icon('timer')}</span><div><small>Tempo restante</small><strong id="remaining" role="timer"></strong></div></div>
      <div class="time-marks"><div class="time-caption">Quadro da sala <span>Marcos de 30 minutos</span></div><div id="marks" class="marks"></div></div>
      <div class="time-progress"><small>Progresso</small><strong id="progress"></strong><progress id="progress-bar" max="${value.questions.length}" aria-label="Questões respondidas"></progress></div></section>
    <div class="attempt-grid">
      <div class="question-column"><div class="tab-row">${meta.essay ? '<button type="button" id="questions-tab" class="tab">Questões</button><button type="button" id="essay-tab" class="tab">Redação</button>' : ''}
      <span id="save-status" role="status">Respostas salvas</span></div>
      <article class="panel question-panel" id="question"></article></div>
      <details class="panel map-panel" id="map-container" ${matchMedia('(min-width: 850px)').matches ? 'open' : ''}>
        <summary>${icon('grid')} Mapa de questões</summary><div id="map"></div>
        <div class="map-legend"><span>✓ Respondida</span><span>○ Em branco</span><span>⚑ Revisar</span></div>
      </details>
    </div>
  </section>`;
  document.querySelector('#finish').onclick = () => {
    const blank = active.questions.length - Object.keys(active.answers).length;
    document.querySelector('#confirm-text').textContent = blank
      ? 'Você ainda tem ' + blank + (blank === 1 ? ' questão em branco.' : ' questões em branco.') + ' Suas respostas serão corrigidas ao entregar.'
      : 'Suas respostas serão corrigidas ao entregar.';
    dialog.returnValue = 'cancel';
    dialog.showModal();
  };
  if (meta.essay) {
    document.querySelector('#questions-tab').onclick = () => selectQuestion(active.questions[0].id);
    document.querySelector('#essay-tab').onclick = () => selectQuestion('essay');
  }
  if (!active.current) active.current = value.questions[0].id;
  renderQuestion();
  renderMap();
  tick();
  clockInterval = setInterval(tick, 250);
}

function tick() {
  if (!active || active.finished !== null) return;
  const state = clockState(active.started, active.deadline, Date.now() + offset);
  document.querySelector('#remaining').textContent = state.display;
  if (lastMark !== state.elapsed || !document.querySelector('#marks').childElementCount) {
    lastMark = state.elapsed;
    document.querySelector('#marks').innerHTML = Array.from({ length: Math.floor(state.duration / 30) }, (_, i) => {
      const minute = (i + 1) * 30;
      return `<span class="${minute <= state.elapsed || !state.seconds ? 'elapsed' : ''}" title="${durationText(minute)}">${minute % 60 ? Math.floor(minute / 60) + ':30' : minute / 60 + 'h'}</span>`;
    }).join('');
    if (state.message) toast(state.message);
  }
  if (!state.seconds && !endPending) {
    endPending = true;
    void synchronize(true);
  }
}

function renderMap() {
  const map = document.querySelector('#map');
  const previous = document.activeElement?.dataset?.question;
  map.innerHTML = '<div class="question-map">' + active.questions.map(row => {
    const answered = !!active.answers[row.id];
    const marked = active.marked.includes(row.id);
    return `<button type="button" class="map-number ${answered ? 'answered' : ''} ${marked ? 'marked' : ''}" data-question="${row.id}"
      aria-label="Questão ${row.number}, ${answered ? 'respondida' : 'em branco'}${marked ? ', marcada para revisão' : ''}"
      ${row.id === active.current ? 'aria-current="step"' : ''}>${row.number}<span aria-hidden="true">${marked ? '⚑' : answered ? '✓' : ''}</span></button>`;
  }).join('') + '</div>';
  if (previous) map.querySelector('[data-question="' + previous + '"]')?.focus({ preventScroll: true });
  map.onclick = event => {
    const button = event.target.closest('[data-question]');
    if (button) selectQuestion(button.dataset.question);
  };
  const count = Object.keys(active.answers).length;
  document.querySelector('#progress').textContent = count + ' de ' + active.questions.length + ' respondidas';
  document.querySelector('#progress-bar').value = count;
}

function pageImage(exam, page, label, row) {
  const crop = row?.crop;
  const image = `<img src="/api/exams/${exam.id}/page/${page}" alt="${escape(label)}. Consulte também o PDF original." decoding="async">`;
  const cropStyle = crop ? `style="--ratio:${crop.ratio};--width:${100 / crop.width}%;--left:${-crop.x / crop.width * 100}%;--top:${-crop.y / crop.height * 100}%;"` : '';
  return `<figure class="pdf-page"><a class="${crop ? 'cropped' : ''}" ${cropStyle} href="/api/exams/${exam.id}/booklet#page=${page}" target="_blank" rel="noopener" aria-label="Abrir ${escape(label)} no PDF">${image}</a>
    <figcaption>${outbound('/api/exams/' + exam.id + '/booklet#page=' + page, 'Abrir página ' + page + ' no PDF')}</figcaption>
    ${row?.text ? `<details><summary>Texto extraído da página</summary><p class="essay-text">${escape(row.text)}</p></details>` : ''}</figure>`;
}

function renderQuestion(focus = false) {
  const panel = document.querySelector('#question');
  const isEssay = active.current === 'essay';
  document.querySelector('#questions-tab')?.setAttribute('aria-pressed', String(!isEssay));
  document.querySelector('#essay-tab')?.setAttribute('aria-pressed', String(isEssay));
  if (isEssay) {
    panel.innerHTML = `<h2 tabindex="-1">Redação</h2>${pageImage(active.exam, active.exam.essayPage, 'Proposta de redação')}
      <label for="essay">Seu texto</label><textarea id="essay" rows="12" maxlength="30000" placeholder="Escreva sua redação aqui…"></textarea>`;
    const textarea = panel.querySelector('textarea');
    textarea.value = active.essay;
    textarea.oninput = () => { active.essay = textarea.value; scheduleSave(); };
  } else {
    const index = active.questions.findIndex(row => row.id === active.current);
    const row = active.questions[index];
    const marked = active.marked.includes(row.id);
    panel.innerHTML = `<div class="section-head question-head"><div><p class="eyebrow dark">${escape(row.area)}</p>
      <h2 tabindex="-1">Questão ${questionLabel(row)}</h2></div><button id="flag" class="button secondary" type="button" aria-pressed="${marked}">${icon('flag')} <span>${marked ? 'Marcada para revisão' : 'Marcar para revisão'}</span></button></div>
      ${row.support ? pageImage(active.exam, row.support, 'Texto de apoio') : ''}${pageImage(active.exam, row.page, 'Questão ' + questionLabel(row), row)}
      <fieldset class="answers"><legend>Selecione sua resposta</legend>${[...(active.exam.meta.alternatives || 'ABCDE')].map(letter => `<label class="option">
        <input type="radio" name="answer" value="${letter}" ${active.answers[row.id] === letter ? 'checked' : ''}>
        <span class="letter">${letter}</span><span>${escape(row.options?.[letter] || 'Alternativa ' + letter)}</span></label>`).join('')}</fieldset>
      <button type="button" class="plain" id="clear" ${active.answers[row.id] ? '' : 'disabled'}>Limpar resposta</button>
      <div class="question-actions"><button class="button secondary" id="previous" ${index ? '' : 'disabled'}>${icon('left')} Anterior</button>
      <button class="button primary" id="next" ${index === active.questions.length - 1 ? 'disabled' : ''}>Próxima ${icon('arrow')}</button></div>`;
    panel.querySelector('.answers').onchange = event => {
      active.answers[row.id] = event.target.value;
      panel.querySelector('#clear').disabled = false;
      renderMap();
      scheduleSave();
    };
    panel.querySelector('#clear').onclick = () => { delete active.answers[row.id]; renderQuestion(); renderMap(); scheduleSave(); };
    panel.querySelector('#flag').onclick = () => {
      const index = active.marked.indexOf(row.id);
      if (index === -1) active.marked.push(row.id);
      else active.marked.splice(index, 1);
      const pressed = index === -1;
      panel.querySelector('#flag').setAttribute('aria-pressed', String(pressed));
      panel.querySelector('#flag span').textContent = pressed ? 'Marcada para revisão' : 'Marcar para revisão';
      renderMap();
      scheduleSave();
    };
    panel.querySelector('#previous').onclick = () => selectQuestion(active.questions[index - 1].id);
    panel.querySelector('#next').onclick = () => selectQuestion(active.questions[index + 1].id);
  }
  if (focus) panel.querySelector('h2').focus();
}

function selectQuestion(id) {
  if (active.current === id) return;
  active.current = id;
  renderQuestion(true);
  renderMap();
  scheduleSave();
}

function setSaveStatus(message) {
  const element = document.querySelector('#save-status');
  if (element) element.textContent = message;
}

function scheduleSave() {
  dirty = true;
  setSaveStatus('Salvando…');
  void saveAttempt().catch(() => {});
}

function saveAttempt(finish = false) {
  if (saving) return saving.then(() => saveAttempt(finish));
  if (!active || active.finished !== null || (!dirty && !finish)) return Promise.resolve();
  const snapshot = active;
  dirty = false;
  const { answers, marked, essay, current, revision } = snapshot;
  saving = api('/api/attempts/' + snapshot.id + (finish ? '/finish' : ''), finish ? 'POST' : 'PATCH',
    { answers, marked, essay, current, revision }).then(value => {
    if (active !== snapshot) return;
    offset = value.now - Date.now();
    if (value.finished !== null) {
      clearInterval(clockInterval);
      if (dialog.open) dialog.close();
      showAttempt(value);
      return;
    }
    snapshot.revision = value.revision;
    setSaveStatus(dirty ? 'Salvando…' : 'Respostas salvas');
  }).catch(error => {
    if (active !== snapshot) return;
    dirty = true;
    setSaveStatus('Alterações pendentes');
    toast(error.message, true);
    throw error;
  }).finally(() => { saving = undefined; });
  return saving;
}

async function synchronize(expires = false) {
  const snapshot = active;
  if (!snapshot || snapshot.finished !== null) return;
  try {
    if (!expires) await saveAttempt();
    const value = await api('/api/attempts/' + snapshot.id);
    if (active !== snapshot) return;
    offset = value.now - Date.now();
    if (value.finished !== null) {
      clearInterval(clockInterval);
      if (dialog.open) dialog.close();
      showAttempt(value);
    } else {
      endPending = false;
      tick();
    }
  } catch (error) {
    if (expires) setTimeout(() => { if (active === snapshot) endPending = false; }, 4000);
    toast(error.message);
  }
}

dialog.addEventListener('close', async () => {
  if (dialog.returnValue !== 'finish') return;
  const button = document.querySelector('#finish');
  if (button) button.disabled = true;
  try { await saveAttempt(true); }
  catch { /* The save status announces the error. */ }
  finally { if (button) button.disabled = false; }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && active?.finished === null) {
    tick();
    void synchronize();
  }
});

window.addEventListener('beforeunload', event => {
  if (active?.finished === null && (dirty || saving)) {
    event.preventDefault();
    event.returnValue = '';
  }
});

function statsTable(stats, heading) {
  return `<div class="table-wrap"><table><thead><tr><th>${heading}</th><th>Válidas</th><th>Acertos</th><th>Erros</th><th>Em branco</th><th>Anuladas</th><th>Taxa</th></tr></thead>
    <tbody>${Object.entries(stats).map(([label, row]) => `<tr><th scope="row">${escape(label)}</th><td>${row.total}</td><td>${row.correct}</td><td>${row.wrong}</td><td>${row.blank}</td><td>${row.invalid}</td><td>${percent(row)}</td></tr>`).join('')}</tbody></table></div>`;
}

function resultView(attempt) {
  const { result, exam } = attempt;
  main.innerHTML = `<section class="subpage results">${link('#historico', icon('left') + ' Voltar ao histórico', 'back')}
    <header class="result-banner"><div><p class="eyebrow"><span></span> SIMULADO ENTREGUE</p><h1>${escape(examTitle(exam.meta))}</h1><p>${escape(exam.meta.version)} · ${date(attempt.finished)}</p></div>
    <div class="score"><strong>${percent(result.overall)}</strong><span>${result.overall.correct} de ${result.overall.total} acertos</span></div></header>
    <section class="panel form-panel"><h2>Desempenho por área</h2>
      <p class="muted">${escape(exam.meta.scoring)} ${exam.meta.institution === 'Inep' ? 'A nota oficial do ENEM é calculada pela TRI.' : ''}</p>${statsTable(result.areas, 'Área')}</section>
    <section class="panel form-panel"><h2>Desempenho por dificuldade</h2><p class="muted">Questões sem uma fonte de dificuldade rastreável aparecem como “Sem classificação”.</p>${statsTable(result.difficulty, 'Dificuldade')}</section>
    ${exam.meta.essay ? `<section class="panel form-panel"><h2>Redação</h2><p>${attempt.essay.trim() ? 'Redação entregue, aguardando correção' : 'Redação em branco'}</p>
      ${attempt.essay.trim() ? `<details><summary>Consultar texto entregue</summary><p class="essay-text">${escape(attempt.essay)}</p></details>` : ''}</section>` : ''}
    <section class="panel form-panel"><h2>Revisão de questões</h2><div class="filters review-filters">
      ${[['area','Área',Object.keys(result.areas)],['difficulty','Dificuldade',Object.keys(result.difficulty)],['result','Resultado',Object.keys(statusLabels)]].map(([name,label,options]) => `<label>${label}
        <select data-review-filter="${name}"><option value="">Todos</option>${options.map(option => `<option value="${escape(option)}">${escape(name === 'result' ? statusLabels[option] : option)}</option>`).join('')}</select></label>`).join('')}</div>
      <div id="review-items"></div></section>
    <div class="sources">${outbound(exam.meta.bookletSource, 'Caderno oficial')}${outbound(exam.meta.keySource, 'Gabarito definitivo oficial')}</div>
  </section>`;
  const fieldset = document.querySelector('.review-filters');
  const update = () => {
    const rows = result.review.filter(row => [...fieldset.querySelectorAll('select')].every(select => !select.value || select.value === row[select.dataset.reviewFilter]));
    const list = document.querySelector('#review-items');
    list.innerHTML = rows.map(row => `<details class="review-item" data-id="${row.id}"><summary><b>Questão ${questionLabel(row)}</b> <span>${escape(row.area)}</span><span class="pill ${row.result}">${statusLabels[row.result]}</span></summary>
      <div class="review-body"><p>Sua resposta <strong>${row.answer || 'Em branco'}</strong> · Gabarito <strong>${row.key === 'X' ? 'Questão anulada' : row.key}</strong></p>
      ${outbound(exam.meta.keySource, 'Fonte do gabarito')}<div class="review-pdf"></div></div></details>`).join('') || '<p>Nenhuma questão corresponde a esses filtros.</p>';
    list.querySelectorAll('details').forEach(details => details.addEventListener('toggle', () => {
      const target = details.querySelector('.review-pdf');
      if (!details.open || target.childElementCount) return;
      const row = rows.find(item => item.id === details.dataset.id);
      target.innerHTML = (row.support ? pageImage(exam, row.support, 'Texto de apoio') : '') + pageImage(exam, row.page, 'Questão ' + questionLabel(row), row);
    }));
  };
  fieldset.onchange = update;
  update();
}

routeVersion = 0;
async function render() {
  const version = ++routeVersion;
  clearInterval(clockInterval);
  const [page, id] = (location.hash.slice(1) || 'inicio').split('/');
  navigation(page);
  try {
    if (active?.finished === null) await saveAttempt();
    if (version !== routeVersion) return;
    active = undefined;
    if (page === 'prova') {
      const value = await api('/api/attempts/' + id);
      if (version !== routeVersion) return;
      showAttempt(value);
    } else {
      const value = await api('/api/catalog');
      if (version !== routeVersion) return;
      catalog = value;
      if (page === 'importar') importView();
      else if (page === 'historico') historyView();
      else if (page === 'conferir') await importReview(id, version);
      else if (page === 'preparar') prepare(id);
      else catalogView(page !== 'catalogo');
    }
    window.scrollTo(0, 0);
  } catch (error) {
    if (version !== routeVersion) return;
    main.innerHTML = `<div class="empty"><div><h2>Não foi possível abrir esta página</h2><p>${escape(error.message)}</p></div>${link('#inicio', 'Voltar ao início')}</div>`;
  }
}
window.addEventListener('hashchange', render);
void render();
