const eventTypes = { exam: 'Simulado', short: 'Treino curto', review: 'Revisão', task: 'Tarefa pessoal', room: 'Sala de estudo' };
const statuses = { pending: 'Agendado', completed: 'Concluído', canceled: 'Cancelado' };
const leads = { 0: 'Sem lembrete', 5: '5 minutos antes', 10: '10 minutos antes', 15: '15 minutos antes',
  30: '30 minutos antes', 60: '1 hora antes', 120: '2 horas antes', 1440: '1 dia antes' };
const months = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const days = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
const calendarIcon = '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-10 5h2"/>';
const bellIcon = '<path d="M18 8a6 6 0 0 0-12 0c0 6-3 6.5-3 8h18c0-1.5-3-2-3-8m-8 12a2 2 0 0 0 4 0"/>';
const svg = path => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const dateValue = day => new Date(day + 'T00:00:00Z');
const formatTime = (time, zone) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: zone }).format(time);
const keyBytes = key => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '=')), symbol => symbol.charCodeAt(0));
const options = (values, selected) => Object.entries(values).map(([value, label]) =>
  `<option value="${value}" ${String(selected) === value ? 'selected' : ''}>${label}</option>`).join('');

function canPush() {
  return window.isSecureContext && typeof Notification !== 'undefined' &&
    'serviceWorker' in navigator && 'PushManager' in window;
}

function shiftMonth(month, delta) {
  const date = dateValue(month + '-01');
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}

function daysOfMonth(month) {
  const start = dateValue(month + '-01');
  const end = dateValue(shiftMonth(month, 1) + '-01');
  const blanks = Array(start.getUTCDay()).fill(null);
  return blanks.concat(Array.from({ length: Math.round((end - start) / 86_400_000) },
    (_, index) => month + '-' + String(index + 1).padStart(2, '0')));
}

export function createAgendaUI({ main, api, icon, escape, toast }) {
  let bellElement;
  let notificationData;
  let observerStarted = false;

  async function getNotifications() {
    return api('/api/notifications?tz=' + encodeURIComponent(browserZone));
  }

  async function browserSubscription() {
    if (!canPush()) return null;
    return (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription() ?? null;
  }

  async function disconnectPush() {
    const sub = await browserSubscription();
    if (!sub) return;
    try { await api('/api/notifications/push', 'DELETE', { endpoint: sub.endpoint }); }
    finally { await sub.unsubscribe(); }
  }

  async function enablePush(pushKey) {
    if (!pushKey || !canPush()) throw new Error('Este navegador oferece lembretes internos.');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Os lembretes continuam disponíveis no sino da Notch.');
    await navigator.serviceWorker.register('/agenda-sw.js');
    const registration = await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.getSubscription() ||
      await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) });
    await api('/api/notifications/push', 'POST', sub.toJSON());
  }

  async function refreshBell() {
    if (!bellElement?.isConnected) return;
    try {
      const data = await getNotifications();
      if (!bellElement?.isConnected) return;
      notificationData = data;
      const counter = bellElement.querySelector('.agenda-bell-count');
      const label = data.unread ? `Notificações, ${data.unread} ${data.unread === 1 ? 'não lida' : 'não lidas'}` : 'Notificações';
      counter.textContent = data.unread > 99 ? '99+' : String(data.unread);
      counter.hidden = !data.unread;
      bellElement.querySelector('summary').setAttribute('aria-label', label);
      if (bellElement.open) renderBellContent();
    } catch (error) {
      if (bellElement?.open) bellElement.querySelector('.agenda-notification-list').textContent = error.message;
    }
  }

  function renderBellContent() {
    const list = bellElement.querySelector('.agenda-notification-list');
    if (!notificationData) return;
    list.innerHTML = notificationData.notifications.length ? `<ul>${notificationData.notifications.map(row =>
      `<li class="${row.readAt === null ? 'unread' : ''}">
        <a class="agenda-notification" href="${escape(row.href)}" data-notification="${escape(row.id)}">
          <strong>${row.readAt === null ? '<span class="agenda-unread" aria-label="Não lida">●</span> ' : ''}${escape(row.title)}</strong>
          <span>${escape(row.body)}</span><small>${formatTime(row.createdAt, browserZone)}</small>
        </a></li>`).join('')}</ul>` : '<p class="muted">Você está em dia com os avisos.</p>';
    const readAll = bellElement.querySelector('[data-read-all]');
    readAll.hidden = !notificationData.unread;
    readAll.onclick = async () => {
      readAll.disabled = true;
      try {
        await api('/api/notifications/read', 'POST', { all: true });
        await refreshBell();
      } catch (error) { toast(error.message); }
      finally { readAll.disabled = false; }
    };
    for (const anchor of list.querySelectorAll('[data-notification]')) {
      anchor.onclick = () => {
        bellElement.open = false;
        void api('/api/notifications/read', 'POST', { id: anchor.dataset.notification })
          .then(refreshBell).catch(() => {});
      };
    }
  }

  function mountBell(slot = document.querySelector('.header-actions')) {
    if (!slot) return;
    if (!bellElement?.isConnected) {
      bellElement = document.createElement('details');
      bellElement.className = 'agenda-bell';
      bellElement.innerHTML = `<summary class="theme-toggle" aria-label="Notificações">${svg(bellIcon)}
        <span class="agenda-bell-count" aria-hidden="true" hidden></span></summary>
        <div class="agenda-bell-menu panel"><div class="agenda-bell-head"><strong>Notificações</strong>
          <button type="button" class="plain" data-read-all hidden>Marcar todas como lidas</button></div>
          <div class="agenda-notification-list"><p class="muted" role="status">Carregando avisos…</p></div>
          <a class="source" href="#agenda?ajustes=1" data-agenda-preferences>Preferências de lembretes</a></div>`;
      slot.insertBefore(bellElement, slot.querySelector('#account-nav'));
      bellElement.ontoggle = () => {
        if (bellElement.open) {
          renderBellContent();
          void refreshBell();
        }
      };
      bellElement.querySelector('[data-agenda-preferences]').onclick = () => { bellElement.open = false; };
      bellElement.addEventListener('keydown', event => {
        if (event.key === 'Escape' && bellElement.open) {
          bellElement.open = false;
          bellElement.querySelector('summary').focus();
        }
      });
    }
    if (!observerStarted) {
      observerStarted = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) void refreshBell();
      });
      document.addEventListener('pointerdown', event => {
        if (bellElement?.open && !bellElement.contains(event.target)) bellElement.open = false;
      });
      window.addEventListener('hashchange', () => {
        if (bellElement?.open) bellElement.open = false;
      });
      setInterval(() => { if (!document.hidden) void refreshBell(); }, 60_000);
    }
    void refreshBell();
  }

  async function homeCard(slot) {
    if (!slot) return;
    slot.innerHTML = `<section class="agenda-home-card panel"><h2>${svg(calendarIcon)} Agenda</h2>
      <a class="button secondary" href="#agenda">Abrir agenda ${icon('arrow')}</a></section>`;
    try {
      const data = await api('/api/agenda/summary?tz=' + encodeURIComponent(browserZone));
      if (!slot.isConnected) return;
      const { next, streak } = data;
      slot.innerHTML = `<section class="agenda-home-card panel"><div>
        <h2>${svg(calendarIcon)} ${next ? 'Próximo compromisso' : 'Agenda'}</h2>
        ${next ? `<p><strong>${escape(next.title)}</strong> · ${formatTime(next.startsAt, data.preferences.timeZone)}</p>`
          : '<p class="muted">Agende um simulado, treino curto ou revisão.</p>'}
        <p class="muted agenda-home-streak">${icon('star')} ${streak.current} ${streak.current === 1 ? 'dia seguido' : 'dias seguidos'} de estudo</p>
      </div><div class="actions"><a class="button secondary" href="#agenda">Abrir agenda ${icon('arrow')}</a>
        ${next?.type === 'room' ? `<a class="button primary" href="${escape(next.href)}">Entrar na sala</a>` : ''}</div></section>`;
    } catch { /* The agenda link remains available. */ }
  }

  function editEvent(dialog, event, day, preferences, saved) {
    let form;
    const external = !!event?.external;
    const types = Object.fromEntries(Object.entries(eventTypes).filter(([key]) => key !== 'room'));
    dialog.innerHTML = `<form id="agenda-event-form"><h2 id="agenda-event-heading">${external ? 'Lembrete' : event ? 'Editar compromisso' : 'Novo compromisso'}</h2>
      ${external ? `<p class="muted">${escape(event.title)} · ${escape(event.localStart.replace('T', ' '))}</p>` : `
      <label>Título<input required name="title" maxlength="120" value="${escape(event?.title || '')}"></label>
      <label>Tipo<select name="type">${options(types, event?.type || 'exam')}</select></label>
      <div class="agenda-fields"><label>Data e horário<input required type="datetime-local" name="localStart"
        value="${escape(event?.localStart || day + 'T18:00')}"></label>
        <label>Duração (min)<input name="duration" type="number" min="1" max="720" required
          value="${event?.duration ?? 30}"></label></div>
      <p class="muted">Fuso ${escape(preferences.timeZone)}</p>`}
      <label>Lembrete<select name="lead">${options(leads, event?.lead ?? preferences.lead)}</select></label>
      <p class="form-error" role="alert"></p>
      <div class="actions"><button class="button secondary" type="button" data-close>Fechar</button>
        <button class="button primary" type="submit">Salvar compromisso</button></div></form>`;
    form = dialog.querySelector('form');
    form.querySelector('[data-close]').onclick = () => dialog.close();
    form.onsubmit = async submit => {
      submit.preventDefault();
      const save = form.querySelector('[type="submit"]');
      const errors = form.querySelector('.form-error');
      save.disabled = true;
      errors.textContent = '';
      const fields = Object.fromEntries(new FormData(form));
      try {
        const path = '/api/agenda' + (event ? '/' + event.id : '');
        const method = external ? 'PATCH' : event ? 'PUT' : 'POST';
        const { event: updated } = await api(path, method, { ...fields,
          duration: Number(fields.duration), lead: Number(fields.lead), timeZone: preferences.timeZone });
        dialog.close();
        await saved(updated.day);
      } catch (error) { errors.textContent = error.message; }
      finally { save.disabled = false; }
    };
    dialog.showModal();
  }

  async function preferencesDialog(dialog, preferences, saved) {
    const current = await getNotifications().catch(() => ({}));
    const zones = [...new Set([browserZone, 'UTC', 'America/Sao_Paulo', ...(Intl.supportedValuesOf?.('timeZone') ?? [])])];
    dialog.innerHTML = `<form><h2 id="agenda-event-heading">Preferências de lembretes</h2>
      <label>Fuso horário<input name="timeZone" list="agenda-zones" autocomplete="off" required value="${escape(preferences.timeZone)}"></label>
      <datalist id="agenda-zones">${zones.map(zone => `<option value="${escape(zone)}"></option>`).join('')}</datalist>
      <label>Antecedência para novos compromissos<select name="lead">${options(leads, preferences.lead)}</select></label>
      <div class="agenda-push-preference"><h3>Avisos com o site fechado</h3>
        <p class="muted" id="agenda-push-status"></p>
        <button type="button" class="button secondary" data-enable-push hidden></button></div>
      <p class="form-error" role="alert"></p>
      <div class="actions"><button class="button secondary" type="button" data-close>Fechar</button>
        <button class="button primary" type="submit">Salvar preferências</button></div></form>`;
    const form = dialog.querySelector('form');
    const pushStatus = form.querySelector('#agenda-push-status');
    const pushButton = form.querySelector('[data-enable-push]');
    const applyPushStatus = async () => {
      const sub = await browserSubscription().catch(() => null);
      if (!current.pushKey || !canPush() || Notification.permission === 'denied') {
        pushStatus.textContent = 'Neste ambiente, você recebe lembretes no sino da Notch.';
        pushButton.hidden = true;
        return;
      }
      pushStatus.textContent = sub ? 'Avisos ativados neste navegador.' : 'Ative para receber avisos fora da Notch.';
      pushButton.textContent = sub ? 'Desativar avisos externos' : 'Ativar avisos externos';
      pushButton.hidden = false;
      pushButton.onclick = async () => {
        pushButton.disabled = true;
        try {
          if (sub) await disconnectPush();
          else await enablePush(current.pushKey);
          await applyPushStatus();
        } catch (error) { pushStatus.textContent = error.message; }
        finally { pushButton.disabled = false; }
      };
    };
    void applyPushStatus();
    form.querySelector('[data-close]').onclick = () => dialog.close();
    form.onsubmit = async submit => {
      submit.preventDefault();
      const fields = Object.fromEntries(new FormData(form));
      const button = form.querySelector('[type="submit"]');
      const errors = form.querySelector('.form-error');
      button.disabled = true;
      errors.textContent = '';
      try {
        await api('/api/agenda/preferences', 'PUT', { ...fields, lead: Number(fields.lead) });
        dialog.close();
        await saved();
      } catch (error) { errors.textContent = error.message; }
      finally { button.disabled = false; }
    };
    if (dialog.isConnected) dialog.showModal();
  }

  async function page(params = new URLSearchParams(), isCurrent = () => true) {
    if (!(params instanceof URLSearchParams)) params = new URLSearchParams(params);
    let selected = /^20\d{2}-\d{2}-\d{2}$/.test(params.get('dia') ?? '') ? params.get('dia') : null;
    let month = selected?.slice(0, 7) ?? '';
    let settings = params.get('ajustes') === '1';

    async function render(focusDay = false) {
      const query = new URLSearchParams({ tz: browserZone });
      if (month) query.set('month', month);
      const data = await api('/api/agenda?' + query);
      if (!isCurrent()) return;
      month = data.month;
      const calendar = daysOfMonth(month);
      if (!calendar.includes(selected) || !selected) selected = data.today.startsWith(month) ? data.today : month + '-01';
      const saved = (day = selected) => {
        selected = day;
        month = selected.slice(0, 7);
        return render(true).then(refreshBell);
      };
      const active = new Set(data.days);
      const daily = data.events.filter(item => item.day === selected);
      const eventCounts = new Map();
      for (const event of data.events) {
        if (event.status !== 'canceled') eventCounts.set(event.day, (eventCounts.get(event.day) || 0) + 1);
      }
      main.innerHTML = `<section class="subpage agenda-page">
        <div class="section-head agenda-heading"><div><a href="#inicio" class="back">${icon('left')} Início</a>
          <h1>Agenda</h1><p>Organize a próxima missão e acompanhe seus dias de estudo.</p></div>
          <div class="actions"><button class="button secondary" type="button" data-agenda-settings>Preferências</button>
            <button class="button primary" type="button" data-agenda-add>Novo compromisso</button></div></div>
        <div class="agenda-layout"><section class="panel agenda-calendar" aria-labelledby="agenda-month">
          <div class="agenda-month"><button class="button secondary" type="button" data-agenda-month="-1" aria-label="Mês anterior">${icon('left')}</button>
            <h2 id="agenda-month">${months.format(dateValue(month + '-01'))}</h2>
            <button class="button secondary" type="button" data-agenda-month="1" aria-label="Próximo mês">${icon('arrow')}</button></div>
          <div class="agenda-grid" aria-label="Dias do mês">
            ${['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'].map(name =>
              `<abbr title="${name}">${name.slice(0, 3)}</abbr>`).join('')}
            ${calendar.map(day => {
              if (!day) return '<span aria-hidden="true"></span>';
              const count = eventCounts.get(day) || 0;
              const studied = active.has(day);
              const text = days.format(dateValue(day)) + (studied ? ', dia de estudo' : '') +
                (count ? `, ${count} ${count === 1 ? 'compromisso' : 'compromissos'}` : '');
              return `<button type="button" class="agenda-day" data-agenda-day="${day}" aria-label="${escape(text)}"${day === data.today ? ' aria-current="date"' : ''}
                aria-pressed="${day === selected}" tabindex="${day === selected ? 0 : -1}">
                <span>${Number(day.slice(-2))}</span>
                <span class="agenda-day-mark" aria-hidden="true">${studied ? icon('star') : ''}${count ? `<small>${count}</small>` : ''}</span>
              </button>`;
            }).join('')}
          </div><p class="agenda-legend muted">${icon('star')} Dia de estudo <span>•</span> Número de compromissos</p></section>
          <section class="panel agenda-daily" aria-labelledby="agenda-selected-day">
            <h2 id="agenda-selected-day">${days.format(dateValue(selected))}</h2>
            <p class="muted">Horários em ${escape(data.preferences.timeZone)}</p>
            ${daily.length ? `<ul class="agenda-events">${daily.map(event => `<li class="agenda-event">
              <div class="agenda-event-timing"><time datetime="${new Date(event.startsAt).toISOString()}">${event.localStart.slice(11)}</time>
                <span>${escape(eventTypes[event.type])} · ${event.duration} min</span></div>
              <h3>${escape(event.title)}</h3><p class="muted">${statuses[event.status]}${event.lead ? ' · ' + leads[event.lead] : ''}</p>
              <div class="actions">
                ${event.status === 'pending' && event.href !== '#agenda' ? `<a class="button primary" href="${escape(event.href)}">
                  ${event.type === 'room' ? 'Entrar na sala' : 'Abrir atividade'}</a>` : ''}
                ${!event.external || event.status === 'pending' ? `<button class="button secondary" type="button" data-edit-event="${event.id}">
                  ${event.external ? 'Lembrete' : 'Editar'}</button>` : ''}
                ${!event.external && event.status === 'pending' ? `<button class="button secondary" type="button" data-change-event="${event.id}"
                  data-event-status="completed">Concluir</button><button class="button secondary" type="button" data-change-event="${event.id}"
                  data-event-status="canceled">Cancelar</button>` : ''}
              </div></li>`).join('')}</ul>` : '<p class="agenda-empty muted">Nenhum compromisso para este dia.</p>'}
          </section></div>
        <section class="panel agenda-progress"><h2>${icon('star')} Ofensiva e conquistas</h2>
          <dl class="agenda-streak"><div><dt>Dias ativos</dt><dd>${data.streak.activeDays}</dd></div>
            <div><dt>Sequência atual</dt><dd>${data.streak.current}</dd></div><div><dt>Maior sequência</dt><dd>${data.streak.longest}</dd></div></dl>
          ${data.awards.length ? `<ul class="agenda-awards">${data.awards.map(award => `<li>${icon('star')}<div><strong>${escape(award.title)}</strong>
            <p>${escape(award.description)}</p><small>${formatTime(award.at, data.preferences.timeZone)}</small></div></li>`).join('')}</ul>` :
            '<p class="muted">Responda a uma questão ou conclua uma revisão para acender uma estrela no dia.</p>'}
        </section>
        <dialog class="agenda-dialog" aria-labelledby="agenda-event-heading"></dialog>
      </section>`;
      const dialog = main.querySelector('.agenda-dialog');
      main.querySelector('[data-agenda-add]').onclick = () => editEvent(dialog, null, selected, data.preferences, saved);
      main.querySelector('[data-agenda-settings]').onclick = () => void preferencesDialog(dialog, data.preferences, saved);
      for (const button of main.querySelectorAll('[data-agenda-month]')) button.onclick = () => {
        month = shiftMonth(month, Number(button.dataset.agendaMonth));
        selected = null;
        void render(true).catch(error => toast(error.message));
      };
      for (const button of main.querySelectorAll('[data-agenda-day]')) {
        button.onclick = () => { selected = button.dataset.agendaDay; void render(true).catch(error => toast(error.message)); };
        button.onkeydown = event => {
          const delta = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }[event.key];
          if (!delta) return;
          event.preventDefault();
          const target = dateValue(button.dataset.agendaDay);
          target.setUTCDate(target.getUTCDate() + delta);
          void saved(target.toISOString().slice(0, 10)).catch(error => toast(error.message));
        };
      }
      for (const button of main.querySelectorAll('[data-edit-event]')) button.onclick =
        () => editEvent(dialog, daily.find(event => event.id === button.dataset.editEvent), selected, data.preferences, saved);
      for (const button of main.querySelectorAll('[data-change-event]')) button.onclick = async () => {
        if (button.dataset.eventStatus === 'canceled' && !window.confirm('Cancelar este compromisso?')) return;
        button.disabled = true;
        try {
          await api('/api/agenda/' + button.dataset.changeEvent, 'PATCH', { status: button.dataset.eventStatus });
          await saved();
        } catch (error) { toast(error.message); }
        finally { button.disabled = false; }
      };
      if (focusDay) main.querySelector('[data-agenda-day][aria-pressed="true"]').focus({ preventScroll: true });
      if (settings) {
        settings = false;
        await preferencesDialog(dialog, data.preferences, saved);
      }
    }

    await render();
  }

  return { page, homeCard, mountBell, refreshBell, disconnectPush };
}
