import { clockState, durationText } from './clock.js';

const main = document.querySelector('#main');
const nav = document.querySelector('#navigation');
const notice = document.querySelector('#notice');
const dialog = document.querySelector('#confirm');
const iconPaths = {
  star: '<path d="M12 2.8c.5 4.8 4.4 8.7 9.2 9.2-4.8.5-8.7 4.4-9.2 9.2-.5-4.8-4.4-8.7-9.2-9.2 4.8-.5 8.7-4.4 9.2-9.2Z" fill="currentColor" stroke="none"/>',
  chart: '<path d="M4 4v16h16M8 15l4-4 3 2 5-6m-4 0h4v4"/>',
  eye: '<path d="M2.5 12s3.2-5.5 9.5-5.5 9.5 5.5 9.5 5.5-3.2 5.5-9.5 5.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.6"/>',
  eyeOff: '<path d="m3 3 18 18M7.5 7.5C4.2 9 2.5 12 2.5 12s3.2 5.5 9.5 5.5c1.8 0 3.3-.5 4.5-1m-5-10c.2 0 .3 0 .5 0 6.3 0 9.5 5.5 9.5 5.5s-.6 1.1-1.9 2.3"/>',
  logout: '<path d="M10 4H4v16h6m5-4 4-4-4-4m-6 4h10"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  home: '<path d="m3 11 9-7 9 7v9H3zM9 20v-6h6v6"/>',
  book: '<path d="M12 5v15m0-15C9 3 5 3 3 4v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-2-1-6-1-9 1Z"/>',
  history: '<path d="M3 12a9 9 0 1 1 3 6.7M3 6v6h6m3-5v5l4 2"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  left: '<path d="M20 12H5m6-6-6 6 6 6"/>',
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
let user;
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
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('A aplicação precisa estar aberta pelo servidor. Inicie com npm start e abra o endereço indicado no terminal.');
  }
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
  const current = ['preparar', 'prova'].includes(page) ? 'catalogo' : page;
  nav.innerHTML = [['inicio', 'home', 'Início'], ['catalogo', 'book', 'Simulados'], ['historico', 'chart', 'Meu progresso']]
    .map(([id, symbol, label]) => `<a href="#${id}" ${current === id ? 'aria-current="page"' : ''}>${icon(symbol)} ${label}</a>`).join('');
}

function accountNavigation() {
  const account = document.querySelector('#account-nav');
  if (!user) {
    account.innerHTML = `${link('#entrar', 'Entrar', 'button account-login')} ${link('#cadastro', 'Criar conta', 'button primary account-register')}`;
    return;
  }
  const firstName = user.name.trim().split(/\s+/)[0];
  account.innerHTML = `<details class="account-menu">
    <summary><span class="profile-avatar" aria-hidden="true">${escape([...firstName][0]?.toUpperCase())}</span><span class="profile-name">${escape(firstName)}</span>${icon('chevron')}</summary>
    <div class="account-dropdown"><strong>${escape(user.name)}</strong><small>${escape(user.email)}</small>
    ${link('#historico', icon('chart') + ' Meu progresso', 'account-link')}
    <button type="button" class="account-link" id="sign-out">${icon('logout')} Sair da conta</button></div></details>`;
  const button = account.querySelector('#sign-out');
  button.onclick = async () => {
    button.disabled = true;
    try {
      if (active?.finished === null) await saveAttempt();
      ({ user } = await api('/api/auth/logout', 'POST', {}));
      active = undefined;
      toast('Você saiu da sua conta.');
      if (location.hash === '#inicio' || !location.hash) void render();
      else location.hash = '#inicio';
    } catch (error) {
      toast(error.message);
      button.disabled = false;
    }
  };
}

function progressCard() {
  const completed = catalog.attempts.filter(attempt => attempt.result);
  const latest = completed[0];
  const grade = latest?.result.overall;
  const ratio = grade?.total ? Math.round(grade.correct / grade.total * 100) : 0;
  return `<aside class="progress-card" aria-labelledby="progress-heading">
    <div class="progress-heading"><span class="tile-icon">${icon('chart')}</span><h2 id="progress-heading">Meu progresso</h2></div>
    <div class="progress-dial" style="--score:${ratio}%"><span><strong>${grade ? percent(grade) : completed.length}</strong><small>${grade ? 'de acertos' : 'concluídos'}</small></span></div>
    <p>${latest ? escape(examTitle(latest.exam.meta) + ' · último resultado') : 'Seu desempenho aparece aqui depois do primeiro simulado.'}</p>
    ${link('#historico', 'Ver meu histórico ' + icon('arrow'), 'progress-link')}
  </aside>`;
}

function hero() {
  const welcome = user ? 'Olá, ' + escape(user.name.trim().split(/\s+/)[0]) + '!' : 'Seu treino para o ENEM';
  const current = catalog.attempts.find(attempt => attempt.finished === null);
  return `<div class="dashboard-intro">
    <section class="hero" aria-labelledby="hero-heading">
      <div class="hero-copy">
        <p class="hero-kicker">${welcome}</p>
        <h1 id="hero-heading">Pratique hoje.<br> Vá mais longe.</h1>
        <p class="hero-description">Resolva provas oficiais do ENEM, acompanhe o tempo e veja seus acertos na hora.</p>
        ${current
          ? link('#prova/' + current.id, 'Continuar simulado ' + icon('arrow'), 'button primary hero-action')
          : `<button class="button primary hero-action" id="choose-year" type="button">Escolher simulado ${icon('arrow')}</button>`}
      </div>
      <div class="hero-art" aria-hidden="true">
        <span class="mascot-halo"></span>
        <span class="spark spark-large">✦</span><span class="spark spark-small">✦</span>
        <img class="hero-mascot" src="/mascote.webp" width="1243" height="1266" alt="">
      </div>
    </section>
    ${progressCard()}
  </div>`;
}

function authView(register) {
  main.innerHTML = `<section class="auth-layout" aria-labelledby="auth-heading">
    <div class="auth-visual" aria-hidden="true">
      <div class="auth-art-note"><span class="brand-icon">${icon('star')}</span><span>NOTCH<span class="brand-period">.</span></span></div>
      <span class="auth-orbit"></span><span class="spark auth-spark">✦</span><span class="spark auth-spark-two">✦</span>
      <div class="auth-face">
        <div class="auth-eyes"><span class="auth-eye"><i></i></span><span class="auth-eye"><i></i></span></div>
        <div class="auth-smile"></div>
      </div>
    </div>
    <div class="auth-content">
      ${link('#inicio', icon('left') + ' Voltar para o início', 'back')}
      <div class="auth-card">
        <h1 id="auth-heading">${register ? 'Crie sua conta' : 'Bem-vindo de volta!'}</h1>
        <p>${register ? 'Salve seus simulados e acompanhe sua evolução.' : 'Acesse sua conta para continuar seus estudos.'}</p>
        <form id="auth-form" class="auth-form">
          ${register ? '<label for="auth-name">Seu nome<input id="auth-name" name="name" type="text" autocomplete="name" minlength="2" maxlength="80" required placeholder="Como podemos chamar você?"></label>' : ''}
          <label for="auth-email">E-mail<input id="auth-email" name="email" type="email" autocomplete="email" maxlength="254" required placeholder="voce@exemplo.com"></label>
          <label for="auth-password">Senha</label><div class="password-wrap">
            <input id="auth-password" name="password" type="password" autocomplete="${register ? 'new-password' : 'current-password'}" ${register ? 'minlength="8" aria-describedby="password-hint"' : ''} maxlength="256" placeholder="Sua senha" required>
            <button type="button" id="toggle-password" aria-label="Mostrar senha" aria-pressed="false">${icon('eye')}</button>
          </div>
          ${register ? '<small id="password-hint">Use pelo menos 8 caracteres.</small>' : ''}
          <p class="form-error" role="alert"></p>
          <button class="button primary auth-submit" type="submit">${register ? 'Criar minha conta' : 'Entrar'} ${icon('arrow')}</button>
        </form>
        <p class="auth-switch">${register ? 'Já tem uma conta?' : 'Ainda não tem uma conta?'}
          ${link(register ? '#entrar' : '#cadastro', register ? 'Entrar' : 'Crie sua conta', 'source')}</p>
      </div>
      ${link('#catalogo', 'Explorar simulados sem conta', 'auth-guest')}
    </div>
  </section>`;
  const form = document.querySelector('#auth-form');
  const password = form.elements.password;
  const toggle = document.querySelector('#toggle-password');
  toggle.onclick = () => {
    const show = password.type === 'password';
    password.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
    toggle.setAttribute('aria-pressed', String(show));
    toggle.innerHTML = icon(show ? 'eyeOff' : 'eye');
  };
  submit(form, async () => {
    const credentials = Object.fromEntries(new FormData(form));
    ({ user } = await api('/api/auth/' + (register ? 'register' : 'login'), 'POST', credentials));
    toast(register ? 'Sua conta foi criada. Boas-vindas à Notch!' : 'Você entrou na sua conta.');
    location.hash = '#inicio';
  });
}

function activeCard() {
  const attempts = catalog.attempts.filter(item => item.finished === null);
  if (!attempts.length) return '';
  return `<section class="resume-list" aria-label="Simulados em andamento">${attempts.map(current => `<article class="resume panel">
    <span class="tile-icon">${icon('timer')}</span>
    <div><b>Simulado em andamento</b><p>${escape(examTitle(current.exam.meta))} · ${current.answered} de ${current.exam.meta.count} respondidas</p></div>
    ${link('#prova/' + current.id, 'Continuar simulado ' + icon('arrow'), 'button primary')}</article>`).join('')}</section>`;
}

const dayLabel = day => day === 1 ? 'Primeiro dia' : 'Segundo dia';
const areasFor = meta => meta.institution !== 'Inep' ? 'Conhecimentos gerais' : meta.day === 1
  ? 'Linguagens, Ciências Humanas e Redação' : 'Matemática e Ciências da Natureza';

function examCard(exam, personal = false) {
  const { meta } = exam;
  const draft = exam.status === 'draft';
  const current = catalog.attempts.find(attempt => attempt.exam.id === exam.id && attempt.finished === null);
  const href = current ? '#prova/' + current.id : '#' + (draft ? 'conferir/' : 'preparar/') + exam.id;
  const title = personal ? examTitle(meta) : dayLabel(meta.day);
  const action = current ? 'Continuar simulado' : draft ? 'Conferir importação' : 'Fazer simulado';
  return `<article class="exam-card day-${meta.day}">
    <div class="card-top"><span class="tile-icon">${icon(meta.day === 1 ? 'book' : 'file')}</span>
    ${draft || current ? `<span class="pill ${draft ? 'amber' : 'green'}">${draft ? 'Revisão pendente' : 'Em andamento'}</span>` : ''}</div>
    <h3>${escape(title)}</h3><p>${escape(personal ? meta.edition + ' · ' + meta.version : areasFor(meta))}</p>
    <div class="card-meta"><span>${icon('timer')} ${durationText(meta.duration)}</span><span>${icon('file')} ${meta.count} questões</span></div>
    <a class="button secondary start-exam" href="${escape(href)}" aria-label="${escape(action + ' · ' + (personal ? title : 'ENEM ' + meta.year + ' · ' + title))}">${action} ${icon('arrow')}</a>
  </article>`;
}

let selectedYear;
function catalogView(home) {
  const official = catalog.exams.filter(exam => exam.official && exam.status === 'published' && exam.meta.institution === 'Inep');
  const years = [...new Set(official.map(exam => exam.meta.year))].sort((a, b) => b - a);
  selectedYear = years.includes(selectedYear) ? selectedYear : years[0];
  const heading = home ? 'h2' : 'h1';
  main.innerHTML = (home ? hero() : '') + activeCard() + `<section id="catalog-list" class="catalog" aria-labelledby="catalog-heading">
    <div class="section-head catalog-head"><div><${heading} id="catalog-heading" tabindex="-1">Escolha o ano da prova</${heading}><p>Selecione a edição do ENEM e o dia que deseja simular.</p></div></div>
    ${years.length ? `<div class="year-picker" role="group" aria-label="Ano da prova">
      ${years.map(year => `<button type="button" class="year-button" data-year="${year}" aria-pressed="${year === selectedYear}">${year}</button>`).join('')}
      </div><div class="exam-list grid" id="catalog-items"></div>` : `<div class="empty"><span class="tile-icon">${icon('book')}</span><div><h3>Nenhuma edição disponível</h3><p>Recarregue a página para tentar consultar o acervo novamente.</p></div></div>`}
    </section>`;
  document.querySelector('#choose-year')?.addEventListener('click', () => {
    const button = main.querySelector('[data-year="' + selectedYear + '"]');
    (button ?? document.querySelector('#catalog-heading')).focus({ preventScroll: true });
    document.querySelector('#catalog-list').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  });
  if (!years.length) return;
  const list = document.querySelector('#catalog-items');
  const picker = main.querySelector('.year-picker');
  const update = () => {
    for (const button of picker.querySelectorAll('button')) button.setAttribute('aria-pressed', String(Number(button.dataset.year) === selectedYear));
    const exams = official.filter(exam => exam.meta.year === selectedYear).sort((a, b) => a.meta.day - b.meta.day);
    list.innerHTML = exams.map(exam => examCard(exam)).join('');
  };
  picker.addEventListener('click', event => {
    const button = event.target.closest('[data-year]');
    if (!button) return;
    selectedYear = Number(button.dataset.year);
    update();
  });
  update();
}

function personalView() {
  const personal = catalog.exams.filter(exam => !exam.official);
  main.innerHTML = `<section class="subpage">${link('#catalogo', icon('left') + ' Voltar às provas do ENEM', 'back')}
    <div class="section-head"><div><h1>Provas próprias</h1><p>Gerencie as provas que você importou neste navegador.</p></div>
    ${link('#importar', icon('upload') + ' Importar prova', 'button secondary')}</div>
    <div class="grid">${personal.map(exam => examCard(exam, true)).join('') ||
      `<div class="empty"><span class="tile-icon">${icon('file')}</span><div><h3>Nenhuma prova importada</h3><p>As provas oficiais do ENEM já estão disponíveis na página inicial.</p></div></div>`}</div>
  </section>`;
}

function historyView() {
  main.innerHTML = `<section class="subpage"><h1>Histórico de tentativas</h1><p class="lede">Acompanhe seus resultados e percentuais por área ao longo do tempo.</p>${activeCard()}
    <div class="history-list">${catalog.attempts.filter(item => item.result).map(item => `<article class="panel history-card">
      <div><div class="eyebrow dark">${date(item.finished)}</div><h3>${escape(examTitle(item.exam.meta))}</h3>
      <p>${Object.entries(item.result.areas).map(([area, stat]) => escape(area) + ' ' + percent(stat)).join(' · ')}</p></div>
      <strong>${percent(item.result.overall)}</strong>${link('#prova/' + item.id, 'Ver resultado ' + icon('arrow'))}</article>`).join('') ||
      `<div class="empty"><span class="tile-icon">${icon('history')}</span><div><h3>Nenhuma tentativa concluída</h3><p>Seus resultados aparecerão aqui depois da entrega.</p></div>${link('#catalogo', 'Escolher uma prova ' + icon('arrow'), 'button secondary')}</div>`}</div></section>`;
}

function importView() {
  main.innerHTML = `<section class="subpage narrow">${link('#minhas-provas', icon('left') + ' Voltar às provas próprias', 'back')}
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
    form.setAttribute('aria-busy', 'true');
    error.textContent = '';
    try { await callback(); }
    catch (failure) { error.textContent = failure.message; }
    finally {
      button.disabled = false;
      form.removeAttribute('aria-busy');
    }
  };
}

function questionLabel(row) {
  return String(row.number) + (row.language ? ' · ' + (row.language === 'en' ? 'Inglês' : 'Espanhol') : '');
}

async function importReview(id, version) {
  const { exam, rows } = await api('/api/exams/' + id + '/review');
  if (version !== routeVersion) return;
  const gaps = rows.filter(row => !row.page || !row.key).length;
  main.innerHTML = `<section class="subpage narrow">${link('#minhas-provas', icon('left') + ' Voltar às provas próprias', 'back')}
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
  if (!exam) throw new Error('Esta prova não está disponível. Selecione outra edição.');
  const { meta } = exam;
  const current = catalog.attempts.find(attempt => attempt.exam.id === exam.id && attempt.finished === null);
  const back = link(exam.official ? '#catalogo' : '#minhas-provas', icon('left') + ' Escolher outra prova', 'back');
  const needsLanguage = meta.institution === 'Inep' && meta.day === 1;
  main.innerHTML = `<section class="subpage narrow prepare-page">${back}
    <header class="prepare-header"><span class="pill green">${exam.official ? 'Prova oficial' : 'Disponível'}</span>
    <h1>${escape(meta.exam + ' ' + meta.year)}</h1><p>${escape(dayLabel(meta.day) + ' · ' + areasFor(meta))}</p></header>
    ${current ? `<div class="panel form-panel"><p>Você já começou esta prova.</p>
      ${link('#prova/' + current.id, 'Continuar simulado ' + icon('arrow'), 'button primary')}</div>` : `<form id="start-form" class="panel form-panel">
    <div class="summary-grid">
      <div>${icon('timer')}<strong>${durationText(meta.duration)}</strong><small>Duração oficial</small></div>
      <div>${icon('book')}<strong>${meta.count} questões</strong><small>Múltipla escolha</small></div>
      <div>${icon('file')}<strong>${meta.essay ? 'Com redação' : 'Sem redação'}</strong><small>${meta.essay ? 'Incluída na duração' : 'Somente questões'}</small></div></div>
    ${needsLanguage ? `<fieldset class="language-picker"><legend>Língua estrangeira</legend><div class="language-options">
      <label class="option"><input type="radio" name="language" value="en" required> Inglês</label>
      <label class="option"><input type="radio" name="language" value="es" required> Espanhol</label></div></fieldset>` : ''}
    <p class="start-note">${icon('info')} O cronômetro começa ao iniciar. Suas respostas são salvas automaticamente.</p>
    <p class="form-error" role="alert"></p><button class="button primary">Iniciar simulado ${icon('arrow')}</button>
    </form>`}
    <div class="sources">
      ${outbound('/api/exams/' + exam.id + '/booklet', 'Caderno oficial (PDF)')}
      ${meta.consulted ? `<span>Fonte registrada em ${escape(meta.consulted.split('-').reverse().join('/'))}</span>` : ''}
      </div></section>`;
  const form = document.querySelector('#start-form');
  if (form) submit(form, async () => {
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
  if (value.finished !== null) {
    resultView(value);
    window.scrollTo(0, 0);
    return;
  }
  const { meta } = value.exam;
  main.innerHTML = `<section class="attempt">
    <div class="section-head attempt-head"><div><p class="eyebrow dark">SIMULADO EM ANDAMENTO</p><h1>${escape(examTitle(meta))}</h1><p>${escape(dayLabel(meta.day) + ' · ' + meta.version)}</p></div>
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

function questionMaterial(exam, row) {
  return (row.support ? pageImage(exam, row.support, 'Texto de apoio') : '') +
    pageImage(exam, row.page, 'Questão ' + questionLabel(row), row) +
    (row.continuation ?? []).map((segment, index) =>
      pageImage(exam, segment.page, 'Continuação da questão ' + row.number + (index ? ' · parte ' + (index + 2) : ''), segment)).join('');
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
      ${questionMaterial(active.exam, row)}
      <fieldset class="answers"><legend>Selecione sua resposta</legend>${[...(active.exam.meta.alternatives || 'ABCDE')].map(letter => `<label class="option">
        <input type="radio" name="answer" value="${letter}" ${active.answers[row.id] === letter ? 'checked' : ''}>
        <span class="letter" aria-hidden="true">${letter}</span><span>${escape(row.options?.[letter] || 'Alternativa ' + letter)}</span></label>`).join('')}</fieldset>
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
    <div class="sources">${exam.meta.bookletSource ? outbound(exam.meta.bookletSource, 'Caderno oficial') : ''}${exam.meta.keySource ? outbound(exam.meta.keySource, 'Gabarito definitivo oficial') : ''}</div>
  </section>`;
  const fieldset = document.querySelector('.review-filters');
  const update = () => {
    const rows = result.review.filter(row => [...fieldset.querySelectorAll('select')].every(select => !select.value || select.value === row[select.dataset.reviewFilter]));
    const list = document.querySelector('#review-items');
    list.innerHTML = rows.map(row => `<details class="review-item" data-id="${row.id}"><summary><b>Questão ${questionLabel(row)}</b> <span>${escape(row.area)}</span><span class="pill ${row.result}">${statusLabels[row.result]}</span></summary>
      <div class="review-body"><p>Sua resposta <strong>${row.answer || 'Em branco'}</strong> · Gabarito <strong>${row.key === 'X' ? 'Questão anulada' : row.key}</strong></p>
      ${exam.meta.keySource ? outbound(exam.meta.keySource, 'Fonte do gabarito') : ''}<div class="review-pdf"></div></div></details>`).join('') || '<p>Nenhuma questão corresponde a esses filtros.</p>';
    list.querySelectorAll('details').forEach(details => details.addEventListener('toggle', () => {
      const target = details.querySelector('.review-pdf');
      if (!details.open || target.childElementCount) return;
      const row = rows.find(item => item.id === details.dataset.id);
      target.innerHTML = questionMaterial(exam, row);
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
  const authPage = page === 'entrar' || page === 'cadastro';
  document.body.classList.toggle('auth-screen', authPage);
  document.body.dataset.page = page;
  try {
    if (active?.finished === null) await saveAttempt();
    if (version !== routeVersion) return;
    active = undefined;
    if (user === undefined) {
      const session = await api('/api/auth/session');
      if (version !== routeVersion) return;
      user = session.user;
    }
    accountNavigation();
    if (authPage) {
      if (user) {
        location.hash = '#inicio';
        return;
      }
      authView(page === 'cadastro');
    } else if (page === 'prova') {
      const value = await api('/api/attempts/' + id);
      if (version !== routeVersion) return;
      showAttempt(value);
    } else {
      const value = await api('/api/catalog');
      if (version !== routeVersion) return;
      catalog = value;
      if (Object.hasOwn(value, 'user')) {
        user = value.user;
        accountNavigation();
      }
      if (page === 'importar') importView();
      else if (page === 'historico') historyView();
      else if (page === 'minhas-provas') personalView();
      else if (page === 'conferir') await importReview(id, version);
      else if (page === 'preparar') prepare(id);
      else catalogView(page !== 'catalogo');
    }
    window.scrollTo(0, 0);
    if (version > 1) main.focus({ preventScroll: true });
  } catch (error) {
    if (version !== routeVersion) return;
    document.body.classList.remove('auth-screen');
    main.innerHTML = `<div class="empty page-error"><div><h2>Não foi possível abrir esta página</h2><p>${escape(error.message)}</p></div>${link('#inicio', 'Voltar ao início')}</div>`;
  }
}
document.querySelector('#skip-link').onclick = event => {
  event.preventDefault();
  main.focus();
};
window.addEventListener('hashchange', render);
void render();
