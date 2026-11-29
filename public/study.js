import { clockDisplay, durationText } from './clock.js';

export const banks = {
  Inep: { label: 'ENEM', name: 'Exame Nacional do Ensino Médio', pattern: 'lines' },
  FUVEST: { label: 'FUVEST', name: 'Fundação Universitária para o Vestibular', pattern: 'blocks' },
  Comvest: { label: 'Unicamp', name: 'Universidade Estadual de Campinas', pattern: 'dots' },
  Vunesp: { label: 'Unesp', name: 'Vestibular Unesp · Fundação Vunesp', pattern: 'grid' }
};

export function bankFor(meta) {
  return banks[meta.institution] ?? { label: meta.exam, name: meta.institution, pattern: 'lines' };
}

export function phaseFor(meta) {
  if (meta.institution === 'Inep') return meta.day === 1 ? 'Primeiro dia' : 'Segundo dia';
  const phase = meta.phase || 'Prova';
  const multipleDays = meta.day > 1 || formatFor(meta) === 'discursiva' || /(?:2[ªa]|segunda)\s+fase/i.test(phase);
  return meta.day && multipleDays && !/dia\s+\d/i.test(phase) ? phase + ' · Dia ' + meta.day : phase;
}

export function sessionTitle(meta) {
  if (meta.studyKind === 'short') return meta.exam || 'Treino curto';
  if (!meta.year) return meta.exam || 'Prova própria';
  return bankFor(meta).label + ' ' + meta.year + ' · ' + phaseFor(meta);
}

export function formatFor(meta) {
  const format = String(meta.format ?? (meta.essay ? 'mista' : 'objetiva')).toLowerCase();
  if (['discursiva', 'discursivo', 'discursive', 'written', 'open'].includes(format)) return 'discursiva';
  if (['mista', 'misto', 'mixed'].includes(format)) return 'mista';
  return 'objetiva';
}

const formatLabels = { objetiva: 'Objetiva', mista: 'Objetiva + redação', discursiva: 'Discursiva' };

export function catalogRoute(params = {}) {
  const query = new URLSearchParams(params).toString();
  return '#catalogo' + (query ? '?' + query : '');
}

export function returnToCatalog(query = location.hash.split('?')[1]) {
  const params = new URLSearchParams(query);
  const origin = params.get('voltar');
  params.delete('voltar');
  params.delete('modo');
  return origin === 'inicio' ? '#inicio' : catalogRoute(params);
}

const limitFormat = ms => clockDisplay(Math.floor(Math.max(0, ms) / 1000));
const modeLabel = mode => mode === 'free' ? 'Treino livre' : mode === 'legacy' ? 'Registro anterior' : 'Oficial cronometrada';
const dateTime = ms => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(ms);
const number = value => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(value);
const profileBankIds = profile => (profile?.institutions ?? []).filter(id => Object.hasOwn(banks, id));

export function createStudyViews({ main, api, state, icon, escape, link, toast, submit }) {
  const officialExams = () => state().catalog.exams.filter(exam => exam.official && exam.status === 'published');
  const activeFor = id => state().catalog.attempts.find(attempt => attempt.exam.id === id && attempt.finished === null);
  const examHref = (exam, params = {}) => {
    const running = activeFor(exam.id);
    const route = running ? '#prova/' + running.id : '#preparar/' + exam.id;
    const query = new URLSearchParams(params).toString();
    return route + (query ? '?' + query : '');
  };

  function cover(id, year = '') {
    const bank = banks[id] ?? { label: id, name: '', pattern: 'lines' };
    return `<div class="notebook-cover pattern-${bank.pattern}">
      <span class="cover-notch" aria-hidden="true">${icon('star')}</span>
      <span class="cover-label"><strong>${escape(bank.label)}</strong><small>${escape(bank.name)}</small></span>
      ${year ? `<span class="cover-year">${escape(year)}</span>` : ''}
    </div>`;
  }

  function examCard(exam, params = {}) {
    const { meta } = exam;
    const active = activeFor(exam.id);
    const label = active ? 'Continuar prova' : 'Preparar prova';
    return `<article class="library-card">
      ${cover(meta.institution, meta.year)}
      <div class="library-card-body">
        <h3>${escape(phaseFor(meta))}</h3>
        <p>${formatLabels[formatFor(meta)]} · ${escape(meta.count)} ${meta.count === 1 ? 'item' : 'itens'}</p>
        <div class="library-card-action"><span>${icon('timer')} ${durationText(meta.duration)}</span>
          <a class="button secondary start-exam" href="${escape(examHref(exam, params))}" aria-label="${escape(label + ' · ' + sessionTitle(meta))}">${label} ${icon('arrow')}</a></div>
      </div>
    </article>`;
  }

  function budgetCard(exams) {
    let budget = Number(sessionStorage.getItem('notch.studyMinutes')) || 30;
    const defaults = [15, 30, 45, 60, 120, 180, 240, 300, 330, 360];
    const { profile, recommendation } = state();
    return {
      html: `<div class="budget"><label for="study-minutes">Quanto tempo você tem hoje?</label>
        <select id="study-minutes">${defaults.map(minutes => `<option value="${minutes}" ${minutes === budget ? 'selected' : ''}>${durationText(minutes)}</option>`).join('')}</select></div>
        <div id="budget-choice" class="budget-choice" aria-live="polite"></div>`,
      bind() {
        const select = main.querySelector('#study-minutes');
        const choice = main.querySelector('#budget-choice');
        const update = () => {
          budget = Number(select.value);
          sessionStorage.setItem('notch.studyMinutes', String(budget));
          const preferred = profileBankIds(profile);
          const eligible = exams.filter(exam => exam.meta.duration <= budget);
          const exam = eligible.find(item => preferred.includes(item.meta.institution)) ?? eligible[0];
          if (exam) {
            choice.innerHTML = `<p><strong>${escape(sessionTitle(exam.meta))}</strong> cabe na sua sessão de hoje.</p>${link(examHref(exam, { voltar: 'inicio' }), 'Preparar prova ' + icon('arrow'), 'button primary')}`;
          } else if (recommendation?.count > 0) {
            choice.innerHTML = `<p>Use ${durationText(budget)} para rever ${escape(recommendation.subject)}.</p>${link(recommendation.href ?? '#revisao', 'Abrir revisão ' + icon('arrow'), 'button primary')}`;
          } else {
            const suggested = exams.find(item => preferred.includes(item.meta.institution)) ?? exams[0];
            choice.innerHTML = suggested
              ? `<p>Faça algumas questões de ${escape(bankFor(suggested.meta).label)} no treino livre.</p>${link(examHref(suggested, { voltar: 'inicio', modo: 'free' }), 'Treinar sem prazo ' + icon('arrow'), 'button primary')}`
              : link('#catalogo', 'Ver todas as provas ' + icon('arrow'), 'button primary');
          }
        };
        select.onchange = update;
        update();
      }
    };
  }

  function homeView() {
    const { catalog, profile, profileData, displayName, recommendation, mission, activeRevision } = state();
    const exams = officialExams().sort((a, b) => b.meta.year - a.meta.year || a.meta.day - b.meta.day);
    const current = catalog.attempts.find(attempt => attempt.finished === null);
    const latest = catalog.attempts[0];
    const expired = latest?.expired && latest.finished !== null ? latest : null;
    const last = catalog.attempts.find(attempt => attempt.result);
    const preferred = profileBankIds(profile);
    const isCurrent = Boolean(current);
    const due = current?.deadline ?? (current && current.started + current.exam.meta.duration * 60000);
    const budget = budgetCard(exams);
    const chosen = preferred.length ? exams.filter(exam => preferred.includes(exam.meta.institution)) : exams;
    const featured = preferred.length
      ? preferred.map(institution => chosen.find(exam => exam.meta.institution === institution)).filter(Boolean)
      : Object.keys(banks).map(institution => chosen.find(exam => exam.meta.institution === institution)).filter(Boolean);
    const exam = current?.exam ?? expired?.exam;
    const currentQuestion = current?.current === 'essay' ? 'Redação' : current ? 'Questão ' + (current.questionNumber ?? String(current.current || (current.exam.meta.institution === 'Inep' && current.exam.meta.day === 2 ? 91 : 1)).match(/\d+/)?.[0] ?? '1') : '';
    const goal = profile?.goal;
    const goalSuffix = goal?.metric === 'percent' ? '%' : ' acertos';
    const goalLine = goal ? (banks[goal.institution]?.label ?? goal.institution) + ' · Alvo ' + number(goal.target) + goalSuffix : '';
    const goalProgress = profileData?.progress?.exam ? number(profileData.progress.value) + goalSuffix + ' alcançados' : '';
    const prompt = recommendation?.count > 0 ? `<strong>${escape(recommendation.subject)}</strong><p>${recommendation.count} ${recommendation.count === 1 ? 'questão para revisar' : 'questões para revisar'}.</p>` :
      last ? '<p>Abra seus cadernos para revisar os erros das provas.</p>' : '<p>Seus erros vão aparecer nos cadernos depois da primeira prova.</p>';
    main.innerHTML = `<div class="study-home">
      <div class="study-intro">
        <section class="study-ticket" aria-labelledby="study-title">
          <div class="study-ticket-copy">
            <p class="ticket-kicker">${isCurrent ? 'Missão em andamento' : expired ? 'Prazo encerrado' : 'Estação Notch'}</p>
            <h1 id="study-title">${exam ? escape(sessionTitle(exam.meta)) : displayName ? 'Qual é sua missão hoje, ' + escape(displayName) + '?' : 'Pronto para decolar?'}</h1>
            ${isCurrent ? `<div class="ticket-meta"><span>${icon('book')} ${escape(currentQuestion)}</span>
              <span>${icon('check')} ${current.answered} ${current.answered === 1 ? 'resposta salva' : 'respostas salvas'}</span>
              ${current.mode !== 'free' && due ? `<span>${icon('timer')} Prazo até ${dateTime(due)}</span>` : '<span>Treino livre</span>'}</div>
              ${link('#prova/' + current.id, 'Continuar prova ' + icon('arrow'), 'button primary')}`
              : expired ? `<p>Confira o resultado com as respostas salvas até o prazo.</p>${link('#prova/' + expired.id, 'Ver resultado ' + icon('arrow'), 'button primary')}` : budget.html}
            <div class="ticket-links">${link('#catalogo?todas=1', 'Ver todas as provas', 'ticket-library')}
              ${link('#guia', profile?.tourCompleted ? 'Rever o guia da estrela' : 'Guia da estrela', 'ticket-library')}</div>
          </div>
          <span class="ticket-notch" aria-hidden="true">${icon('star')}</span>
          <div class="ticket-crew" aria-hidden="true">
            <span class="crew-orbit"></span><span class="crew-spark">✦</span>
            <img src="/astronauta.webp" alt="" width="768" height="768" class="ticket-astronaut">
            <img src="/mascote.webp" alt="" width="1243" height="1266" class="ticket-mascot">
          </div>
        </section>
        <aside class="study-side">
          <section class="study-side-note"><h2>${icon('flag')} Minha meta</h2>
            <p>${profile?.goalNote ? escape(profile.goalNote) : goalLine ? escape(goalLine) : 'Defina o que você quer alcançar.'}</p>
            ${goalLine && profile?.goalNote ? `<p>${escape(goalLine)}</p>` : ''}
            ${goalProgress ? `<p><strong>${escape(goalProgress)}</strong></p>` : ''}
            ${link('#perfil', profile?.goalNote || goal ? 'Acompanhar meta' : 'Definir meta', 'source')}</section>
          <section class="study-side-note review-note"><img src="/mascote-revisao.webp" width="640" height="640" alt="">
            <h2>${icon('book')} Vale revisar</h2>${prompt}
            ${link(activeRevision ? '#revisao/' + activeRevision.id : recommendation?.href ?? '#revisao', activeRevision ? 'Retomar revisão' : recommendation?.count > 0 ? 'Rever questões' : 'Abrir cadernos', 'source')}
            ${mission ? `<p class="weekly-mission"><strong>${mission.recovered >= mission.target ? 'Selo da semana conquistado' : 'Missão da semana'}</strong><br>${mission.recovered} de ${mission.target} recuperadas · ${escape(mission.subject)}</p>` : ''}
            </section>
        </aside>
      </div>
      <section class="study-featured">
        <div class="section-head"><div><h2>${preferred.length ? 'Provas para você' : 'Provas verificadas'}</h2>
          <p>${preferred.length ? escape(preferred.map(id => banks[id].label).join(' · ')) : 'Escolha uma sessão oficial para começar.'}</p></div>
          ${link('#catalogo?todas=1', 'Ver todas as provas ' + icon('arrow'), 'button secondary')}</div>
        <div class="library-grid">${featured.map(item => examCard(item, { voltar: 'inicio' })).join('') ||
          '<p class="empty">As bancas escolhidas ainda não têm sessões verificadas.</p>'}</div>
      </section>
      ${last ? `<div class="study-last"><strong>Último resultado</strong><span>${escape(sessionTitle(last.exam.meta))} · ${last.result.overall.total ? number(last.result.overall.correct / last.result.overall.total * 100) + '% nas objetivas' : 'Sem questões objetivas avaliáveis'}</span>${link('#historico', 'Ver histórico ' + icon('arrow'), 'source')}</div>` : ''}
    </div>`;
    if (!exam) budget.bind();
  }

  function libraryView(params) {
    const all = officialExams();
    const institution = params.get('banca');
    const chooseBank = !institution && !params.has('todas') && !params.has('ano');
    const pool = institution ? all.filter(exam => exam.meta.institution === institution) : all;
    const values = [
      ['ano', 'Edição', [...new Set(pool.map(exam => String(exam.meta.year)))].sort((a, b) => Number(b) - Number(a)).map(year => [year, year])],
      ['etapa', 'Etapa ou dia', [...new Set(pool.map(exam => phaseFor(exam.meta)))].map(phase => [phase, phase])],
      ['formato', 'Formato', Object.entries(formatLabels)],
      ['duracao', 'Duração máxima', [60, 120, 180, 240, 300, 330, 360].map(value => [String(value), durationText(value)])]
    ];
    const results = pool.filter(({ meta }) => (!params.get('ano') || String(meta.year) === params.get('ano')) &&
      (!params.get('etapa') || phaseFor(meta) === params.get('etapa')) &&
      (!params.get('formato') || formatFor(meta) === params.get('formato')) &&
      (!params.get('duracao') || meta.duration <= Number(params.get('duracao'))))
      .sort((a, b) => b.meta.year - a.meta.year || a.meta.day - b.meta.day || a.meta.institution.localeCompare(b.meta.institution, 'pt-BR'));
    main.innerHTML = `<section class="subpage library" aria-labelledby="library-title">
      <header class="section-head"><div><h1 id="library-title">Provas</h1><p>Escolha uma banca e encontre a sessão que quer treinar.</p></div>
      <div class="actions">${link('#banco', 'Banco de questões ' + icon('arrow'), 'button primary')}
      ${link('#catalogo?todas=1', 'Ver todas as provas')}</div></header>
      <div class="bank-grid" aria-label="Bancas">${Object.entries(banks).map(([id, bank]) => {
        const count = all.filter(exam => exam.meta.institution === id).length;
        return `<a class="bank-choice" href="${catalogRoute({ banca: id })}" aria-label="${escape(bank.label)}"
          ${institution === id ? 'aria-current="true"' : ''}>${cover(id, '')}<span>${count ? count + (count === 1 ? ' prova' : ' provas') : 'Acervo em conferência'} ${icon('arrow')}</span></a>`;
      }).join('')}</div>
      ${chooseBank ? '' : `<form id="library-filters" class="study-filters">
        ${values.map(([key, title, options]) => `<label for="library-${key}">${title}<select id="library-${key}" name="${key}" aria-label="${title}"><option value="">Todas</option>
          ${options.map(([value, text]) => `<option value="${escape(value)}" ${params.get(key) === value ? 'selected' : ''}>${escape(text)}</option>`).join('')}</select></label>`).join('')}
        ${link(institution ? catalogRoute({ banca: institution }) : '#catalogo?todas=1', 'Limpar filtros', 'button secondary')}</form>
      <p class="filter-summary">${results.length} ${results.length === 1 ? 'prova encontrada' : 'provas encontradas'}</p>
      <div class="library-grid">${results.map(exam => examCard(exam, params)).join('') || '<p class="empty">Nenhuma sessão verificada com esses filtros.</p>'}</div>`}
    </section>`;
    const filters = main.querySelector('#library-filters');
    if (!filters) return;
    filters.onchange = () => {
      const next = new URLSearchParams(institution ? { banca: institution } : { todas: '1' });
      for (const [name, value] of new FormData(filters)) if (value) next.set(name, value);
      location.hash = catalogRoute(next);
    };
  }

  function institutionControls(selected = []) {
    return `<fieldset class="choice-fieldset"><legend>Bancas que você está treinando</legend>
      <div class="bank-checks">${Object.entries(banks).map(([id, bank]) => `<label class="check-field"><input type="checkbox" name="institutions" value="${id}" ${selected.includes(id) ? 'checked' : ''}> ${escape(bank.label)}</label>`).join('')}</div></fieldset>`;
  }

  function onboardingView(profile, fromSignup = false) {
    const next = fromSignup ? '#guia?boasvindas=1' : '#inicio';
    const { displayName } = state();
    main.innerHTML = `<section class="subpage narrow onboarding">
      <header class="onboarding-heading"${fromSignup ? ' data-mission' : ''}><span class="cover-notch" aria-hidden="true">${icon('star')}</span>
      ${fromSignup ? '<img class="preferences-guide" src="/mascote.webp" alt="" width="1243" height="1266">' : ''}
      <h1>Qual prova você quer prestar?</h1><p>${fromSignup && displayName ? escape(displayName) + ', escolha as suas bancas para encontrá-las logo na entrada da estação.' : 'Escolha uma ou mais bancas para ver as provas delas na abertura.'}</p></header>
      <form class="panel form-panel" id="onboarding-form">
        ${institutionControls(profileBankIds(profile))}
        <label>Sua meta em uma frase <span class="muted">(opcional)</span><input name="goalNote" maxlength="140" placeholder="Quero treinar para a Unicamp e a FUVEST." value="${escape(profile?.goalNote)}"></label>
        <p class="form-error" role="alert"></p>
        <div class="actions"><button type="submit" class="button primary">Salvar preferências ${icon('arrow')}</button>${link(next, 'Pular por enquanto', 'button secondary')}</div>
      </form>
    </section>`;
    const form = main.querySelector('#onboarding-form');
    submit(form, async () => {
      const values = new FormData(form);
      await api('/api/profile', 'PATCH', { institutions: values.getAll('institutions'), goalNote: values.get('goalNote') });
      location.hash = next;
    });
  }

  const avatarLabels = { estrela: '✦', livro: '▤', raio: 'ϟ', planeta: '◉' };
  const recordLabels = { percent: 'Melhor percentual', correct: 'Mais acertos', time: 'Melhor tempo' };
  const recordValue = record => record.metric === 'time' ? limitFormat(record.value) :
    number(record.value ?? (record.metric === 'percent' ? record.percent : record.correct)) + (record.metric === 'percent' ? '%' : '');

  function recordCards(records = []) {
    if (!records.length) return '<p class="muted">Sem recordes fixados.</p>';
    return `<div class="record-grid">${records.map(record => `<article class="pinned-record">
      <span class="cover-notch" aria-hidden="true">${icon('star')}</span>
      <p>${recordLabels[record.metric] ?? 'Recorde'}</p><strong>${recordValue(record)}</strong>
      <div>${escape(sessionTitle(record.exam.meta))}</div><small>${dateTime(record.finished)} · ${modeLabel(record.mode)}</small>
    </article>`).join('')}</div>`;
  }

  function profileCard(profile, personalName) {
    const name = personalName || profile.nickname || profile.handle || 'Estudante';
    return `<header class="profile-cover">
      ${profile.bannerImage ? `<img class="profile-cover-image" src="${escape(profile.bannerImage)}" alt="">` : ''}
      ${profile.avatarImage ? `<span class="student-avatar"><img src="${escape(profile.avatarImage)}" alt="" width="90" height="90"></span>` : personalName ? '<span class="student-avatar student-astronaut" aria-hidden="true"><img src="/astronauta.webp" alt="" width="90" height="90"></span>' : `<span class="student-avatar" aria-hidden="true">${avatarLabels[profile.avatar] ?? avatarLabels.estrela}</span>`}
      <div><h1>${escape(name)}</h1>${profile.handle ? `<span class="profile-handle">@${escape(profile.handle)}</span>` : ''}
      ${profile.bio ? `<p>${escape(profile.bio)}</p>` : ''}
      ${profile.goalNote ? `<p><strong>Meta</strong> · ${escape(profile.goalNote)}</p>` : ''}
      <div class="profile-banks">${profileBankIds(profile).map(id => link(catalogRoute({ banca: id }), banks[id].label, 'profile-bank')).join('')}</div></div>
    </header>`;
  }

  function awardsCard(awards) {
    return awards.length ? `<section class="panel form-panel"><h2>Conquistas em destaque</h2>
      <ul class="agenda-awards">${awards.map(award => `<li>${icon('star')}<div><strong>${escape(award.title)}</strong>
      <p>${escape(award.description)}</p></div></li>`).join('')}</ul></section>` : '';
  }

  function pinControls(records, pins) {
    return `<fieldset class="choice-fieldset"><legend>Fixar até três recordes</legend>
      <div class="record-selectors">
        ${Array.from({ length: 3 }, (_, index) => {
          const current = pins[index] ? pins[index].metric + '|' + pins[index].attemptId : '';
          return `<label>Recorde ${index + 1}<select name="record"><option value="">Nenhum</option>
            ${records.map(item => {
              const value = item.metric + '|' + item.attemptId;
              return `<option value="${escape(value)}" ${value === current ? 'selected' : ''}>${escape(recordLabels[item.metric] + ' · ' + sessionTitle(item.exam.meta) + ' · ' + recordValue(item))}</option>`;
            }).join('')}</select></label>`;
        }).join('')}
      </div></fieldset>`;
  }

  function profileEdit(profile, records, awards) {
    const goal = profile.goal ?? {};
    const visibility = profile.visibility ?? {};
    main.innerHTML = `<section class="subpage profile-page narrow">
      ${link('#perfil', icon('left') + ' Voltar ao perfil', 'back')}
      <h1>Editar perfil</h1>
      <form id="profile-form" class="panel form-panel">
        <div class="form-grid">
          <label>Como você gostaria de ser chamado?<input name="preferredName" maxlength="40" value="${escape(profile.preferredName)}"><small>Só você vê este nome na sua conta.</small></label>
          <label>Apelido público<input name="nickname" minlength="2" maxlength="32" value="${escape(profile.nickname)}"><small>Use letras, números, hífens ou sublinhados.</small></label>
          <label>Identificador público<input readonly value="${escape(profile.handle)}"></label>
          <label>Avatar<select name="avatar">${Object.keys(avatarLabels).map(value => `<option value="${value}" ${value === profile.avatar ? 'selected' : ''}>${avatarLabels[value]} ${value}</option>`).join('')}</select></label>
          <label class="wide">Bio<textarea name="bio" maxlength="240" rows="3">${escape(profile.bio)}</textarea></label>
          <label class="wide">Meta em uma frase<input name="goalNote" maxlength="140" value="${escape(profile.goalNote)}"></label>
        </div>
        ${institutionControls(profileBankIds(profile))}
        <fieldset class="choice-fieldset"><legend>Meta mensurável</legend><div class="form-grid">
          <label>Banca<select name="goal-institution"><option value="">Sem meta numérica</option>${Object.entries(banks).map(([id, bank]) => `<option value="${id}" ${id === goal.institution ? 'selected' : ''}>${escape(bank.label)}</option>`).join('')}</select></label>
          <label>Edição (opcional)<input type="number" name="goal-year" min="2000" max="2100" value="${escape(goal.year)}" placeholder="Todas"></label>
          <label>Área (opcional)<input name="goal-area" maxlength="80" value="${escape(goal.area)}" placeholder="Todas"></label>
          <label>Métrica<select name="goal-metric"><option value="percent">Percentual de acertos</option><option value="correct" ${goal.metric === 'correct' ? 'selected' : ''}>Total de acertos</option></select></label>
          <label>Alvo<input type="number" name="goal-target" min="1" max="200" value="${escape(goal.target)}"></label>
        </div></fieldset>
        ${pinControls(records, profile.pins ?? [])}
        ${awards.length ? `<fieldset class="choice-fieldset"><legend>Conquistas em destaque</legend>
          ${awards.map(award => `<label class="check-field"><input name="award" type="checkbox" value="${escape(award.kind)}" ${profile.awardPins.includes(award.kind) ? 'checked' : ''}> ${escape(award.title)}</label>`).join('')}</fieldset>` : ''}
        <fieldset class="choice-fieldset"><legend>Visibilidade pública</legend>
        ${Object.entries({ discoverable: 'Permitir que outras pessoas abram meu perfil', bio: 'Mostrar bio', goal: 'Mostrar meta', institutions: 'Mostrar bancas', records: 'Mostrar recordes fixados', avatar: 'Mostrar foto', banner: 'Mostrar banner', awards: 'Mostrar conquistas fixadas' }).map(([field, label]) => `<label class="check-field"><input name="visibility" value="${field}" type="checkbox" ${visibility[field] ? 'checked' : ''}> ${label}</label>`).join('')}
        <small>Seu e-mail, suas respostas e suas redações ficam privados.</small>
        </fieldset>
        <p class="form-error" role="alert"></p><div class="actions"><button class="button primary" type="submit">Salvar perfil</button>${link('#perfil', 'Cancelar', 'button secondary')}</div>
      </form>
      ${[['avatar', 'Foto do perfil', '512 KiB'], ['banner', 'Banner', '1,5 MiB']].map(([kind, title, size]) => `
      <form class="panel form-panel profile-media-form" data-media="${kind}">
        <h2>${title}</h2><img alt="" ${profile[kind + 'Image'] ? `src="${escape(profile[kind + 'Image'])}"` : 'hidden'}>
        <label>Escolher imagem <input type="file" name="picture" accept="image/png,image/webp" required></label>
        <p class="muted">PNG ou WebP estático de até ${size}.</p>
        <div class="actions"><button class="button secondary" type="submit">Salvar imagem</button>
        <button class="button secondary" type="button" data-remove ${profile[kind + 'Image'] ? '' : 'hidden'}>Remover imagem</button></div>
        <p class="form-error" role="alert"></p>
      </form>`).join('')}
    </section>`;
    for (const media of main.querySelectorAll('[data-media]')) {
      const path = '/api/profile/media/' + media.dataset.media;
      const image = media.querySelector('img');
      const remove = media.querySelector('[data-remove]');
      async function saveImage(method) {
        const value = await api(path, method, method === 'PUT' ? media.elements.picture.files[0] : undefined);
        if (value.url) image.src = value.url;
        else image.removeAttribute('src');
        image.hidden = remove.hidden = !value.url;
        media.reset();
        toast(value.url ? 'Imagem salva.' : 'Imagem removida.');
      }
      submit(media, () => saveImage('PUT'));
      remove.onclick = async () => {
        remove.disabled = true;
        try { await saveImage('DELETE'); }
        catch (error) { media.querySelector('[role="alert"]').textContent = error.message; }
        finally { remove.disabled = false; }
      };
    }
    const form = main.querySelector('#profile-form');
    const enableGoal = () => {
      const selected = Boolean(form.elements['goal-institution'].value);
      for (const input of ['year', 'area', 'metric', 'target']) form.elements['goal-' + input].disabled = !selected;
      form.elements['goal-target'].required = selected;
      form.elements['goal-target'].max = form.elements['goal-metric'].value === 'correct' ? 300 : 100;
    };
    form.elements['goal-institution'].onchange = enableGoal;
    form.elements['goal-metric'].onchange = enableGoal;
    enableGoal();
    submit(form, async () => {
      const values = new FormData(form);
      const visible = values.getAll('visibility');
      const visibility = Object.fromEntries(['discoverable', 'bio', 'goal', 'institutions', 'records', 'avatar', 'banner', 'awards'].map(key => [key, visible.includes(key)]));
      const goal = values.get('goal-institution') ? {
        institution: values.get('goal-institution'), metric: values.get('goal-metric'), target: Number(values.get('goal-target')),
        ...(values.get('goal-year') ? { year: Number(values.get('goal-year')) } : {}),
        ...(values.get('goal-area') ? { area: values.get('goal-area').trim() } : {})
      } : null;
      const pins = [...new Set(values.getAll('record').filter(Boolean))].map(value => {
        const [metric, attemptId] = value.split('|');
        return { metric, attemptId };
      });
      const fields = Object.fromEntries(['preferredName', 'nickname', 'avatar', 'bio', 'goalNote'].map(name => [name, values.get(name)]));
      await api('/api/profile', 'PATCH', { ...fields, institutions: values.getAll('institutions'), goal, pins, visibility, awardPins: values.getAll('award') });
      toast('Perfil salvo.');
      location.hash = '#perfil';
    });
  }

  function profileView(params) {
    const { user, profileData, displayName } = state();
    if (!user || !profileData?.profile) {
      main.innerHTML = `<section class="subpage narrow"><h1>Seu perfil</h1><p class="lede">Use uma conta para definir suas metas e levar seu histórico a outros aparelhos.</p>
        <div class="actions">${link('#entrar', 'Entrar', 'button primary')}${link('#cadastro', 'Criar conta')}${link('#historico', 'Ver histórico neste navegador')}${link('#agenda', 'Agenda')}</div></section>`;
      return;
    }
    const { profile, records = [], awards = [], progress, publicProfile } = profileData;
    const pins = profileData.pinnedRecords ?? [];
    if (params.get('editar')) return profileEdit(profile, records, awards);
    if (params.get('visualizar')) {
      main.innerHTML = `<section class="subpage profile-page">${link('#perfil', icon('left') + ' Voltar ao perfil', 'back')}
        ${publicProfile?.discoverable ? profileCard(publicProfile) + awardsCard(publicProfile.awards ?? []) + '<h2>Recordes públicos</h2>' + recordCards(publicProfile.records) : '<p class="empty">Seu perfil está privado.</p>'}</section>`;
      return;
    }
    main.innerHTML = `<section class="subpage profile-page">
      ${profileCard(profile, displayName)}
      <div class="actions profile-actions">${link('#perfil?editar=1', 'Editar perfil', 'button primary')}
      ${link('#amigos', 'Amigos')}${link('#comunidade', 'Grupos privados')}${link('#perfil?visualizar=1', 'Ver como visitante')}${link('#historico', 'Histórico e progresso')}${link('#recuperacao', 'Segurança')}${link('#guia?voltar=perfil', 'Guia da estrela')}</div>
      <section class="profile-goal"><h2>Meta de desempenho</h2>
        ${profile.goal ? `<p>${escape(banks[profile.goal.institution]?.label ?? profile.goal.institution)}
        ${profile.goal.year ? ' · ' + escape(profile.goal.year) : ''}${profile.goal.area ? ' · ' + escape(profile.goal.area) : ''} · Alvo ${number(profile.goal.target)}${profile.goal.metric === 'percent' ? '%' : ' acertos'}</p>
        ${progress?.exam ? `<progress max="${escape(profile.goal.target)}" value="${escape(progress.value)}" aria-label="Progresso da meta"></progress><p>${number(progress.value)}${profile.goal.metric === 'percent' ? '%' : ' acertos'} · ${escape(sessionTitle(progress.exam.meta))}</p>` : '<p>Aguardando uma tentativa compatível com a meta.</p>'}`
        : `<p>Defina um total de acertos ou um percentual para acompanhar.</p>${link('#perfil?editar=1', 'Definir meta', 'source')}`}</section>
      ${awardsCard(awards.filter(award => profile.awardPins.includes(award.kind)))}
      <section class="profile-records"><h2>Recordes fixados</h2>${recordCards(pins)}</section>
    </section>`;
  }

  async function publicProfileView(handle, isCurrent) {
    const { profile } = await api('/api/profiles/' + encodeURIComponent(handle));
    if (!isCurrent()) return;
    main.innerHTML = `<section class="subpage profile-page">${link('#ranking', icon('left') + ' Voltar ao ranking', 'back')}
      ${profileCard(profile)}
      ${awardsCard(profile.awards ?? [])}
      ${profile.records?.length ? '<section class="profile-records"><h2>Recordes públicos</h2>' + recordCards(profile.records) + '</section>' : ''}
    </section>`;
  }

  function historyView() {
    const { catalog, profileData } = state();
    const attempts = profileData?.history ?? catalog.attempts;
    const chartSessions = new Map();
    const comparisonFor = item => [item.comparison ?? item.exam.id, item.language ?? '', item.mode].join('|');
    for (const attempt of attempts.filter(item => item.result?.overall.total > 0)) {
      const language = attempt.language === 'es' ? ' · Espanhol' : attempt.language === 'en' ? ' · Inglês' : '';
      chartSessions.set(comparisonFor(attempt), sessionTitle(attempt.exam.meta) + language + ' · ' + modeLabel(attempt.mode));
    }
    main.innerHTML = `<section class="subpage history-page">
      ${link('#perfil', icon('left') + ' Voltar ao perfil', 'back')}
      <h1>Histórico e progresso</h1>
      ${chartSessions.size ? `<div class="panel form-panel chart-panel"><h2>Evolução nas objetivas</h2>
        <label>Sessão comparável<select id="history-chart-bank">${[...chartSessions].map(([id, label]) => `<option value="${escape(id)}">${escape(label)}</option>`).join('')}</select></label>
        <div id="history-chart"></div></div>` : ''}
      <div class="history-list">${attempts.map(attempt => {
        const total = attempt.result?.overall.total;
        const elapsed = attempt.elapsedMs ?? attempt.elapsed;
        const score = total > 0 ? number(attempt.result.overall.correct / total * 100) + '%' : attempt.finished ? 'Sem questões objetivas avaliáveis' : 'Em andamento';
        return `<article class="panel history-card"><div>
          <p class="eyebrow dark">${dateTime(attempt.finished ?? attempt.started)} ${attempt.repeated ? ' · Repetição' : ''}</p>
          <h2>${escape(sessionTitle(attempt.exam.meta))}</h2>
          <p>${modeLabel(attempt.mode)}${elapsed != null && attempt.finished ? ' · ' + limitFormat(elapsed) : ''}</p></div>
          <strong>${score}</strong>${link('#prova/' + attempt.id, (attempt.finished ? 'Ver resultado' : 'Continuar prova') + ' ' + icon('arrow'))}</article>`;
      }).join('') || `<div class="empty"><span class="tile-icon">${icon('history')}</span><div><h2>Nenhuma tentativa ainda</h2><p>Comece por uma sessão do catálogo.</p></div>${link('#catalogo', 'Ver provas', 'button secondary')}</div>`}</div>
    </section>`;
    const select = main.querySelector('#history-chart-bank');
    if (!select) return;
    function chart() {
      const entries = attempts.filter(item => comparisonFor(item) === select.value && item.result?.overall.total > 0).reverse();
      const points = entries.map(({ result }, index) => [20 + index * 520 / Math.max(1, entries.length - 1), 132 - 112 * result.overall.correct / result.overall.total]);
      main.querySelector('#history-chart').innerHTML = `<svg class="score-chart" role="img" aria-label="Gráfico de percentual de acertos. A tabela abaixo tem os mesmos valores." viewBox="0 0 560 152">
        <path d="M20 20H540M20 76H540M20 132H540" stroke="#dcdad2" fill="none"/>
        <polyline points="${points.map(point => point.join(',')).join(' ')}" stroke="#214DBC" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        ${points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="#214DBC"/>`).join('')}</svg>
        <div class="table-wrap"><table><thead><tr><th>Data</th><th>Prova</th><th>Acertos nas objetivas</th></tr></thead><tbody>
        ${entries.map(attempt => `<tr><td>${dateTime(attempt.finished)}</td><td>${escape(sessionTitle(attempt.exam.meta))}</td><td>${number(attempt.result.overall.correct / attempt.result.overall.total * 100)}%</td></tr>`).join('')}
        </tbody></table></div>`;
    }
    select.onchange = chart;
    chart();
  }

  function rankingRoute(params) {
    const query = params.toString();
    return '#ranking' + (query ? '?' + query : '');
  }

  async function rankingView(params, isCurrent) {
    const tab = params.get('aba') === 'entregas' ? 'entregas' : 'geral';
    const isResults = tab === 'entregas';
    const filters = new URLSearchParams(params);
    filters.delete('aba');
    filters.delete('posicao');
    const path = '/api/ranking' + (isResults ? '/results' : '');
    let value = await api(path + '?' + filters);
    if (!isCurrent()) return;
    if (!isResults && params.get('posicao') === 'minha' && value.mine?.position) {
      filters.set('page', value.minePage ?? Math.ceil(value.mine.position / value.limit));
      value = await api(path + '?' + filters);
      if (!isCurrent()) return;
    }
    const { rows, total, page, limit, mine, nearby = [] } = value;
    const pages = Math.max(1, Math.ceil(total / limit));
    const tabLink = (id, label) => {
      const next = new URLSearchParams(filters);
      next.delete('page');
      if (id === 'geral') next.delete('aba');
      else next.set('aba', id);
      return link(rankingRoute(next), label, 'button ' + (id === tab ? 'primary' : 'secondary'));
    };
    const move = offset => {
      const next = new URLSearchParams(filters);
      next.set('page', page + offset);
      if (isResults) next.set('aba', tab);
      return rankingRoute(next);
    };
    const student = row => link('#perfil-publico/' + encodeURIComponent(row.handle), escape(row.nickname), 'source');
    const rankingRow = row => `<tr class="${mine?.handle === row.handle ? 'own-rank' : ''}">
      <td data-label="Posição">${row.position}º</td><td data-label="Aluno">${student(row)}</td><td data-label="Pontos">${number(row.points)}</td><td data-label="Sessões">${row.sessions}</td>
      <td><button class="button secondary ranking-detail" type="button" data-handle="${escape(row.handle)}">Ver pontos</button></td></tr>`;
    const resultStatus = row => row.status === 'discursive' || !(row.total > 0) ? 'Sem questões objetivas avaliáveis' :
      number(row.correct) + '/' + number(row.total) + ' · ' + number(row.percent) + '%';
    const years = [...new Set(state().catalog.exams.filter(exam => exam.official).map(item => item.meta.year))].sort((a, b) => b - a);
    main.innerHTML = `<section class="subpage ranking-page"><div class="section-head">
      <div><h1>Ranking</h1><p>Compare resultados de provas oficiais do Notch.</p></div>
      ${mine && !isResults ? link(rankingRoute(new URLSearchParams([...filters, ['posicao', 'minha']])), 'Minha posição', 'button secondary') : ''}</div>
      <div class="actions ranking-tabs">${tabLink('geral', 'Classificação geral')}${tabLink('entregas', 'Resultados das provas')}</div>
      <details class="scoring-help"><summary>Como pontuamos</summary><p>Cada sessão oficial cronometrada vale até 100 pontos. Usamos o percentual de acertos nas questões objetivas válidas e somamos só o melhor resultado de cada sessão. Revisão, treino livre, prova própria e sessão só discursiva ficam fora da soma.</p></details>
      <form class="study-filters" id="ranking-filters">
        <label>Banca<select name="institution"><option value="">Todas</option>${Object.entries(banks).map(([id, bank]) => `<option value="${id}" ${filters.get('institution') === id ? 'selected' : ''}>${escape(bank.label)}</option>`).join('')}</select></label>
        <label>Edição<select name="year"><option value="">Todas</option>${years.map(year => `<option value="${year}" ${filters.get('year') === String(year) ? 'selected' : ''}>${year}</option>`).join('')}</select></label>
        <label>De<input type="date" name="from" value="${escape(filters.get('from'))}"></label>
        <label>Até<input type="date" name="to" value="${escape(filters.get('to'))}"></label>
        ${isResults ? `<label>Modo<select name="mode"><option value="">Todos</option><option value="timed" ${filters.get('mode') === 'timed' ? 'selected' : ''}>Oficial cronometrada</option><option value="free" ${filters.get('mode') === 'free' ? 'selected' : ''}>Treino livre</option></select></label>` : ''}
        <button class="button secondary" type="submit">Filtrar</button>
      </form>
      ${mine && !isResults ? `<section class="ranking-own"><h2>Minha posição</h2>
        <div class="rank-own-line"><strong>${mine.position}º</strong><span>${escape(mine.nickname)}</span><b>${number(mine.points)} pontos</b></div>
        ${nearby.length ? `<p>Por perto · ${nearby.filter(row => row.handle !== mine.handle).map(row => escape(row.position + 'º ' + row.nickname)).join(' · ')}</p>` : ''}
        ${link(rankingRoute(new URLSearchParams([...filters].filter(([key]) => key !== 'page'))), 'Ver líderes', 'source')}</section>` : ''}
      <div class="table-wrap panel"><table class="ranking-table ${isResults ? 'result-ranks' : 'general-ranks'}"><thead>
      ${isResults ? '<tr><th>Aluno</th><th>Prova</th><th>Modo</th><th>Objetivas</th><th>Duração</th><th>Data</th></tr>' : '<tr><th>Posição</th><th>Aluno</th><th>Pontos</th><th>Sessões</th><th>Detalhes</th></tr>'}</thead><tbody>
      ${rows.length ? isResults ? rows.map(row => `<tr><td data-label="Aluno">${student(row)}</td><td data-label="Prova">${escape(sessionTitle(row.exam.meta))}${row.repeated ? '<small class="rank-repeat">Repetição</small>' : '<small class="rank-repeat">Primeira tentativa</small>'}</td><td data-label="Modo">${modeLabel(row.mode)}</td><td data-label="Objetivas">${resultStatus(row)}</td><td data-label="Duração">${row.elapsedMs == null ? '—' : limitFormat(row.elapsedMs)}</td><td data-label="Data">${dateTime(row.finished)}</td></tr>`).join('') : rows.map(rankingRow).join('') : `<tr><td colspan="${isResults ? 6 : 5}">Nenhum registro com esses filtros.</td></tr>`}
      </tbody></table></div>
      <div class="actions pagination">${page > 1 ? link(move(-1), 'Anterior') : ''}<span>Página ${page} de ${pages}</span>${page < pages ? link(move(1), 'Próxima') : ''}</div>
      <dialog id="rank-breakdown"><form method="dialog"><button class="button secondary">Fechar</button></form><div class="rank-breakdown-content"></div></dialog>
    </section>`;
    const form = main.querySelector('#ranking-filters');
    form.onsubmit = event => {
      event.preventDefault();
      const next = new URLSearchParams([...new FormData(form)].filter(([, value]) => value));
      if (isResults) next.set('aba', tab);
      location.hash = rankingRoute(next);
    };
    const popup = main.querySelector('#rank-breakdown');
    for (const button of main.querySelectorAll('.ranking-detail')) button.onclick = async () => {
      const content = popup.querySelector('.rank-breakdown-content');
      content.textContent = 'Carregando…';
      popup.showModal();
      try {
        const { student, breakdown } = await api('/api/ranking/' + encodeURIComponent(button.dataset.handle) + '?' + filters);
        content.innerHTML = `<h2>${escape(student.nickname)}</h2>${breakdown.length ? `<ul>${breakdown.map(row =>
          `<li>${escape(sessionTitle(row.exam.meta))} · ${number(row.points ?? row.percent)} pontos</li>`).join('')}</ul>` : '<p>Nenhuma sessão pontuada.</p>'}`;
      } catch (error) { content.textContent = error.message; }
    };
  }

  async function recoveryView(isCurrent) {
    const { user } = state();
    const [settings, email] = await Promise.all([user ? api('/api/auth/recovery') : null, api('/api/auth/email')]);
    if (!isCurrent()) return;
    main.innerHTML = `<section class="subpage narrow">${link(user ? '#perfil' : '#entrar', icon('left') + ' Voltar', 'back')}
      <h1>Recuperação de acesso</h1>
      <form id="email-access" class="panel form-panel"><h2>E-mail de recuperação</h2>
        ${user ? `<p>${email.verified ? 'Seu e-mail está verificado.' : 'Confirme seu e-mail para poder recuperar a senha.'}</p>`
          : '<label>E-mail cadastrado<input name="email" type="email" autocomplete="email" required></label>'}
        ${email.available && !email.verified ? `<button class="button primary" type="submit">${user ? 'Enviar link de verificação' : 'Solicitar link de recuperação'}</button>` : ''}
        ${!email.available ? '<p class="muted">O envio por e-mail está indisponível. Você pode usar o código de recuperação abaixo.</p>' : ''}
        <p class="form-error" role="alert"></p><p role="status"></p></form>
      <form class="panel form-panel" id="recovery-form"><h2>Código de recuperação</h2>${user
        ? `<p>${settings?.configured ? 'Você já tem um código de recuperação.' : 'Gere um código para recuperar a conta caso esqueça a senha.'} O novo código aparece uma vez e substitui o anterior.</p>
          <label>Confirme sua senha atual<input type="password" name="password" required autocomplete="current-password"></label>
          <p id="recovery-code" class="recovery-code" aria-live="polite"></p>`
        : `<label>E-mail<input type="email" name="email" required autocomplete="email"></label>
          <label>Código de recuperação<input name="code" required autocomplete="one-time-code"></label>
          <label>Nova senha<input type="password" name="password" minlength="8" maxlength="256" required autocomplete="new-password"></label>`}
        <p class="form-error" role="alert"></p><button type="submit" class="button primary">${user ? 'Gerar código' : 'Redefinir senha'}</button></form></section>`;
    const emailForm = main.querySelector('#email-access');
    if (emailForm.querySelector('button')) submit(emailForm, async () => {
      await api('/api/auth/email/' + (user ? 'verify' : 'reset') + '/request', 'POST', Object.fromEntries(new FormData(emailForm)));
      emailForm.querySelector('[role="status"]').textContent = user ? 'Confira sua caixa de entrada.' :
        'Se o endereço estiver verificado, você receberá um link para recuperar a senha.';
    });
    const form = main.querySelector('#recovery-form');
    submit(form, async () => {
      if (user) {
        const { code } = await api('/api/auth/recovery/code', 'POST', { password: form.elements.password.value });
        form.querySelector('#recovery-code').textContent = 'Guarde seu código: ' + code;
      } else {
        await api('/api/auth/recovery/reset', 'POST', Object.fromEntries(new FormData(form)));
        toast('Senha redefinida.');
        location.hash = '#entrar';
      }
    });
  }

  return { homeView, libraryView, onboardingView, profileView, publicProfileView, historyView, rankingView, recoveryView };
}
