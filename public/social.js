const path = '/api/friends';

export async function renderFriends(main, api, { user, escape, link, icon, isCurrent }) {
  if (!user) {
    main.innerHTML = `<section class="subpage narrow"><h1>Amigos</h1>
      <p>Entre para trocar códigos de amizade e montar seu grupo de estudo.</p>
      <div class="actions">${link('#entrar', 'Entrar', 'button primary')}${link('#cadastro', 'Criar conta')}</div></section>`;
    return;
  }
  const actions = { accept: 'Aceitar', reject: 'Recusar', remove: 'Desfazer amizade', block: 'Bloquear', unblock: 'Desbloquear', report: 'Denunciar' };
  function list(title, people, allowed, empty) {
    return `<section class="panel form-panel"><h2>${title}</h2>${people.length ? `<ul class="friend-list">
      ${people.map(person => `<li><strong>${escape(person.nickname ?? 'Estudante')}</strong>
      <div class="actions">${allowed.map(action => `<button class="button secondary" type="button"
        data-friend="${escape(person.handle)}" data-action="${action}">${actions[action]}</button>`).join('')}</div></li>`).join('')}
      </ul>` : `<p class="muted">${empty}</p>`}</section>`;
  }

  function view(data, notice = '') {
    if (!isCurrent()) return;
    main.innerHTML = `<section class="subpage community-page">
      ${link('#perfil', icon('left') + ' Perfil', 'back')}<header class="section-head"><div><h1>Amigos</h1>
      <p>Adicione pessoas pelo código que elas compartilharem com você.</p></div>${link('#comunidade', 'Grupos privados')}</header>
      <section class="panel form-panel"><h2>Seu código de amizade</h2>
        <p class="friend-code" id="friend-code">${escape(data.code)}</p>
        <div class="actions"><button class="button secondary" id="friend-copy">Copiar código</button>
        <button class="button secondary" id="friend-rotate">Renovar código</button></div>
        <form class="friend-form"><label>Código do amigo<input name="code" maxlength="36" spellcheck="false" required></label>
        <button class="button primary" type="submit">Enviar solicitação</button></form>
        <p id="friend-status" role="status">${escape(notice)}</p>
      </section>
      <div class="community-grid">
      ${list('Solicitações recebidas', data.incoming, ['accept', 'reject', 'block', 'report'], 'Nenhuma solicitação nova.')}
      ${list('Seus amigos', data.friends, ['remove', 'block', 'report'], 'Nenhuma amizade confirmada.')}
      ${list('Solicitações enviadas', data.outgoing, [], 'Nenhuma solicitação aguardando resposta.')}
      ${list('Pessoas bloqueadas', data.blocked, ['unblock'], 'Nenhuma pessoa bloqueada.')}</div>
      <dialog id="friend-report"><form class="friend-form">
        <h2>Denunciar participante</h2><label>Motivo<textarea name="reason" maxlength="240" required></textarea></label>
        <p role="alert"></p><div class="actions"><button type="submit" class="button primary">Enviar denúncia</button>
        <button type="button" class="button secondary">Cancelar</button></div></form></dialog></section>`;
    const status = main.querySelector('#friend-status');
    const popup = main.querySelector('#friend-report');
    let target;
    async function update(endpoint, payload, message, button, output = status) {
      button.disabled = true;
      try {
        const next = await api(path + endpoint, 'POST', payload);
        if (popup.open) popup.close();
        view(next, message);
        main.querySelector('#friend-status')?.scrollIntoView({ block: 'nearest' });
      } catch (error) { output.textContent = error.message; }
      finally { button.disabled = false; }
    }
    main.querySelector('#friend-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(data.code); status.textContent = 'Código copiado.'; }
      catch {
        const range = document.createRange();
        range.selectNodeContents(main.querySelector('#friend-code'));
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        status.textContent = 'Código selecionado. Copie pelo teclado.';
      }
    };
    main.querySelector('#friend-rotate').onclick = event => update('/code/rotate', {}, 'Novo código gerado.', event.currentTarget);
    main.querySelector('.friend-form').onsubmit = event => {
      event.preventDefault();
      void update('/request', { code: event.currentTarget.elements.code.value }, 'Solicitação enviada.', event.submitter);
    };
    for (const button of main.querySelectorAll('[data-friend]')) button.onclick = () => {
      const { friend, action } = button.dataset;
      if (action === 'report') {
        target = friend;
        popup.querySelector('form').reset();
        popup.querySelector('[role="alert"]').textContent = '';
        popup.showModal();
      } else void update('/' + friend + '/' + action, {}, 'Lista atualizada.', button);
    };
    popup.querySelector('form').onsubmit = event => {
      event.preventDefault();
      void update('/' + target + '/report', { reason: event.currentTarget.elements.reason.value }, 'Denúncia enviada.', event.submitter, popup.querySelector('[role="alert"]'));
    };
    popup.querySelector('[type="button"]').onclick = () => popup.close();
  }
  view(await api(path));
}
