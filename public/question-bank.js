const endpoint = '/api/question-bank';
const statusLabels = {
  unseen: 'Inéditas', answered: 'Já respondidas', correct: 'Corretas',
  wrong: 'Erradas', saved: 'Salvas'
};
const bankFields = {
  institution: 'Banca', year: 'Ano', subject: 'Matéria', topic: 'Tópico ou assunto', difficulty: 'Dificuldade'
};
const institutions = { Inep: 'ENEM', FUVEST: 'FUVEST', Comvest: 'Unicamp', Vunesp: 'Unesp' };
const countLabel = (count, one, many) => count.toLocaleString('pt-BR') + ' ' + (count === 1 ? one : many);
const formattedDate = date => /^\d{4}-\d\d-\d\d$/.test(date ?? '') ? date.split('-').reverse().join('/') : 'Data de conferência indisponível';

export async function renderQuestionBank({
  main, api, params = new URLSearchParams(), isCurrent = () => true, icon, escape, link, toast
}) {
  let searchParams = new URLSearchParams(params);
  let current = null;
  let queryVersion = 0;
  let searchTimer;
  const firstBank = await api(endpoint + (searchParams.size ? '?' + searchParams : ''));
  if (!isCurrent()) return;

  main.innerHTML = `<section class="subpage bank-page" aria-labelledby="bank-heading">
    ${link('#catalogo', icon('left') + ' Voltar a Provas', 'back')}
    <div class="section-head"><div><h1 id="bank-heading">Banco de questões</h1>
    <p>Monte um treino curto com questões do acervo.</p></div></div>
    <div class="bank-columns">
      <section class="panel bank-builder" aria-label="Preparar treino">
        <div class="bank-workouts" role="group" aria-label="Tipo de treino">
          <button class="button secondary bank-workout" type="button" data-workout="time" aria-pressed="false">
            ${icon('timer')} <span>Tenho 15 minutos</span></button>
          <button class="button secondary bank-workout" type="button" data-workout="count" aria-pressed="false">
            ${icon('file')} <span>Quero resolver 5 questões</span></button>
        </div>
        <form id="bank-filters" class="bank-filters">
          <label class="bank-full">Buscar por enunciado<input name="query" type="search" maxlength="160" autocomplete="off"></label>
          ${Object.entries(bankFields).map(([name, label]) => `<label>${label}<select name="${name}"><option value="">Todas</option></select></label>`).join('')}
          <label>Língua estrangeira<select name="language"><option value="en">Inglês</option><option value="es">Espanhol</option></select></label>
          <label>Minhas questões<select name="state"><option value="">Todas</option>${Object.entries(statusLabels)
            .map(([name, label]) => `<option value="${name}">${label}</option>`).join('')}</select></label>
          <label>Acervo<select name="scope"><option value="">Todos</option><option value="official">Oficial</option><option value="personal">Provas próprias</option></select></label>
          <div class="bank-full actions"><button type="button" class="button secondary" id="bank-clear">Limpar filtros</button></div>
        </form>
        <details class="bank-saved"><summary>Filtros salvos</summary>
          <form id="bank-save">
            <label>Nome do filtro<input name="name" maxlength="70" required></label>
            <button class="button secondary" type="submit">Salvar filtro atual</button>
          </form><div id="bank-saved-list"></div>
        </details>
      </section>
      <section class="panel bank-preview" aria-labelledby="bank-preview-heading">
        <div class="bank-preview-title"><span class="tile-icon">${icon('star')}</span><h2 id="bank-preview-heading">Seu próximo bloco</h2></div>
        <p class="bank-total" id="bank-total" role="status" aria-live="polite"></p>
        <div id="bank-preview-copy"></div>
        <button class="button primary" type="button" id="bank-start">Iniciar treino ${icon('arrow')}</button>
        <p id="bank-error" role="alert" class="form-error"></p>
      </section>
    </div>
    <section class="bank-results" aria-labelledby="bank-results-heading">
      <div class="section-head"><div><h2 id="bank-results-heading">Questões compatíveis</h2>
      <p>Guarde itens para depois ou confira a fonte no caderno original.</p></div></div>
      <div id="bank-items" class="bank-items"></div>
      <nav id="bank-pagination" class="bank-pagination" aria-label="Páginas de questões"></nav>
    </section>
    <details class="panel bank-coverage"><summary>Cobertura do acervo</summary>
      <div id="bank-coverage"></div>
    </details>
  </section>`;

  const panel = main.querySelector('.bank-page');
  const form = panel.querySelector('#bank-filters');
  const saveForm = panel.querySelector('#bank-save');
  const start = panel.querySelector('#bank-start');
  const results = panel.querySelector('#bank-items');
  const error = panel.querySelector('#bank-error');
  const pagination = panel.querySelector('#bank-pagination');
  const savedList = panel.querySelector('#bank-saved-list');
  const workButtons = [...panel.querySelectorAll('[data-workout]')];
  const totalNode = panel.querySelector('#bank-total');

  function renderCoverage(coverage) {
    panel.querySelector('#bank-coverage').innerHTML = `<p>${countLabel(coverage.sessions, 'sessão', 'sessões')} ·
      ${countLabel(coverage.total, 'registro', 'registros')} · ${countLabel(coverage.objective, 'objetiva válida', 'objetivas válidas')}</p>
      <div class="bank-coverage-metrics">
        <div><strong>${coverage.structured.toLocaleString('pt-BR')}</strong><span>com alternativas estruturadas</span></div>
        <div><strong>${(coverage.objective - coverage.structured).toLocaleString('pt-BR')}</strong><span>com alternativas no caderno original</span></div>
        <div><strong>${coverage.discipline.toLocaleString('pt-BR')}</strong><span>com disciplina específica</span></div>
        <div><strong>${coverage.reviewed.toLocaleString('pt-BR')}</strong><span>com dificuldade revisada</span></div>
        <div><strong>${coverage.noSearchableText.toLocaleString('pt-BR')}</strong><span>sem enunciado extraído para a busca</span></div>
        <div><strong>${coverage.pending.toLocaleString('pt-BR')}</strong><span>com dificuldade pendente</span></div>
      </div>
      <p class="muted">A dificuldade editorial considera as decisões e operações exigidas no enunciado. O percentual empírico dependeria de dados de resposta independentes.</p>
      <ul class="bank-board-sources">${coverage.byBoard.map(board =>
        `<li><strong>${escape(board.exam)} ${escape(board.year)}</strong><span>Conferido em ${escape(formattedDate(board.consulted))}</span>
          ${board.source ? `<a class="source" href="${escape(board.source)}" target="_blank" rel="noopener">Fonte da edição ${icon('external')}</a>` : ''}</li>`).join('')}</ul>`;
  }

  function optionsFor(name, choices, selected) {
    const select = form.elements[name];
    const available = choices.includes(selected) || !selected ? choices : [...choices, selected];
    select.innerHTML = `<option value="">${name === 'year' ? 'Todos' : 'Todas'}</option>` + available
      .map(value => `<option value="${escape(value)}">${escape(name === 'institution' ? institutions[value] ?? value : value)}</option>`).join('');
    select.value = selected;
    const hideEmpty = ['topic', 'difficulty'].includes(name) && !available.length;
    select.disabled = hideEmpty;
    if (hideEmpty) select.options[0].textContent = name === 'difficulty' ? 'Sem classificação nesta seleção' : 'Sem tópicos nesta seleção';
  }

  function rowTemplate(row, index) {
    const difficulty = row.reviewed ? row.reviewed.difficulty + ' · editorial' : 'Classificação pendente';
    const topic = row.topic ? ' · ' + row.topic : '';
    const phase = row.phase ? ' · ' + row.phase : '';
    const title = row.title || row.exam + ' ' + row.year;
    const dataset = `data-row="${index}"`;
    const document = '/api/exams/' + encodeURIComponent(row.examId) + '/booklet#page=' + row.page;
    const shortLabel = `Questão ${row.number} · ${title}`;
    const editorialDetails = row.reviewed ? `<p>${escape(row.reviewed.reason)}</p>
      <p class="muted">Habilidade: ${escape(row.reviewed.skill)} · revisão em ${escape(formattedDate(row.reviewed.reviewedAt))}</p>
      <p class="muted">Critério editorial ${escape(row.reviewed.version)}</p>` : '<p>A dificuldade desta questão ainda não foi conferida.</p>';
    return `<article class="panel bank-item">
      <div class="bank-item-heading"><div><h3>${escape(shortLabel)}</h3>
        <p class="muted">${escape(row.subject + topic + phase)}</p></div>
        <button class="button secondary bank-favorite" type="button" ${dataset} aria-label="${escape((row.saved ? 'Remover dos salvos: ' : 'Guardar: ') + shortLabel)}"
          aria-pressed="${row.saved}">${icon(row.saved ? 'check' : 'flag')} ${row.saved ? 'Salva' : 'Guardar'}</button></div>
      ${row.statement ? `<p class="bank-statement">${escape(row.statement)}</p>` : '<p class="bank-statement">Enunciado no caderno original.</p>'}
      <div class="bank-item-details">
        <span class="pill ${row.reviewed ? 'info' : 'neutral'}">${escape(difficulty)}</span>
        ${row.result ? `<span class="pill ${row.result}">${row.result === 'correct' ? 'Última resposta correta' : 'Última resposta errada'}</span>` : ''}
        ${row.hasBooklet ? `<a class="source" href="${escape(document)}" target="_blank" rel="noopener">Abrir questão no PDF ${icon('external')}</a>` : ''}
      </div>
      <details><summary>Classificação e fonte</summary>
        ${editorialDetails}<p class="muted">Caderno ${escape(row.version)} · página ${escape(row.page)}</p>
        <form class="bank-suggest" ${dataset}>
          <label>Sugerir correção da classificação<textarea name="reason" maxlength="1200" rows="2" required></textarea></label>
          <button class="button secondary" type="submit">Enviar sugestão</button>
        </form>
      </details>
    </article>`;
  }

  function renderSaved(filters) {
    savedList.innerHTML = filters.length ? `<ul class="bank-saved-list">${filters.map(entry =>
      `<li><button class="button secondary" type="button" data-load-filter="${escape(entry.id)}">${escape(entry.name)}</button>
        <button class="button secondary" type="button" data-remove-filter="${escape(entry.id)}" aria-label="${escape('Apagar filtro ' + entry.name)}">Apagar</button></li>`).join('')}</ul>` :
      '<p class="muted">Você ainda não salvou filtros.</p>';
  }

  function paint(value, filterFocus) {
    current = value;
    for (const [name, options] of Object.entries(value.facets)) optionsFor(name, options, value.filters[name]);
    for (const name of ['query', 'language', 'state', 'scope']) form.elements[name].value = value.filters[name];
    for (const button of workButtons) button.setAttribute('aria-pressed', String(button.dataset.workout === value.filters.workout));
    const { count, estimatedMinutes, mode } = value.preview;
    const quantity = countLabel(count, 'questão', 'questões');
    totalNode.textContent = countLabel(value.total, 'questão compatível', 'questões compatíveis');
    const partial = value.filters.workout === 'count' && count < 5;
    panel.querySelector('#bank-preview-copy').innerHTML = count
      ? `<p><strong>${quantity}</strong> · cerca de ${countLabel(estimatedMinutes, 'minuto', 'minutos')}</p>
         <p class="muted">${mode === 'timed'
           ? 'O bloco termina 15 minutos após o início.'
           : 'Você define quando entregar este treino livre.'}</p>
         ${partial ? `<p>Você pode iniciar com ${quantity} ou ampliar os filtros.</p>` : ''}`
      : '<p>Amplie os filtros para montar um bloco com as questões do acervo.</p>';
    start.disabled = count === 0;
    start.innerHTML = count ? `Iniciar com ${quantity} ${icon('arrow')}` : `Iniciar treino ${icon('arrow')}`;
    results.innerHTML = value.rows.map(rowTemplate).join('') ||
      '<div class="empty"><p>Nenhuma questão corresponde a esta seleção.</p></div>';
    pagination.innerHTML = value.pageCount > 1 ? `
      <button type="button" class="button secondary" data-page="${value.page - 1}" ${value.page <= 1 ? 'disabled' : ''}>${icon('left')} Anterior</button>
      <span>Página ${value.page} de ${value.pageCount}</span>
      <button type="button" class="button secondary" data-page="${value.page + 1}" ${value.page >= value.pageCount ? 'disabled' : ''}>Próxima ${icon('arrow')}</button>` : '';
    renderSaved(value.savedFilters);
    if (filterFocus) panel.querySelector('#bank-results-heading').focus({ preventScroll: false });
  }

  function filterParams(workout = current?.filters.workout ?? 'time') {
    const next = new URLSearchParams(new FormData(form));
    for (const [name, value] of next) if (!value) next.delete(name);
    if (workout !== 'time') next.set('workout', workout);
    next.delete('page');
    return next;
  }

  function tellError(message) {
    error.textContent = message || '';
    if (message) toast?.(message);
  }

  async function query(next, filterFocus = false) {
    clearTimeout(searchTimer);
    const version = ++queryVersion;
    tellError('');
    start.disabled = true;
    results.setAttribute('aria-busy', 'true');
    try {
      const value = await api(endpoint + (next.size ? '?' + next : ''));
      if (!isCurrent() || version !== queryVersion) return;
      searchParams = next;
      history.replaceState(null, '', '#banco' + (next.size ? '?' + next : ''));
      paint(value, filterFocus);
    } catch (failure) {
      if (!isCurrent() || version !== queryVersion) return;
      tellError(failure.message);
    } finally {
      if (isCurrent() && version === queryVersion) results.removeAttribute('aria-busy');
    }
  }

  panel.querySelector('#bank-results-heading').tabIndex = -1;
  renderCoverage(firstBank.coverage);
  paint(firstBank);

  form.addEventListener('change', event => {
    if (event.target === form.elements.query) return;
    void query(filterParams());
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    void query(filterParams());
  });
  form.elements.query.addEventListener('input', () => {
    clearTimeout(searchTimer);
    start.disabled = true;
    searchTimer = setTimeout(() => { if (isCurrent()) void query(filterParams()); }, 240);
  });

  for (const button of workButtons) button.onclick = () => query(filterParams(button.dataset.workout));
  panel.querySelector('#bank-clear').onclick = () => query(new URLSearchParams(
    current.filters.workout === 'count' ? { workout: 'count' } : {}
  ));

  start.onclick = async () => {
    start.disabled = true;
    try {
      const attempt = await api(endpoint + '/start', 'POST', {
        filters: current.filters, selection: current.preview.selection
      });
      if (!isCurrent()) return;
      location.hash = '#prova/' + encodeURIComponent(attempt.id);
    } catch (failure) {
      if (!isCurrent()) return;
      if (failure.status === 409) await query(searchParams);
      tellError(failure.message);
      start.disabled = current.preview.count === 0;
    }
  };

  saveForm.onsubmit = async event => {
    event.preventDefault();
    const submit = saveForm.querySelector('button');
    submit.disabled = true;
    try {
      const name = new FormData(saveForm).get('name');
      const filters = Object.fromEntries(filterParams());
      const value = await api(endpoint + '/filters', 'POST', { name, filters });
      if (!isCurrent()) return;
      current.savedFilters = value.savedFilters;
      renderSaved(value.savedFilters);
      saveForm.reset();
      toast?.('Filtro salvo.');
    } catch (failure) { if (isCurrent()) tellError(failure.message); }
    finally { submit.disabled = false; }
  };

  savedList.onclick = async event => {
    const load = event.target.closest('[data-load-filter]');
    if (load) {
      const saved = current.savedFilters.find(entry => entry.id === load.dataset.loadFilter);
      const next = new URLSearchParams(Object.entries(saved.filters).filter(([, value]) => value));
      await query(next);
      return;
    }
    const remove = event.target.closest('[data-remove-filter]');
    if (!remove) return;
    remove.disabled = true;
    try {
      const value = await api(endpoint + '/filters/' + encodeURIComponent(remove.dataset.removeFilter), 'DELETE');
      if (!isCurrent()) return;
      current.savedFilters = value.savedFilters;
      renderSaved(value.savedFilters);
      saveForm.elements.name.focus();
      toast?.('Filtro apagado.');
    } catch (failure) { if (isCurrent()) tellError(failure.message); }
    finally { remove.disabled = false; }
  };

  results.addEventListener('click', async event => {
    const button = event.target.closest('.bank-favorite');
    if (!button) return;
    const row = current.rows[Number(button.dataset.row)];
    if (!row) return;
    button.disabled = true;
    try {
      const value = await api(endpoint + '/favorites', 'POST', {
        examId: row.examId, questionId: row.questionId, saved: !row.saved
      });
      if (!isCurrent()) return;
      if (current.filters.state === 'saved') {
        await query(searchParams);
        panel.querySelector('#bank-results-heading').focus();
      } else {
        row.saved = value.saved;
        const item = button.closest('.bank-item');
        item.outerHTML = rowTemplate(row, Number(button.dataset.row));
        results.querySelector(`.bank-favorite[data-row="${Number(button.dataset.row)}"]`)?.focus();
      }
      toast?.(value.saved ? 'Questão guardada.' : 'Questão removida dos salvos.');
    } catch (failure) { if (isCurrent()) tellError(failure.message); }
    finally { button.disabled = false; }
  });

  results.addEventListener('submit', async event => {
    const suggestion = event.target.closest('.bank-suggest');
    if (!suggestion) return;
    event.preventDefault();
    const row = current.rows[Number(suggestion.dataset.row)];
    const submit = suggestion.querySelector('button');
    submit.disabled = true;
    try {
      await api(endpoint + '/suggestions', 'POST', {
        examId: row.examId, questionId: row.questionId, reason: new FormData(suggestion).get('reason')
      });
      if (!isCurrent()) return;
      suggestion.reset();
      toast?.('Sugestão enviada para revisão.');
    } catch (failure) { if (isCurrent()) tellError(failure.message); }
    finally { submit.disabled = false; }
  });

  pagination.onclick = event => {
    const button = event.target.closest('[data-page]');
    if (!button || button.disabled) return;
    const next = new URLSearchParams(searchParams);
    next.set('page', button.dataset.page);
    void query(next, true);
  };
}
