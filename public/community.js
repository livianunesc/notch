import { clockDisplay, durationText } from './clock.js';
import { sessionTitle } from './study.js';

const base = '/api/community';
const groupHref = id => '#comunidade/grupo/' + id;
const roomHref = id => '#comunidade/sala/' + id;
const statuses = {
  waiting: 'Sala de espera', active: 'Em prova', cancelled: 'Cancelada', released: 'Resultado liberado',
  pending: 'Convite pendente', accepted: 'Convite aceito', declined: 'Convite recusado',
  delivered: 'Entregue', taking: 'Em prova', ready: 'Pronto', absent: 'Ausente'
};
const languageName = { en: 'Inglês', es: 'Espanhol' };
const format = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
let polling;

function timing(room) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: room.timeZone, dateStyle: 'medium', timeStyle: 'short'
  }).format(room.startsAt) + ' · ' + room.timeZone;
}
function localFieldValue(ms) {
  const value = new Date(ms);
  const displaced = new Date(ms - value.getTimezoneOffset() * 60_000);
  return displaced.toISOString().slice(0, 16);
}

export function closeCommunity() {
  clearInterval(polling);
  polling = undefined;
}

export async function renderCommunity(main, api, { route, user, catalog, escape, icon, link, toast, isCurrent }) {
  closeCommunity();
  const [, page, id] = route.split('/');
  const endpoint = path => base + path;
  const field = (label, content) => `<label>${label}${content}</label>`;
  const status = (value, label = statuses[value]) => `<span class="community-chip state-${escape(value)}">${escape(label)}</span>`;
  const arrow = icon('arrow');
  const errorField = '<p class="form-error" role="alert"></p>';
  const heading = (title, message, actions = '') => `<header class="community-ticket"><span class="ticket-notch" aria-hidden="true">${icon('star')}</span>
    <p class="ticket-kicker">Comunidade</p><h1 tabindex="-1">${title}</h1>
    ${message ? `<p>${message}</p>` : ''}${actions && `<div class="actions">${actions}</div>`}</header>`;
  const panel = (title, content) => `<section class="panel form-panel"><h2>${title}</h2>${content}</section>`;
  const empty = text => `<p class="muted">${text}</p>`;
  const go = href => { location.hash = href; };
  const roomMeta = room => `<div class="community-room-meta"><span>${icon('timer')} ${escape(durationText(room.duration))}</span>
    <span>${escape(room.count)} ${room.count === 1 ? 'item' : 'itens'}</span>
    ${room.language ? `<span>${escape(languageName[room.language])}</span>` : ''}</div>`;
  const countLabel = (count, one, many) => escape(count + ' ' + (count === 1 ? one : many));

  function run(form, work) {
    form?.addEventListener('submit', async event => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      const feedback = form.querySelector('.form-error');
      feedback.textContent = '';
      try { await work(new FormData(form)); }
      catch (error) { feedback.textContent = error.message; }
      finally { submit.disabled = false; }
    });
  }

  function wireAction(button, work) {
    button?.addEventListener('click', async () => {
      button.disabled = true;
      try { await work(); }
      catch (error) { toast(error.message, true); }
      finally { button.disabled = false; }
    });
  }

  const guest = () => heading('Estude com amigos', 'Crie uma conta para marcar provas cronometradas, acompanhar a sala e comparar resultados.',
    link('#entrar', 'Entrar ' + arrow, 'button primary') + link('#cadastro', 'Criar conta'));

  function roomCard(room) {
    return `<article class="panel community-list-card">
        <div class="community-card-top">${status(room.status === 'pending' && room.state === 'waiting' ? 'pending' : room.state)}<span>${escape(room.groupName)}</span></div>
        <h3>${escape(room.title)}</h3><p>${escape(timing(room))}</p>${roomMeta(room)}
        ${link(roomHref(room.id), (room.status === 'pending' ? 'Ver convite' : room.state === 'released' ? 'Ver relatório' : 'Abrir sala') + ' ' + arrow)}
      </article>`;
  }

  async function showIndex() {
    const data = await api(endpoint(''));
    if (!isCurrent()) return;
    main.innerHTML = `<div class="subpage community-page">
      ${heading('Grupos de estudo', 'Marque uma prova, reúna seus amigos e comece no mesmo horário.',
        link('#perfil', icon('left') + ' Perfil', 'button secondary') + link('#amigos', 'Gerenciar amigos'))}
      ${data.invitations.length ? panel('Convites', `<div class="community-grid">${data.invitations.map(roomCard).join('')}</div>`) : ''}
      ${panel('Meus grupos', `<div class="community-grid">${data.groups.map(group => `<article class="panel community-list-card">
          <h3>${escape(group.name)}</h3><p>${countLabel(group.count, 'participante', 'participantes')} · ${escape(group.organizer)}</p>
          ${link(groupHref(group.id), 'Abrir grupo ' + arrow)}
        </article>`).join('') || empty('Seus grupos aparecem aqui depois que você criar um ou aceitar um convite.')}</div>
        <form id="community-new-group" class="community-inline-form">
          ${field('Nome do novo grupo', '<input name="name" type="text" minlength="2" maxlength="80" required>')}
          <button type="submit" class="button primary">Criar grupo</button>${errorField}
        </form>`)}
    </div>`;
    run(main.querySelector('#community-new-group'), async fields => {
      const created = await api(endpoint('/groups'), 'POST', { name: fields.get('name') });
      go(groupHref(created.id));
    });
  }

  function dateFields(value) {
    return field('Início (' + escape(localTimeZone) + ')', `<input name="startsAt" type="datetime-local" required value="${value ? escape(localFieldValue(value)) : ''}">`);
  }

  function formSchedule(fields) {
    return { startsAt: new Date(fields.get('startsAt')).getTime(), timeZone: localTimeZone };
  }

  function scheduleForm(group) {
    const official = catalog.exams.filter(exam => exam.official && exam.status === 'published');
    const options = official.map(exam => `<option value="${escape(exam.id)}">${escape(sessionTitle(exam.meta))}</option>`).join('');
    if (!options) return empty('O catálogo oficial precisa estar disponível para agendar uma sala.');
    return `<form id="community-schedule" class="community-form">
      <div class="form-grid">
        ${field('Caderno oficial', `<select name="examId" required>${options}</select>`)}
        ${field('Formato da sala', '<select name="kind"><option value="full">Prova completa</option><option value="short">Bloco curto</option></select>')}
        <div data-language hidden>${field('Idioma comum', '<select name="language"><option value="en">Inglês</option><option value="es">Espanhol</option></select>')}</div>
        ${dateFields()}
      </div>
      <div class="form-grid" data-short hidden>
        ${field('Matéria', '<select name="subject"><option value="">Todas as disponíveis</option></select>')}
        ${field('Quantidade de questões', '<input name="count" type="number" min="1" max="90" value="5">')}
        ${field('Duração do bloco (minutos)', '<input name="duration" type="number" min="1" value="15">')}
      </div>
      <p data-estimate class="muted" aria-live="polite"></p>
      <fieldset class="community-invite-field"><legend>Convidar amigos</legend>
        ${group.friends.length ? group.friends.map(friend => `<label class="check-field"><input type="checkbox" name="invitee" value="${escape(friend.handle)}">${escape(friend.label)}</label>`).join('') :
          empty('Adicione amigos para enviar convites.') + link('#amigos', 'Abrir amigos', 'source')}
      </fieldset>
      <button type="submit" class="button primary">Agendar sala ${arrow}</button>${errorField}
    </form>`;
  }

  function wireSchedule(group) {
    const form = main.querySelector('#community-schedule');
    if (!form) return;
    const controls = form.elements;
    const language = form.querySelector('[data-language]');
    const short = form.querySelector('[data-short]');
    const estimate = form.querySelector('[data-estimate]');
    let request = 0;
    let detail;
    function updateEstimate() {
      const { meta } = catalog.exams.find(exam => exam.id === controls.examId.value);
      controls.duration.max = meta.duration;
      if (controls.kind.value === 'full') {
        estimate.textContent = countLabel(meta.count, 'item', 'itens') + ' · ' + durationText(meta.duration);
      } else {
        const count = controls.subject.value ? detail?.subjects.find(item => item.subject === controls.subject.value)?.count : detail?.count;
        controls.count.max = count ?? '';
        estimate.textContent = count === undefined ? 'Consultando questões disponíveis…' :
          countLabel(count, 'questão disponível', 'questões disponíveis') + ' no recorte';
      }
    }
    async function update() {
      const token = ++request;
      const { meta } = catalog.exams.find(exam => exam.id === controls.examId.value);
      language.hidden = !(meta.institution === 'Inep' && meta.day === 1);
      short.hidden = controls.kind.value !== 'short';
      controls.count.disabled = controls.duration.disabled = short.hidden;
      detail = undefined;
      updateEstimate();
      if (short.hidden) return;
      try {
        const query = new URLSearchParams({ language: language.hidden ? '' : controls.language.value });
        const data = await api(endpoint('/exams/' + controls.examId.value + '/options?' + query));
        if (!isCurrent() || token !== request) return;
        detail = data;
        const selected = controls.subject.value;
        controls.subject.innerHTML = '<option value="">Todas as disponíveis</option>' + detail.subjects.map(item =>
          `<option value="${escape(item.subject)}">${escape(item.subject)}</option>`).join('');
        if (detail.subjects.some(item => item.subject === selected)) controls.subject.value = selected;
        updateEstimate();
      } catch (error) {
        if (isCurrent() && token === request) estimate.textContent = error.message;
      }
    }
    for (const name of ['examId', 'kind', 'language']) controls[name].onchange = update;
    controls.subject.onchange = updateEstimate;
    void update();
    run(form, async fields => {
      const kind = fields.get('kind');
      const room = await api(endpoint('/groups/' + group.id + '/rooms'), 'POST', {
        ...formSchedule(fields), examId: fields.get('examId'), kind, language: fields.get('language'),
        subject: kind === 'short' ? fields.get('subject') : '',
        duration: kind === 'short' ? Number(fields.get('duration')) : undefined,
        count: kind === 'short' ? Number(fields.get('count')) : undefined, invitees: fields.getAll('invitee')
      });
      go(room.href);
    });
  }

  async function showGroup() {
    const group = await api(endpoint('/groups/' + id));
    if (!isCurrent()) return;
    main.innerHTML = `<div class="subpage community-page">
      ${heading(escape(group.name), 'Organização de ' + escape(group.organizer), link('#comunidade', icon('left') + ' Grupos'))}
      ${panel('Participantes', `<ul class="community-members">${group.members.map(member => `<li><span>${escape(member.label)}</span>
        ${member.organizer ? status('ready', 'Organizador') : ''}</li>`).join('')}</ul>`)}
      ${group.canManage ? `<details class="panel form-panel community-disclosure"><summary>Agendar uma sala</summary>${scheduleForm(group)}</details>` : ''}
      ${panel('Salas do grupo', `<div class="community-grid">${group.rooms.map(roomCard).join('') ||
        empty('Ainda não há salas para você neste grupo.')}</div>`)}
    </div>`;
    wireSchedule(group);
  }

  const roomPath = '/rooms/' + id;
  const reloadRoom = () => api(endpoint(roomPath));
  function settings(room) {
    return `<details class="panel form-panel community-disclosure"><summary>Gerenciar horário e sala</summary>
      <form id="community-move-room" class="community-inline-form">${dateFields(room.startsAt)}
        <button type="submit" class="button secondary">Reagendar</button>${errorField}</form>
      <details class="community-cancel"><summary>Cancelar esta sala</summary>
        <p>Os participantes vão receber uma atualização. O compromisso será retirado da agenda.</p>
        <button type="button" class="button secondary" id="community-confirm-cancel">Confirmar cancelamento</button>
      </details></details>`;
  }

  function draw(record) {
    const drawing = record.drawing;
    const lines = (Array.isArray(drawing.strokes) ? drawing.strokes : []).map(stroke => {
      if (!Array.isArray(stroke.points)) return '';
      const coords = stroke.points.map(point => Array.isArray(point) ? point.slice(0, 2) : [point.x, point.y])
        .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1 && y >= 0 && y <= 1)
        .map(([x, y]) => (1000 * x).toFixed(2) + ',' + (1000 * y).toFixed(2));
      if (!coords.length) return '';
      if (coords.length === 1) coords.push(coords[0]);
      const color = /^#[\da-f]{3,8}$/i.test(stroke.color) ? stroke.color : '#172344';
      const width = Number.isFinite(stroke.width) ? Math.max(1, Math.min(32, stroke.width < 1 ? stroke.width * 1000 : stroke.width)) : 4;
      return `<polyline points="${coords.join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"></polyline>`;
    }).join('');
    return `<svg class="community-drawing ${drawing.paper === 'grid' ? 'grid-paper' : ''}" viewBox="0 0 1000 1000" role="img"
      aria-label="Desenho compartilhado em folha ${drawing.paper === 'grid' ? 'quadriculada' : 'branca'}">${lines}</svg>`;
  }

  function reportPanels(room) {
    const { report } = room;
    const reviewSubjects = [...new Set(report.errors.map(row => row.subject))];
    const rankList = `<ol class="community-ranking">${report.standings.map(row => `<li>
      <span class="community-place">${row.place ? row.place + 'º' : '–'}</span>
      <strong>${escape(row.label)}${row.mine ? ' (você)' : ''}</strong>
      <span>${row.total ? row.correct + '/' + row.total + ' acertos' : 'Discursiva'}</span>
    </li>`).join('')}</ol>`;
    return `
      ${panel('Classificação da sala', `<p class="muted">A classificação usa os acertos nas mesmas questões objetivas válidas. Empates compartilham a posição.</p>
        ${report.standings.length ? rankList : empty('Nenhum participante iniciou a prova.')}
        ${report.absent.length ? `<p>Ausentes: ${report.absent.map(escape).join(', ')}</p>` : ''}`)}
      ${panel('Acertos por matéria', report.subjects.length ? `<div class="community-areas">${report.subjects.map(row => {
        const mine = report.mine?.ownSubjects?.find(item => item.subject === row.subject);
        return `<article><h3>${escape(row.subject)}</h3>
          <meter min="0" max="${row.total}" value="${row.correct}" aria-label="Acertos do grupo em ${escape(row.subject)}"></meter>
          <p>Grupo: ${row.correct}/${row.total} · ${format.format(100 * row.correct / row.total)}%</p>
          ${mine ? `<p>Você: ${mine.correct}/${mine.total} · ${format.format(100 * mine.correct / mine.total)}%</p>` : ''}
          ${room.canManage && reviewSubjects.includes(row.subject) ? `<button type="button" class="button secondary" data-review-subject="${escape(row.subject)}">Agendar revisão conjunta</button>` : ''}
        </article>`;
      }).join('')}</div>` : empty('Esta sala não tem objetivas válidas respondidas por participantes.'))}
      ${panel('Questões com mais erros', report.errors.length ? `<ul class="community-error-list">${report.errors.map(row => `
        <li><strong>Questão ${escape(row.number)}</strong> ${escape(row.subject)} <span>${countLabel(row.count, 'erro', 'erros')}</span></li>`).join('')}</ul>`
        : empty('Não houve marcações incorretas.'))}
      ${room.canManage && reviewSubjects.length ? `<section class="panel form-panel" id="community-review-panel" hidden>
        <h2>Marcar revisão em grupo</h2>
        <p>Seleção de até cinco das questões com mais erros na matéria escolhida.</p>
        <form id="community-review-form" class="community-form">
          <div class="form-grid">${field('Matéria', `<select name="subject">${reviewSubjects.map(subject =>
            `<option value="${escape(subject)}">${escape(subject)}</option>`).join('')}</select>`)}${dateFields()}
            ${field('Duração em minutos', `<input name="duration" type="number" min="1" max="${escape(room.exam.meta.duration)}" value="15" required>`)}</div>
          <button type="submit" class="button primary">Agendar revisão</button>${errorField}
        </form></section>` : ''}
      ${panel('Rascunhos do grupo', `
        <p class="muted">Cada participante escolhe se quer compartilhar o desenho de uma questão.</p>
        ${report.shareQuestions.length ? `<form id="community-share-drawing" class="community-form">
          ${field('Questão do meu rascunho', `<select name="questionId" required>${report.shareQuestions.map(row =>
            `<option value="${escape(row.id)}">Questão ${escape(row.number)} · ${escape(row.subject)}</option>`).join('')}</select>`)}
          <label class="check-field"><input type="checkbox" required>Quero mostrar só este desenho aos participantes.</label>
          <button type="submit" class="button primary">Compartilhar desenho</button>${errorField}
        </form>` : ''}
        <div class="community-grid">${report.drawings.map(row => `<article class="panel community-list-card">
          <h3>Questão ${escape(row.number)} · ${escape(row.label)}</h3>${draw(row)}
          ${row.mine ? `<button class="button secondary" type="button" data-unshare="${escape(row.questionId)}">Parar de compartilhar</button>` : ''}
        </article>`).join('') || empty('Nenhum desenho foi compartilhado.')}</div>`)}
    `;
  }

  function presenceList(rows) {
    return rows.map(row => `<li><strong>${escape(row.label)}${row.mine ? ' (você)' : ''}</strong>
      ${status(row.status, row.status === 'waiting' ? 'Em espera' : undefined)}</li>`).join('');
  }

  function paintRoom(room) {
    const accepted = room.status === 'accepted';
    const pending = room.status === 'pending' && room.state === 'waiting';
    let controls = '';
    if (pending) {
      controls = '<button class="button primary" type="button" data-response="accepted">Aceitar convite</button>' +
        '<button class="button secondary" type="button" data-response="declined">Recusar convite</button>';
    } else if (accepted && room.state === 'waiting') {
      controls = '<button class="button secondary" type="button" id="community-ready">Confirmar que estou pronto</button>';
    } else if (accepted && room.state === 'active') {
      controls = room.attemptId ? link('#prova/' + room.attemptId, 'Continuar prova ' + arrow, 'button primary') :
        '<button type="button" class="button primary" id="community-enter">Iniciar prova da sala</button>';
    } else if (accepted && room.state === 'released' && room.attemptId) {
      controls = link('#prova/' + room.attemptId, 'Ver meu resultado ' + arrow, 'button primary');
    }
    main.innerHTML = `<div class="subpage community-page">
      ${heading(escape(room.title), escape(room.groupName), link(accepted ? groupHref(room.groupId) : '#comunidade', icon('left') + ' Voltar'))}
      ${panel('Sala de prova', `<p>${escape(timing(room))}</p>${roomMeta(room)}
        <p>Organizador: ${escape(room.organizer)}</p>
        <p class="muted">Versão da sala: ${escape(room.keyVersion)}</p>
        ${status(room.state)}${accepted && ['waiting', 'active'].includes(room.state) ?
          `<p class="community-clock">${room.state === 'waiting' ? 'Abertura em' : 'Tempo restante'} <time id="community-countdown"></time></p>` : ''}
        ${controls ? `<div class="actions">${controls}</div>` : ''}
        ${room.status === 'declined' ? '<p>Você recusou este convite.</p>' : ''}
        ${accepted && !room.report && room.state !== 'cancelled' ? '<p class="muted">As respostas permanecem individuais. O resultado abre quando todos entregarem ou o prazo da sala terminar.</p>' : ''}`)}
      ${accepted && room.state !== 'cancelled' ? panel('Presença', `<ul class="community-members" id="community-presence">${presenceList(room.presence)}</ul>`) : ''}
      ${room.canManage && room.state === 'waiting' ? settings(room) : ''}
      ${room.report ? reportPanels(room) : ''}
    </div>`;
    const refresh = async () => {
      const next = await reloadRoom();
      if (isCurrent()) paintRoom(next);
    };
    for (const button of main.querySelectorAll('[data-response]')) wireAction(button, async () => {
      await api(endpoint(roomPath + '/respond'), 'POST', { status: button.dataset.response });
      if (button.dataset.response === 'declined') go('#comunidade');
      else {
        toast('Compromisso adicionado à agenda.');
        await refresh();
      }
    });
    const ready = main.querySelector('#community-ready');
    if (ready && room.presence.find(row => row.mine)?.status === 'ready') {
      ready.disabled = true;
      ready.textContent = '✓ Pronto';
    }
    wireAction(ready, async () => {
      await api(endpoint(roomPath + '/ready'), 'POST', {});
      await refresh();
    });
    wireAction(main.querySelector('#community-enter'), async () => {
      const attempt = await api(endpoint(roomPath + '/start'), 'POST', {});
      go('#prova/' + attempt.id);
    });
    run(main.querySelector('#community-move-room'), async fields => {
      await api(endpoint(roomPath), 'PATCH', formSchedule(fields));
      toast('Horário da sala atualizado.');
      await refresh();
    });
    wireAction(main.querySelector('#community-confirm-cancel'), async () => {
      await api(endpoint(roomPath), 'DELETE', {});
      await refresh();
    });
    const reviewForm = main.querySelector('#community-review-form');
    for (const button of main.querySelectorAll('[data-review-subject]')) button.onclick = () => {
      main.querySelector('#community-review-panel').hidden = false;
      reviewForm.elements.subject.value = button.dataset.reviewSubject;
      reviewForm.elements.startsAt.focus();
    };
    run(reviewForm, async fields => {
      const created = await api(endpoint(roomPath + '/review'), 'POST', {
        ...formSchedule(fields), subject: fields.get('subject'), duration: Number(fields.get('duration'))
      });
      go(created.href);
    });
    run(main.querySelector('#community-share-drawing'), async fields => {
      await api(endpoint(roomPath + '/drawings'), 'POST', { questionId: fields.get('questionId') });
      await refresh();
    });
    for (const button of main.querySelectorAll('[data-unshare]')) wireAction(button, async () => {
      await api(endpoint(roomPath + '/drawings'), 'DELETE', { questionId: button.dataset.unshare });
      await refresh();
    });

    closeCommunity();
    if (accepted && ['active', 'waiting'].includes(room.state)) {
      const countdown = main.querySelector('#community-countdown');
      let offset = room.now - Date.now();
      let checks = 0;
      const update = () => {
        if (!isCurrent()) return closeCommunity();
        const seconds = Math.ceil(Math.max(0, (room.state === 'waiting' ? room.startsAt : room.deadline) - (Date.now() + offset)) / 1000);
        countdown.textContent = clockDisplay(seconds);
        if (checks++ % 4 === 0) void reloadRoom().then(next => {
          if (!isCurrent() || !countdown.isConnected) return;
          if (next.state !== room.state || next.startsAt !== room.startsAt) {
            paintRoom(next);
            const title = main.querySelector('h1');
            if (document.activeElement === document.body) title?.focus({ preventScroll: true });
          } else {
            offset = next.now - Date.now();
            main.querySelector('#community-presence').innerHTML = presenceList(next.presence);
          }
        }).catch(() => {});
      };
      update();
      polling = setInterval(update, 1000);
    }
  }

  if (!user) {
    main.innerHTML = '<div class="subpage community-page">' + guest() + '</div>';
  } else if (page === 'grupo' && id) {
    await showGroup();
  } else if (page === 'sala' && id) {
    const room = await reloadRoom();
    if (isCurrent()) paintRoom(room);
  } else {
    await showIndex();
  }
}
