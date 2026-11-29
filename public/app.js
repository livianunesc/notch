import { renderFriends } from './social.js';
import { mountAttemptStudio, closeAttemptStudio, flushAttemptStudio, mountResultStudio } from './attempt-studio.js';
import { startAttemptEvents, sampleAttemptEvents, recordAnswerEvent, flushAttemptEvents, stopAttemptEvents } from './attempt-events.js';
import { renderQuestionBank } from './question-bank.js';
import { createAgendaUI } from './agenda.js';
import { renderCommunity, closeCommunity } from './community.js';
import { clockDisplay, clockState, durationText } from './clock.js';
import { answerState, downloadDraft, localDraft, persistDraft, reconcileDraft } from './exam-session.js';
import { createStudyViews, returnToCatalog, sessionTitle } from './study.js';
import { closeSpaceGuide, renderSpaceGuide, renderSpaceGuideReturn } from './space-guide.js';

const main = document.querySelector('#main');
const nav = document.querySelector('#navigation');
const notice = document.querySelector('#notice');
const dialog = document.querySelector('#confirm');
const iconPaths = {
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4Zm5 10v5m-5 1h10M7 6H4v2a4 4 0 0 0 4 4m9-6h3v2a4 4 0 0 1-4 4"/>',
  user: '<circle cx="12" cy="8" r="3.7"/><path d="M5 20v-1.5a4.5 4.5 0 0 1 4.5-4.5h5a4.5 4.5 0 0 1 4.5 4.5V20"/>',
  layers: '<path d="m3 9 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5M3 17l9 5 9-5"/>',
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
const examTitle = sessionTitle;
const agenda = createAgendaUI({ main, api, icon, escape, toast });
const link = (href, content, className = 'button secondary') => `<a class="${className}" href="${escape(href)}">${content}</a>`;
const outbound = (href, text) => `<a class="source" href="${escape(href)}" target="_blank" rel="noopener">${escape(text)} ${icon('external')}</a>`;
const statusLabels = { correct: 'Acerto', wrong: 'Erro', blank: 'Em branco', invalid: 'Anulada' };
let catalog = { exams: [], attempts: [], institutions: {} };
let user, profileData, profileOwner, revisionData;
let stopRevision;
const study = createStudyViews({
  main, api, state: () => ({
    catalog, user, profileData, profile: profileData?.profile, displayName: displayName(),
    recommendation: revisionData?.recommendation && {
      ...revisionData.recommendation, count: revisionData.recommendation.pending,
      href: '#revisao/materia?nome=' + encodeURIComponent(revisionData.recommendation.subject)
    },
    mission: revisionData?.mission, activeRevision: revisionData?.active?.[0]
  }), icon, escape, link, toast, submit
});
let active, clockInterval, toastTimeout, lastMark, offset, saving, dirty, endPending, routeVersion;

for (const node of document.querySelectorAll('[data-icon]')) node.innerHTML = icon(node.dataset.icon);

async function api(path, method = 'GET', data) {
  const options = { method };
  if (data instanceof FormData || data instanceof Blob) options.body = data;
  else if (data !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('A aplicação precisa estar aberta pelo servidor. Inicie com npm start e abra o endereço indicado no terminal.');
  }
  const value = await response.json();
  if (!response.ok) throw Object.assign(new Error(value.error || 'A solicitação falhou.'), { status: response.status });
  return value;
}

function toast(message, persistent = false) {
  clearTimeout(toastTimeout);
  notice.textContent = message;
  notice.classList.toggle('visible', !!message);
  if (message && !persistent) toastTimeout = setTimeout(() => toast(''), 8500);
}

function navigation(page) {
  const current = ['preparar', 'prova', 'provas'].includes(page) ? 'catalogo' : ['historico', 'perfil-publico'].includes(page) ? 'perfil' : page;
  nav.innerHTML = [['inicio', 'home', 'Início'], ['catalogo', 'book', 'Provas'], ['revisao', 'layers', 'Revisão'], ['ranking', 'trophy', 'Ranking'], ['perfil', 'user', 'Perfil']]
    .map(([id, symbol, label]) => `<a href="#${id}" ${current === id ? 'aria-current="page"' : ''}>${icon(symbol)} ${label}</a>`).join('');
}

function displayName() {
  if (!user) return '';
  return (profileOwner === user.email && profileData?.profile?.preferredName) || user.name.trim().split(/\s+/)[0];
}

function accountNavigation() {
  const account = document.querySelector('#account-nav');
  agenda.mountBell();
  if (!user) {
    account.innerHTML = `${link('#entrar', 'Entrar', 'button account-login')} ${link('#cadastro', 'Criar conta', 'button primary account-register')}`;
    return;
  }
  const name = displayName();
  account.innerHTML = `<details class="account-menu">
    <summary aria-label="Conta de ${escape(name)}"><span class="profile-avatar astronaut-avatar" aria-hidden="true"><img src="/astronauta.webp" alt="" width="38" height="38"></span><span class="profile-name">${escape(name)}</span>${icon('chevron')}</summary>
    <div class="account-dropdown"><strong>${escape(name)}</strong><small>${escape(user.email)}</small>
    ${link('#perfil', icon('user') + ' Meu perfil', 'account-link')}
    ${link('#guia?voltar=perfil', icon('star') + ' Guia da estrela', 'account-link')}
    <button type="button" class="account-link" id="sign-out">${icon('logout')} Sair da conta</button></div></details>`;
  const button = account.querySelector('#sign-out');
  button.onclick = async () => {
    button.disabled = true;
    try {
      if (active?.finished === null) {
        await saveAttempt();
        await flushAttemptStudio(active);
        await flushAttemptEvents();
      }
      await agenda.disconnectPush().catch(() => {});
      ({ user } = await api('/api/auth/logout', 'POST', {}));
      profileData = null;
      profileOwner = null;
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

function authView(register) {
  main.innerHTML = `<section class="auth-layout" aria-labelledby="auth-heading">
    <div class="auth-visual" aria-hidden="true">
      <div class="auth-art-note"><span class="brand-icon">${icon('star')}</span><span>NOTCH<span class="brand-period">.</span></span></div>
      <div class="auth-constellation">
        <span class="auth-orbit"></span><span class="auth-orbit auth-orbit-inner"></span>
        <span class="spark auth-spark">✦</span><span class="spark auth-spark-two">✦</span>
        <span class="auth-moonlet"></span>
        <img src="/astronauta.webp" class="auth-astronaut" alt="" width="768" height="768">
      </div>
    </div>
    <div class="auth-content">
      ${link('#inicio', icon('left') + ' Voltar para o início', 'back')}
      <div class="auth-card">
        <h1 id="auth-heading">${register ? 'Comece sua missão' : 'De volta à estação!'}</h1>
        <p>${register ? 'Crie sua conta para fazer simulados e acompanhar sua evolução.' : 'Entre para retomar seus estudos de onde parou.'}</p>
        <form id="auth-form" class="auth-form">
          ${register ? '<label for="auth-name">Seu nome<input id="auth-name" name="name" type="text" autocomplete="name" minlength="2" maxlength="80" required placeholder="Nome da sua conta"></label>' : ''}
          <label for="auth-email">E-mail<input id="auth-email" name="email" type="email" autocomplete="email" maxlength="254" required placeholder="voce@exemplo.com"></label>
          <label for="auth-password">Senha</label><div class="password-wrap">
            <input id="auth-password" name="password" type="password" autocomplete="${register ? 'new-password' : 'current-password'}" ${register ? 'minlength="8" aria-describedby="password-hint"' : ''} maxlength="256" placeholder="Sua senha" required>
            <button type="button" id="toggle-password" aria-label="Mostrar senha" aria-pressed="false">${icon('eye')}</button>
          </div>
          ${register ? `<small id="password-hint">Use pelo menos 8 caracteres.</small>
            <label class="check-field auth-claim"><input type="checkbox" name="claimGuest" checked> Levar meus simulados deste navegador para a conta</label>` :
            link('#recuperacao', 'Esqueci minha senha', 'source')}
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
    if (register) credentials.claimGuest = form.elements.claimGuest.checked;
    ({ user } = await api('/api/auth/' + (register ? 'register' : 'login'), 'POST', credentials));
    profileData = null;
    profileOwner = null;
    if (!register) toast('Você voltou à estação.');
    location.hash = register ? '#apelido?boasvindas=1' : '#inicio';
  });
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

function personalView() {
  const personal = catalog.exams.filter(exam => !exam.official);
  main.innerHTML = `<section class="subpage">${link('#catalogo', icon('left') + ' Voltar às provas do ENEM', 'back')}
    <div class="section-head"><div><h1>Provas próprias</h1><p>Gerencie as provas que você importou neste navegador.</p></div>
    ${link('#importar', icon('upload') + ' Importar prova', 'button secondary')}</div>
    <div class="grid">${personal.map(exam => examCard(exam, true)).join('') ||
      `<div class="empty"><span class="tile-icon">${icon('file')}</span><div><h3>Nenhuma prova importada</h3><p>As provas oficiais do ENEM já estão disponíveis na página inicial.</p></div></div>`}</div>
  </section>`;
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

let confirmed, conflictDraft, draftAvailable = true;

function prepare(id) {
  const exam = catalog.exams.find(item => item.id === id && item.status === 'published');
  if (!exam) throw new Error('Esta prova não está disponível. Selecione outra edição.');
  const { meta } = exam;
  const params = new URLSearchParams(location.hash.split('?')[1]);
  const suggestedMode = params.get('modo') === 'free' ? 'free' : 'timed';
  const current = catalog.attempts.find(attempt => attempt.exam.id === exam.id && attempt.finished === null);
  const back = link(exam.official ? returnToCatalog(params) : '#minhas-provas', icon('left') + ' Voltar às provas', 'back');
  const needsLanguage = meta.institution === 'Inep' && meta.day === 1;
  const format = { objective: 'Objetiva', mixed: 'Mista', discursive: 'Discursiva' }[meta.format] ?? 'Objetiva';
  const areas = meta.areas?.join(', ') || areasFor(meta);
  main.innerHTML = `<section class="subpage narrow prepare-page">${back}
    <header class="prepare-header"><span class="pill green">${exam.official ? 'Prova oficial' : 'Prova própria'}</span>
    <h1>${escape(examTitle(meta))}</h1><p>${escape(areas)}</p></header>
    ${current ? `<div class="panel form-panel"><p>Você já começou esta prova.</p>
      ${link('#prova/' + current.id, 'Continuar prova ' + icon('arrow'), 'button primary')}</div>` : `<form id="start-form" class="panel form-panel">
    <div class="summary-grid">
      <div>${icon('timer')}<strong>${durationText(meta.duration)}</strong><small>Duração oficial</small></div>
      <div>${icon('book')}<strong>${meta.count} questões</strong><small>${format}</small></div>
      <div>${icon('file')}<strong>${meta.essay ? 'Com redação' : 'Sem redação'}</strong><small>Entrega digital</small></div></div>
    ${needsLanguage ? `<fieldset class="language-picker"><legend>Língua estrangeira</legend><div class="language-options">
      <label class="option"><input type="radio" name="language" value="en" required> Inglês</label>
      <label class="option"><input type="radio" name="language" value="es" required> Espanhol</label></div></fieldset>` : ''}
    <fieldset><legend>Modo</legend><div class="language-options">
      <label class="option"><input type="radio" name="mode" value="timed" ${suggestedMode === 'timed' ? 'checked' : ''}> Simulado oficial</label>
      <label class="option"><input type="radio" name="mode" value="free" ${suggestedMode === 'free' ? 'checked' : ''}> Treino livre</label>
    </div></fieldset>
    <p class="start-note">${icon('info')} No simulado, o tempo corre até com a aba fechada. No treino livre, você pode pausar e conferir as objetivas.</p>
    <p class="muted">${exam.official && meta.format !== 'discursive' ? 'O melhor resultado cronometrado desta sessão soma pontos ao ranking da sua conta.' : 'Esta sessão fica no histórico pessoal.'}</p>
    <p class="form-error" role="alert"></p><button class="button primary">Iniciar prova ${icon('arrow')}</button>
    </form>`}
    <div class="sources">
      ${outbound('/api/exams/' + exam.id + '/booklet', 'Caderno original (PDF)')}
      ${meta.applicationDate ? `<span>Aplicada em ${escape(meta.applicationDate.split('-').reverse().join('/'))}</span>` : ''}
    </div></section>`;
  const form = document.querySelector('#start-form');
  if (form) submit(form, async () => {
    const { language, mode } = Object.fromEntries(new FormData(form));
    const attempt = await api('/api/exams/' + id + '/start', 'POST', { language, mode });
    location.hash = '#prova/' + attempt.id + (params.size ? '?' + params.toString() : '');
  });
}

function showAttempt(value) {
  active = value;
  confirmed = answerState(value);
  offset = value.now - Date.now();
  lastMark = -1;
  dirty = false;
  conflictDraft = null;
  endPending = false;
  draftAvailable = true;
  const draft = localDraft(value);
  document.body.classList.toggle('exam-screen', value.finished === null);
  if (value.finished !== null) {
    stopAttemptEvents();
    closeAttemptStudio();
    if (value.awaitingRoom) {
      main.innerHTML = `<section class="subpage narrow"><div class="panel form-panel"><h1>Prova entregue</h1>
        <p>O resultado abre quando todos os participantes entregarem ou quando o prazo da sala acabar.</p>
        <div class="actions">${link('#comunidade/sala/' + value.roomId, 'Voltar à sala', 'button primary')}
        <button class="button secondary" id="refresh-room-result">Atualizar entrega</button></div></div></section>`;
      main.querySelector('#refresh-room-result').onclick = render;
      return;
    }
    resultView(value);
    if (draft && reconcileDraft(draft, confirmed).changed) {
      const banner = document.createElement('aside');
      banner.className = 'panel draft-banner';
      banner.innerHTML = `<p>O resultado usa somente as respostas recebidas pelo servidor. Há um rascunho neste navegador que ficou fora da entrega.</p>
        <button type="button" class="button secondary">Salvar rascunho</button>`;
      banner.querySelector('button').onclick = () => downloadDraft(value, draft);
      main.prepend(banner);
    } else persistDraft(value, confirmed);
    window.scrollTo(0, 0);
    return;
  }
  if (draft) {
    const merged = reconcileDraft(draft, confirmed);
    if (merged.conflict) conflictDraft = draft;
    else if (merged.changed) {
      Object.assign(active, merged.state);
      dirty = true;
    }
  }
  const { meta } = active.exam;
  const timed = value.mode === 'timed';
  const params = new URLSearchParams(location.hash.split('?')[1]);
  main.innerHTML = `<section class="attempt">
    <div class="section-head attempt-head"><div>
      ${link(value.roomId ? '#comunidade/sala/' + value.roomId : meta.studyKind === 'short' ? '#banco' : returnToCatalog(params), icon('left') + ' Sair da sala', 'back')}
      <p class="eyebrow dark">${timed ? 'SIMULADO CRONOMETRADO' : 'TREINO LIVRE'}</p>
      <h1>${escape(examTitle(meta))}</h1><p>${escape(meta.version)}${value.repeated ? ' · Repetição' : ''}</p></div>
      <button class="button primary" id="finish">Entregar prova ${icon('arrow')}</button></div>
    <section class="time-panel panel" aria-label="Quadro de tempo">
      <div class="time-readout"><span class="tile-icon">${icon('timer')}</span><div><small>${timed ? 'Tempo restante' : 'Tempo de foco'}</small>
        <strong id="remaining" role="timer"></strong>${timed ? '<button type="button" class="plain clock-toggle" id="toggle-exact" aria-pressed="false">Mostrar segundos</button>' : ''}</div></div>
      ${timed ? '<div class="time-marks"><div class="time-caption">Quadro da sala <span>Marcos de 30 minutos</span></div><div id="marks" class="marks"></div></div>'
        : `<div class="time-marks"><button type="button" id="practice-timer" class="button secondary">${value.pausedAt === null ? 'Pausar' : 'Retomar treino'}</button></div>`}
      <div class="time-progress"><small>Progresso</small><strong id="progress"></strong><progress id="progress-bar" max="${value.questions.length}" aria-label="Questões respondidas"></progress></div></section>
    <div id="draft-conflict" class="panel draft-banner" hidden></div>
    ${value.pausedAt !== null ? '<p class="draft-banner panel" role="status">Treino pausado. Retome para responder.</p>' : ''}
    <div class="attempt-grid">
      <div class="question-column"><div class="tab-row">${meta.essay ? '<button type="button" id="questions-tab" class="tab">Questões</button><button type="button" id="essay-tab" class="tab">Redação</button>' : ''}
      <span id="save-status" role="status">Salvo</span></div>
      <article class="panel question-panel" id="question"></article></div>
      <details class="panel map-panel" id="map-container" ${matchMedia('(min-width: 850px)').matches ? 'open' : ''}>
        <summary>${icon('grid')} Mapa de questões</summary><div id="map"></div>
        <div class="map-legend"><span>✓ Respondida</span><span>○ Em branco</span><span>⚑ Revisar</span></div>
      </details>
    </div>
  </section>`;
  document.querySelector('#finish').onclick = () => {
    const blank = active.questions.length - answerCount();
    document.querySelector('#confirm-text').textContent = blank
      ? 'Restam ' + blank + (blank === 1 ? ' questão em branco.' : ' questões em branco.')
      : 'Você respondeu a todas as questões.';
    dialog.returnValue = 'cancel';
    dialog.showModal();
  };
  document.querySelector('#toggle-exact')?.addEventListener('click', event => {
    const button = event.currentTarget;
    const show = button.getAttribute('aria-pressed') === 'false';
    button.setAttribute('aria-pressed', String(show));
    button.textContent = show ? 'Ocultar segundos' : 'Mostrar segundos';
    tick();
  });
  document.querySelector('#practice-timer')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const action = active.pausedAt === null ? 'pause' : 'resume';
    button.disabled = true;
    try {
      await flushAttemptEvents();
      await saveAttempt();
      const updated = await api('/api/attempts/' + active.id + '/' + action, 'POST', {});
      clearInterval(clockInterval);
      showAttempt(updated);
      document.querySelector('#practice-timer')?.focus();
    } catch (error) {
      toast(error.message);
      button.disabled = false;
    }
  });
  if (meta.essay) {
    document.querySelector('#questions-tab').onclick = () => selectQuestion(active.questions[0].id);
    document.querySelector('#essay-tab').onclick = () => selectQuestion('essay');
  }
  if (!active.current) active.current = value.questions[0].id;
  startAttemptEvents(active, offset, api);
  renderQuestion();
  renderMap();
  showDraftConflict();
  tick();
  clockInterval = setInterval(tick, 250);
  if (dirty) scheduleSave();
}

function answerCount() {
  return Object.keys(active.answers).length + Object.values(active.openAnswers).filter(text => text.trim()).length;
}

function tick() {
  if (!active || active.finished !== null) return;
  const time = document.querySelector('#remaining');
  if (!time) return;
  const now = Date.now() + offset;
  if (active.mode === 'free') {
    const extra = active.pausedAt === null ? Math.max(0, now - active.now) : 0;
    time.textContent = clockDisplay(Math.floor((active.elapsed + extra) / 1000));
    return;
  }
  const state = clockState(active.started, active.deadline, now);
  const exact = document.querySelector('#toggle-exact').getAttribute('aria-pressed') === 'true';
  time.textContent = exact ? state.display : durationText(Math.ceil(state.seconds / 60));
  const marks = document.querySelector('#marks');
  if (lastMark !== state.elapsed || !marks.childElementCount) {
    lastMark = state.elapsed;
    marks.innerHTML = state.marks.map(mark => `<span class="${mark.cleared ? 'elapsed' : ''}" aria-label="${mark.minutes} minutos, ${mark.cleared ? 'passaram' : 'restam'}">${mark.minutes} min</span>`).join('');
    if (state.message) toast(state.message);
  }
  if (!state.seconds && !endPending) {
    endPending = true;
    setSaveStatus('Prazo encerrado. Consultando entrega…');
    document.querySelector('#question')?.setAttribute('inert', '');
    void synchronize(true);
  }
}

function renderMap() {
  const map = document.querySelector('#map');
  const previous = document.activeElement?.dataset?.question;
  map.innerHTML = '<div class="question-map">' + active.questions.map(row => {
    const answered = !!(active.answers[row.id] || active.openAnswers[row.id]?.trim());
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
  const count = answerCount();
  document.querySelector('#progress').textContent = count + ' de ' + active.questions.length + ' respondidas';
  document.querySelector('#progress-bar').value = count;
}

function questionMaterial(exam, row) {
  const source = row.source ? { id: row.source.examId } : exam;
  const label = row.source?.number ?? questionLabel(row);
  return (row.support ? pageImage(source, row.support, 'Texto de apoio') : '') +
    [...(row.context ?? []), ...(row.supportSections ?? [])].map(segment => pageImage(source, segment.page, 'Texto de apoio', segment)).join('') +
    pageImage(source, row.page, 'Questão ' + label, row) +
    (row.continuation ?? []).map(segment =>
      pageImage(source, segment.page, 'Continuação da questão ' + row.number, segment)).join('');
}

function pageImage(exam, page, label, row) {
  if (!page) return row?.text ? `<p class="essay-text">${escape(row.text)}</p>` : '';
  const crop = row?.crop;
  const image = `<img src="/api/exams/${exam.id}/page/${page}" alt="${escape(label)}. Consulte também o PDF original." decoding="async">`;
  const cropStyle = crop ? `style="--ratio:${crop.ratio};--width:${100 / crop.width}%;--left:${-crop.x / crop.width * 100}%;--top:${-crop.y / crop.height * 100}%;"` : '';
  const href = '/api/exams/' + exam.id + '/booklet#page=' + page;
  return `<figure class="pdf-page"><a class="${crop ? 'cropped' : ''}" ${cropStyle} href="${href}" target="_blank" rel="noopener" aria-label="Ampliar ${escape(label)} no PDF">${image}</a>
    <figcaption>${outbound(href, 'Ampliar página ' + page + ' no PDF')}</figcaption>
    ${row?.text ? `<details><summary>Texto extraído da página</summary><p class="essay-text">${escape(row.text)}</p></details>` : ''}</figure>`;
}

function renderQuestion(focus = false) {
  closeAttemptStudio();
  const panel = document.querySelector('#question');
  const isEssay = active.current === 'essay';
  const blocked = active.pausedAt !== null || endPending || !!conflictDraft;
  const disabled = blocked ? 'disabled' : '';
  document.querySelector('#questions-tab')?.setAttribute('aria-pressed', String(!isEssay));
  document.querySelector('#essay-tab')?.setAttribute('aria-pressed', String(isEssay));
  if (isEssay) {
    panel.innerHTML = `<h2 tabindex="-1">Redação</h2>${pageImage(active.exam, active.exam.essayPage, 'Proposta de redação')}
      <label for="essay">Seu texto</label><textarea id="essay" rows="12" maxlength="30000" ${disabled}></textarea>`;
    const textarea = panel.querySelector('textarea');
    textarea.value = active.essay;
    textarea.oninput = () => { active.essay = textarea.value; scheduleSave(); };
  } else {
    const index = active.questions.findIndex(row => row.id === active.current);
    const row = active.questions[index];
    const marked = active.marked.includes(row.id);
    const open = row.type === 'discursive' || row.type === 'open';
    const free = active.mode === 'free';
    panel.innerHTML = `<div class="section-head question-head"><div><p class="eyebrow dark">${escape(row.subject ?? row.area)}</p>
      <h2 tabindex="-1">Questão ${questionLabel(row)}</h2></div><button id="flag" class="button secondary" type="button" aria-pressed="${marked}" ${disabled}>${icon('flag')} <span>${marked ? 'Marcada para revisão' : 'Marcar para revisão'}</span></button></div>
      <div class="studio-reader">${questionMaterial(active.exam, row)}</div>
      ${open ? `<label for="open-answer">Sua resposta</label><textarea id="open-answer" rows="7" maxlength="6000" ${disabled}></textarea>`
        : `<fieldset class="answers" ${disabled}><legend>Selecione sua resposta</legend>${[...(row.alternatives || active.exam.meta.alternatives || 'ABCDE')].map(letter => `<label class="option">
          <input type="radio" name="answer" value="${letter}" ${active.answers[row.id] === letter ? 'checked' : ''}>
          <span class="letter">${letter}</span><span>${escape(row.options?.[letter] || '')}</span></label>`).join('')}</fieldset>
        <div class="answer-tools">
          <button type="button" class="plain" id="clear" ${blocked || !active.answers[row.id] ? 'disabled' : ''}>Limpar resposta</button>
          ${free ? `<button type="button" class="button secondary" id="practice-check" ${blocked || !active.answers[row.id] ? 'disabled' : ''}>Conferir resposta</button>` : ''}
        </div><p class="answer-feedback" role="status"></p>`}
      <div class="question-actions"><button class="button secondary" id="previous" ${index && !blocked ? '' : 'disabled'}>${icon('left')} Anterior</button>
      <button class="button primary" id="next" ${index === active.questions.length - 1 || blocked ? 'disabled' : ''}>Próxima ${icon('arrow')}</button></div>`;
    if (open) {
      const textarea = panel.querySelector('#open-answer');
      textarea.value = active.openAnswers[row.id] ?? '';
      textarea.oninput = () => { active.openAnswers[row.id] = textarea.value; renderMap(); scheduleSave(); };
    } else {
      const check = panel.querySelector('#practice-check');
      panel.querySelector('.answers').onchange = event => {
        if (active.answers[row.id] !== event.target.value) recordAnswerEvent(active, row.id, event.target.value);
        active.answers[row.id] = event.target.value;
        panel.querySelector('#clear').disabled = false;
        if (check) check.disabled = false;
        panel.querySelector('.answer-feedback').textContent = '';
        renderMap();
        scheduleSave();
      };
      panel.querySelector('#clear').onclick = () => { recordAnswerEvent(active, row.id, null); delete active.answers[row.id]; renderQuestion(); renderMap(); scheduleSave(); };
      if (check) check.onclick = async () => {
        check.disabled = true;
        try {
          await saveAttempt();
          const { feedback } = await api('/api/attempts/' + active.id + '/check', 'POST', { question: row.id });
          const output = panel.querySelector('.answer-feedback');
          if (feedback && active.current === row.id) output.textContent = feedback.invalid ? 'Questão anulada.'
            : (feedback.answer === feedback.key ? 'Resposta correta. ' : 'Vamos conferir. ') + 'Gabarito: ' + feedback.key + '.';
        } catch (error) { toast(error.message); }
        finally { check.disabled = false; }
      };
    }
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
    mountAttemptStudio(panel, { attempt: active, row, api, blocked });
  }
  if (focus) panel.querySelector('h2').focus();
}

function selectQuestion(id) {
  if (active.current === id || active.pausedAt !== null || endPending || conflictDraft) return;
  active.current = id;
  sampleAttemptEvents(active);
  renderQuestion(true);
  renderMap();
  scheduleSave();
}

function setSaveStatus(message) {
  const element = document.querySelector('#save-status');
  if (element) element.textContent = message;
}

function showDraftConflict() {
  const panel = document.querySelector('#draft-conflict');
  if (!panel) return;
  panel.hidden = !conflictDraft;
  if (!conflictDraft) return;
  setSaveStatus('Rascunho pendente');
  panel.innerHTML = `<p>Há respostas diferentes nesta aba e no servidor.</p>
    <button type="button" class="button secondary" data-draft="server">Manter o salvo</button>
    <button type="button" class="button primary" data-draft="local">Aplicar meu rascunho</button>`;
  panel.onclick = event => {
    const choice = event.target.closest('[data-draft]')?.dataset.draft;
    if (!choice || !conflictDraft) return;
    Object.assign(active, choice === 'local' ? reconcileDraft(conflictDraft, confirmed).state : confirmed);
    conflictDraft = null;
    if (!active.current) active.current = active.questions[0].id;
    renderQuestion(true);
    renderMap();
    showDraftConflict();
    scheduleSave();
  };
}

function scheduleSave() {
  dirty = true;
  if (!conflictDraft) draftAvailable = persistDraft(active, confirmed);
  if (conflictDraft) return;
  if (!navigator.onLine) {
    setSaveStatus(draftAvailable ? 'Sem conexão · rascunho neste navegador' : 'Sem conexão · rascunho somente nesta aba');
    return;
  }
  setSaveStatus('Salvando…');
  void saveAttempt().catch(() => {});
}

function saveAttempt(finish = false) {
  if (saving) return saving.then(() => saveAttempt(finish));
  if (!active || active.finished !== null || (!dirty && !finish)) return Promise.resolve();
  if (conflictDraft) return Promise.reject(new Error('Resolva o rascunho pendente antes de entregar.'));
  if (!navigator.onLine) return Promise.reject(new Error('Sem conexão. Reconecte para enviar as respostas.'));
  const snapshot = active;
  const previous = confirmed;
  dirty = false;
  const payload = answerState(snapshot);
  draftAvailable = persistDraft(snapshot, previous);
  saving = api('/api/attempts/' + snapshot.id + (finish ? '/finish' : ''), finish ? 'POST' : 'PATCH', payload).then(value => {
    if (active !== snapshot) return;
    offset = value.now - Date.now();
    if (value.finished !== null) {
      clearInterval(clockInterval);
      if (dialog.open) dialog.close();
      showAttempt(value);
      return;
    }
    confirmed = answerState(value);
    snapshot.revision = value.revision;
    if (!dirty) Object.assign(snapshot, confirmed);
    draftAvailable = persistDraft(snapshot, confirmed);
    setSaveStatus(dirty ? 'Salvando…' : 'Salvo');
  }).catch(async error => {
    if (active !== snapshot) return;
    dirty = true;
    setSaveStatus(!navigator.onLine || error instanceof TypeError
      ? (draftAvailable ? 'Sem conexão · rascunho neste navegador' : 'Sem conexão · rascunho somente nesta aba')
      : 'Alterações pendentes');
    if (error.status === 409) {
      await synchronize(true, { base: previous, state: answerState(snapshot) });
    } else if (!(error instanceof TypeError)) toast(error.message, true);
    throw error;
  }).finally(() => { saving = undefined; });
  return saving;
}

async function synchronize(expires = false, unsaved = null) {
  const snapshot = active;
  if (!snapshot || snapshot.finished !== null) return;
  if (!navigator.onLine) {
    setSaveStatus('Sem conexão · respostas pendentes neste navegador');
    return;
  }
  try {
    if (!expires) await saveAttempt();
    const value = await api('/api/attempts/' + snapshot.id);
    if (active !== snapshot) return;
    offset = value.now - Date.now();
    if (value.finished !== null || value.revision !== snapshot.revision || value.pausedAt !== snapshot.pausedAt) {
      if (unsaved) persistDraft({ ...snapshot, ...unsaved.state }, unsaved.base);
      clearInterval(clockInterval);
      if (dialog.open) dialog.close();
      showAttempt(value);
    } else {
      endPending = false;
      document.querySelector('#question')?.removeAttribute('inert');
      tick();
    }
  } catch (error) {
    if (expires) setTimeout(() => { if (active === snapshot) endPending = false; }, 4000);
  }
}

dialog.addEventListener('close', async () => {
  if (dialog.returnValue !== 'finish') return;
  const button = document.querySelector('#finish');
  if (button) button.disabled = true;
  try {
    const pendingSheets = await flushAttemptStudio(active);
    if (pendingSheets) throw new Error('Há anotações pendentes. Confira o aviso na questão antes de entregar.');
    await flushAttemptEvents();
    await saveAttempt(true);
  }
  catch (error) { toast(error.message); }
  finally { if (button) button.disabled = false; }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && active?.finished === null) {
    tick();
    void synchronize();
  }
});

window.addEventListener('online', () => {
  if (active?.finished === null) {
    endPending = false;
    tick();
    void synchronize(endPending);
  }
});

window.addEventListener('offline', () => {
  if (active?.finished === null) setSaveStatus('Sem conexão · alterações ficam neste navegador');
});

window.addEventListener('beforeunload', event => {
  if (active?.finished === null && dirty && !draftAvailable) {
    event.preventDefault();
    event.returnValue = '';
  }
});

function statsTable(stats, heading) {
  return `<div class="table-wrap"><table><thead><tr><th>${heading}</th><th>Válidas</th><th>Acertos</th><th>Erros</th><th>Em branco</th><th>Anuladas</th><th>Taxa</th></tr></thead>
    <tbody>${Object.entries(stats).map(([label, row]) => `<tr><th scope="row">${escape(label)}</th><td>${row.total}</td><td>${row.correct}</td><td>${row.wrong}</td><td>${row.blank}</td><td>${row.invalid}</td><td>${percent(row)}</td></tr>`).join('')}</tbody></table></div>`;
}

function resultView(attempt) {
  document.body.dataset.page = 'resultado';
  const { result, exam } = attempt;
  const grade = result.overall ?? { total: 0, correct: 0, wrong: 0, blank: 0, invalid: 0 };
  const standout = grade.total > 0 && 100 * grade.correct > 70 * grade.total;
  const ratio = grade.total > 0 ? new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(100 * grade.correct / grade.total) + '%' : null;
  const elapsed = attempt.elapsed ?? attempt.elapsedMs ?? Math.max(0, attempt.finished - attempt.started);
  const displayTime = clockDisplay(Math.floor(Math.max(0, elapsed) / 1000));
  const rows = result.review ?? [];
  const errors = new Map();
  for (const row of rows) if (row.result === 'wrong') {
    const subject = row.subject || (row.language === 'en' ? 'Inglês' : row.language === 'es' ? 'Espanhol' : row.area);
    if (subject) errors.set(subject, 1 + (errors.get(subject) ?? 0));
  }
  const change = result.evolution;
  const keyLink = exam.meta.keySource || exam.meta.keyMirror ? '/api/attempts/' + attempt.id + '/key' : '';
  const discursive = result.discursive ?? [];
  main.innerHTML = `<section class="subpage results">
    <div class="actions">${link('#historico', icon('left') + ' Histórico', 'back')}
      ${attempt.roomId ? link('#comunidade/sala/' + attempt.roomId, 'Relatório da sala', 'back')
        : exam.meta.studyKind === 'short' ? link('#banco', 'Voltar ao banco de questões', 'back') : link(returnToCatalog(), 'Voltar às provas', 'back')}</div>
    <header class="completion-ticket ${standout ? 'earned' : ''}" id="completion">
      <div><p class="ticket-kicker">${attempt.mode === 'free' ? 'Treino livre entregue' : 'Prova entregue'}</p>
        <h1>${escape(examTitle(exam.meta))}</h1>
        <p>${icon('timer')} <time>${displayTime}</time> de prova · ${date(attempt.finished)}</p>
        ${standout ? '<span class="achievement-seal">Destaque Notch · acima de 70%</span>' : ''}
        <div class="actions completion-actions">
          <button type="button" class="button primary" id="open-diagnosis">Ver resultado ${icon('arrow')}</button>
          ${grade.wrong ? '<button type="button" class="button secondary" id="open-errors">Ver meus erros</button>' : ''}
          ${standout ? '<button type="button" class="button secondary" id="save-reward">Salvar cartão</button>' : ''}
          <button type="button" class="button secondary" id="skip-celebration">Pular animação</button>
        </div>
      </div>
      <span class="ticket-notch" aria-hidden="true">${icon('star')}</span>
      <img class="completion-mascot" src="/mascote-entrega.webp" width="640" height="640" alt="">
    </header>
    <section id="diagnosis" class="panel form-panel" aria-labelledby="diagnosis-title">
      <h2 id="diagnosis-title" tabindex="-1">Acertos nas objetivas</h2>
      ${ratio ? `<div class="result-total"><strong>${ratio}</strong><p>${grade.correct} de ${grade.total} questões válidas</p></div>` : '<p>Sem questões objetivas avaliáveis.</p>'}
      ${result.originalScore ? `<p>Resultado original na entrega: ${result.originalScore.correct} de ${result.originalScore.total} acertos. O total acima usa o gabarito retificado.</p>` : ''}
      ${change != null ? `<p>${change > 0 ? '+' : ''}${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(change)} pontos percentuais ante a tentativa comparável anterior.</p>` : ''}
      ${rows.length ? `<div class="diagnosis-counts">${[['correct','Acertos'], ['wrong','Erros'], ['blank','Em branco'], ['invalid','Anuladas']].map(([id, name]) =>
        `<button class="diagnosis-count ${id}" type="button" data-status="${id}"><strong>${grade[id] ?? 0}</strong><span>${name}</span></button>`).join('')}</div>` : ''}
      ${exam.meta.institution === 'Inep' && ratio ? '<p class="muted">Percentual bruto de acertos. A nota oficial do ENEM é calculada pela TRI.</p>' : ''}
    </section>
    ${errors.size ? `<section class="panel form-panel"><h2>Seus erros foram para os cadernos</h2><div class="actions destination-links">${[...errors].map(([subject, count]) =>
      link('#revisao/materia?nome=' + encodeURIComponent(subject), escape(subject) + ' (' + count + ') ' + icon('arrow'))).join('')}</div></section>` : ''}
    ${Object.keys(result.areas ?? {}).length ? `<section class="panel form-panel"><h2>Desempenho por área</h2>
      <p class="muted">${escape(exam.meta.scoring)}</p>${statsTable(result.areas, 'Área')}</section>` : ''}
    ${exam.meta.essay ? `<section class="panel form-panel"><h2>Redação</h2><p>Sem nota de redação</p>
      ${attempt.essay?.trim() ? `<details><summary>Consultar texto entregue</summary><p class="essay-text">${escape(attempt.essay)}</p></details>` : '<p>Redação em branco.</p>'}</section>` : ''}
    ${discursive.length ? `<section class="panel form-panel"><h2>Respostas discursivas</h2>
      ${discursive.map(row => `<details class="review-item"><summary>Questão ${escape(questionLabel(row))} · ${row.answer ? 'Respondida' : 'Em branco'}</summary>
        <div class="review-body">
        <h3>Sua resposta</h3><p class="essay-text">${escape(row.answer || 'Em branco')}</p>
        ${row.expectedAnswer || row.criteria ? `<h3>Resposta esperada ou critérios oficiais</h3><p class="essay-text">${escape(row.expectedAnswer || row.criteria)}</p>` : ''}
        ${keyLink ? outbound(keyLink, 'Critérios ou respostas oficiais (PDF)') : ''}
        <label>Autoavaliação
          <select class="self-assessment" data-question="${escape(row.id)}">
            ${Object.entries({ '': 'Sem autoavaliação', complete: 'Resposta completa', partial: 'Resposta parcial', review: 'Preciso revisar' }).map(([value, label]) =>
              `<option value="${value}" ${row.selfAssessment === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
        </label><p class="assessment-status muted" aria-live="polite"></p>
        </div></details>`).join('')}
      </section>` : ''}
    ${rows.length ? `<section class="panel form-panel" id="review-diagnosis"><h2 tabindex="-1">Questões da prova</h2>
      <div class="filters review-filters">${[['area','Área',Object.keys(result.areas ?? {})],['difficulty','Dificuldade',Object.keys(result.difficulty ?? {})],['result','Resultado',Object.keys(statusLabels)]].map(([name,label,options]) => `<label>${label}
        <select data-review-filter="${name}"><option value="">Todos</option>${options.map(option => `<option value="${escape(option)}">${escape(name === 'result' ? statusLabels[option] : option)}</option>`).join('')}</select></label>`).join('')}</div>
      <div id="review-items"></div></section>` : ''}
    <div class="sources">${exam.documentAvailable ? outbound('/api/exams/' + exam.id + '/booklet', 'Caderno da prova') : ''}${keyLink ? outbound(keyLink, 'Gabarito oficial (PDF)') : ''}${exam.meta.keySource ? outbound(exam.meta.keySource, 'Fonte oficial do gabarito') : ''}</div>
    ${standout ? `<dialog id="reward-dialog" aria-labelledby="reward-heading"><form method="dialog">
      <h2 id="reward-heading">Salvar seu cartão</h2><p>O cartão contém prova, percentual e acertos. Ele será baixado no seu aparelho.</p>
      <label class="check-field" id="reward-nickname-field" hidden><input type="checkbox" name="nickname"> Incluir meu apelido</label>
      <div class="actions"><button class="button secondary" value="cancel">Cancelar</button><button class="button primary" value="save">Baixar cartão</button></div></form></dialog>` : ''}
  </section>`;
  for (const select of main.querySelectorAll('.self-assessment')) {
    let savedRating = select.value;
    select.onchange = async () => {
      const rating = select.value;
      const status = select.closest('.review-body').querySelector('.assessment-status');
      select.disabled = true;
      status.textContent = 'Salvando…';
      try {
        await api('/api/attempts/' + attempt.id + '/self-assessment', 'POST', { question: select.dataset.question, rating });
        savedRating = rating;
        status.textContent = 'Autoavaliação salva.';
      } catch (error) {
        select.value = savedRating;
        status.textContent = error.message;
      } finally { select.disabled = false; }
    };
  }
  const studio = mountResultStudio(main, { attempt, api, questionMaterial: row => questionMaterial(exam, row), labelQuestion: questionLabel });
  const completion = main.querySelector('#completion');
  const skip = main.querySelector('#skip-celebration');
  const jump = selector => {
    const title = main.querySelector(selector);
    title.focus();
    title.scrollIntoView({ block: 'start' });
  };
  skip.onclick = () => {
    completion.classList.add('animation-skipped');
    skip.hidden = true;
  };
  main.querySelector('#open-diagnosis').onclick = () => {
    skip.onclick();
    studio.select('summary');
    jump('#diagnosis-title');
  };
  const fieldset = main.querySelector('.review-filters');
  if (fieldset) {
    const update = () => {
      const entries = rows.filter(row => [...fieldset.querySelectorAll('select')].every(select => !select.value || select.value === row[select.dataset.reviewFilter]));
      const list = main.querySelector('#review-items');
      list.innerHTML = entries.map(row => `<details class="review-item" data-id="${escape(row.id)}"><summary><b>Questão ${escape(questionLabel(row))}</b> <span>${escape(row.subject || row.area)}</span><span class="pill ${escape(row.result)}">${statusLabels[row.result]}</span></summary>
        <div class="review-body"><p>Sua resposta <strong>${escape(row.answer || 'Em branco')}</strong> · Gabarito <strong>${row.key === 'X' ? 'Questão anulada' : escape(row.key)}</strong></p>
        ${exam.meta.keySource ? outbound(exam.meta.keySource, 'Fonte do gabarito') : ''}<div class="review-pdf"></div></div></details>`).join('') || '<p>Nenhuma questão corresponde a esses filtros.</p>';
      for (const details of list.querySelectorAll('details')) details.addEventListener('toggle', () => {
        const target = details.querySelector('.review-pdf');
        if (!details.open || target.childElementCount) return;
        const row = entries.find(entry => entry.id === details.dataset.id);
        target.innerHTML = questionMaterial(exam, row);
        studio.bindQuestion(details, row, target);
      });
    };
    fieldset.onchange = update;
    update();
    const showOnly = status => {
      fieldset.querySelector('[data-review-filter="result"]').value = status;
      update();
      studio.select('questions');
      jump('#review-diagnosis h2');
    };
    for (const button of main.querySelectorAll('[data-status]')) button.onclick = () => showOnly(button.dataset.status);
    main.querySelector('#open-errors')?.addEventListener('click', () => showOnly('wrong'));
  }
  if (!standout) return;
  const reward = main.querySelector('#reward-dialog');
  const label = reward.querySelector('#reward-nickname-field');
  const shareName = reward.querySelector('[name="nickname"]');
  let nickname = '';
  main.querySelector('#save-reward').onclick = async () => {
    reward.returnValue = 'cancel';
    shareName.checked = false;
    label.hidden = true;
    reward.showModal();
    if (user) {
      try { nickname = (await api('/api/profile')).profile?.nickname ?? ''; }
      catch { nickname = ''; }
      label.hidden = !nickname;
    }
  };
  reward.onclose = () => {
    if (reward.returnValue !== 'save') return;
    saveResultCard(examTitle(exam.meta), ratio, grade, shareName.checked ? nickname : '');
  };
}

function saveResultCard(title, ratio, grade, nickname) {
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 1120;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FAF8F2';
  ctx.fillRect(0, 0, 800, 1120);
  ctx.fillStyle = '#FFD34E';
  ctx.fillRect(45, 45, 710, 1030);
  ctx.fillStyle = '#172344';
  ctx.font = 'bold 46px sans-serif';
  ctx.fillText('NOTCH.', 90, 145);
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('Destaque nas objetivas', 90, 250, 620);
  ctx.font = 'bold 37px sans-serif';
  ctx.fillText(title, 90, 345, 620);
  ctx.fillStyle = '#214DBC';
  ctx.font = 'bold 130px sans-serif';
  ctx.fillText(ratio, 84, 575, 630);
  ctx.fillStyle = '#172344';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText(grade.correct + ' de ' + grade.total + ' questões válidas', 90, 655, 620);
  if (nickname) {
    ctx.font = 'bold 31px sans-serif';
    ctx.fillText(nickname, 90, 900, 620);
  }
  canvas.toBlob(blob => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const download = document.createElement('a');
    download.download = 'notch-resultado.png';
    download.href = url;
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }, 'image/png');
}

routeVersion = 0;
function emailLinkView(page, params) {
  const reset = page === 'redefinir-senha';
  const token = params.get('token');
  document.body.classList.toggle('auth-screen', false);
  main.innerHTML = `<section class="subpage narrow"><form class="panel form-panel">
    <h1>${reset ? 'Escolha uma nova senha' : 'Verifique seu e-mail'}</h1>
    ${reset ? '<label>Nova senha<input type="password" name="password" minlength="8" maxlength="256" autocomplete="new-password" required></label>' : ''}
    <div class="actions"><button class="button primary" type="submit">${reset ? 'Redefinir senha' : 'Confirmar e-mail'}</button>
    ${link('#recuperacao', 'Voltar à recuperação')}</div><p role="alert" class="form-error"></p></form></section>`;
  const form = main.querySelector('form');
  submit(form, async () => {
    await api('/api/auth/email/' + (reset ? 'reset' : 'verify') + '/complete', 'POST', {
      token, ...(reset ? { password: form.elements.password.value } : {})
    });
    if (reset) user = null;
    toast(reset ? 'Senha redefinida. Entre novamente.' : 'E-mail verificado.');
    location.replace(user ? '#recuperacao' : '#entrar');
  });
}

async function render() {
  const version = ++routeVersion;
  clearInterval(clockInterval);
  const [route, query] = (location.hash.slice(1) || 'inicio').split('?');
  const [page, id] = route.split('/');
  const params = new URLSearchParams(query);
  stopRevision?.();
  stopRevision = undefined;
  closeSpaceGuide();
  closeCommunity();
  closeAttemptStudio();
  stopAttemptEvents();
  const isCurrent = () => version === routeVersion;
  navigation(page);
  const authPage = page === 'entrar' || page === 'cadastro';
  document.body.classList.toggle('auth-screen', authPage);
  document.body.dataset.page = page;
  document.body.classList.toggle('exam-screen', page === 'prova' && !!active && active.finished === null);
  try {
    if (active?.finished === null) await saveAttempt().catch(() => {});
    if (version !== routeVersion) return;
    active = undefined;
    if (user === undefined) {
      const session = await api('/api/auth/session');
      if (version !== routeVersion) return;
      user = session.user;
    }
    if (!user) accountNavigation();
    if (page === 'verificar-email' || page === 'redefinir-senha') emailLinkView(page, params);
    else if (authPage) {
      if (user) {
        location.hash = '#inicio';
        return;
      }
      authView(page === 'cadastro');
    } else if (page === 'prova') {
      const [value, accountProfile] = await Promise.all([
        api('/api/attempts/' + id),
        user && profileOwner !== user.email ? api('/api/profile').catch(() => null) : profileData
      ]);
      if (version !== routeVersion) return;
      profileData = accountProfile;
      profileOwner = accountProfile ? user?.email : null;
      accountNavigation();
      showAttempt(value);
    } else {
      const value = await api('/api/catalog');
      if (version !== routeVersion) return;
      catalog = value;
      if (Object.hasOwn(value, 'user')) {
        user = value.user;
        if (profileOwner !== user?.email) {
          profileOwner = null;
          profileData = null;
        }
      }
      const profilePage = ['inicio', 'perfil', 'historico', 'preferencias', 'apelido', 'guia'].includes(page);
      if (profilePage || (user && profileOwner !== user.email)) {
        const [profileResult, revisionResult] = await Promise.all([
          user ? api('/api/profile') : null,
          page === 'inicio' ? api('/api/revision').catch(() => null) : null
        ]);
        if (!isCurrent()) return;
        profileData = profileResult;
        profileOwner = profileResult ? user.email : null;
        revisionData = revisionResult;
        const goalArea = profileResult?.profile.goal?.area;
        const subject = goalArea && revisionData?.subjects.find(group => group.name.localeCompare(goalArea, 'pt-BR', { sensitivity: 'base' }) === 0);
        if (subject) {
          revisionData.mission = { subject: subject.name, target: 5, recovered: subject.weekly ?? 0 };
          if (subject.pending) revisionData.recommendation = { subject: subject.name, pending: subject.pending };
        }
      }
      accountNavigation();
      if (page === 'apelido' && !user) {
        location.hash = '#entrar';
        return;
      }
      if (page === 'apelido' || page === 'guia') {
        renderSpaceGuide(main, api, { route: page, profile: profileData?.profile, params,
          fromSignup: params.get('boasvindas') === '1', name: displayName() });
      }
      else if (page === 'importar') importView();
      else if (page === 'historico') study.historyView();
      else if (page === 'perfil') study.profileView(params);
      else if (page === 'perfil-publico') await study.publicProfileView(id, isCurrent);
      else if (page === 'preferencias' && user) study.onboardingView(profileData?.profile, params.get('boasvindas') === '1');
      else if (page === 'ranking') await study.rankingView(params, isCurrent);
      else if (page === 'recuperacao') await study.recoveryView(isCurrent);
      else if (page === 'banco') await renderQuestionBank({ main, api, params, isCurrent, icon, escape, link, toast });
      else if (page === 'agenda') await agenda.page(params, isCurrent);
      else if (page === 'amigos') await renderFriends(main, api, { user, escape, link, icon, isCurrent });
      else if (page === 'comunidade') await renderCommunity(main, api, { route, user, catalog, escape, icon, link, toast, isCurrent });
      else if (page === 'revisao') {
        const { renderRevision, closeRevision } = await import('./revision.js');
        if (!isCurrent()) return;
        stopRevision = closeRevision;
        await renderRevision(main, api, id, params);
      }
      else if (page === 'minhas-provas') personalView();
      else if (page === 'conferir') await importReview(id, version);
      else if (page === 'preparar') prepare(id);
      else if (['catalogo', 'provas'].includes(page)) study.libraryView(params);
      else {
        study.homeView();
        const slot = document.createElement('div');
        slot.className = 'agenda-home-slot';
        const intro = main.querySelector('.study-intro');
        if (intro) intro.after(slot);
        else main.append(slot);
        void agenda.homeCard(slot);
      }
    }
    if (!isCurrent()) return;
    renderSpaceGuideReturn(main, { page, params });
    window.scrollTo(0, 0);
    if (version > 1) main.focus({ preventScroll: true });
  } catch (error) {
    if (version !== routeVersion) return;
    document.body.classList.remove('auth-screen', 'exam-screen');
    document.body.dataset.page = 'erro';
    main.innerHTML = `<div class="empty page-error"><div><h2>Não foi possível abrir esta página</h2><p>${escape(error.message)}</p></div>${link('#inicio', 'Voltar ao início')}</div>`;
  }
}
document.querySelector('#skip-link').onclick = event => {
  event.preventDefault();
  main.focus();
};
window.addEventListener('hashchange', render);
window.addEventListener('pageshow', event => { if (event.persisted) void render(); });
void render();
