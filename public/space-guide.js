const steps = [
  {
    id: 'simulados',
    title: 'Simulados',
    description: 'Escolha a banca, a edição e o dia da prova. Você pode usar o relógio oficial ou praticar sem prazo.',
    action: 'Explorar simulados',
    destination: '#catalogo?todas=1&guia=simulados',
    pages: ['catalogo', 'provas'],
    hint: 'Escolha uma banca ou filtre por edição para abrir a preparação de uma prova.',
    motif: 'book',
    art: '/mascote.webp',
    artSize: [1243, 1266]
  },
  {
    id: 'ranking',
    title: 'Ranking',
    description: 'Seu melhor resultado em cada sessão oficial cronometrada soma pontos. Consulte a classificação ou veja os resultados por prova.',
    action: 'Abrir ranking',
    destination: '#ranking?guia=ranking',
    pages: ['ranking'],
    hint: 'Alterne entre a classificação geral e os resultados das provas. Use “Minha posição” para localizar seu nome.',
    motif: 'trophy',
    art: '/mascote.webp',
    artSize: [1243, 1266]
  },
  {
    id: 'caderno',
    title: 'Caderno de erros',
    description: 'Os erros das suas provas vão para cadernos por matéria. Abra um caderno para responder de novo e acompanhar o que recuperou.',
    action: 'Abrir caderno de erros',
    destination: '#revisao?guia=caderno',
    pages: ['revisao'],
    hint: 'Abra uma matéria para ver os erros. Depois da primeira entrega, suas questões pendentes aparecem na estante.',
    motif: 'spark',
    art: '/mascote-revisao.webp',
    artSize: [640, 640]
  }
];

const paths = {
  book: '<path d="M12 6v14m0-14C9 4 5 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-2-1-6-1-9 1Z"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4Zm5 10v5m-5 1h10M7 6H4v2a4 4 0 0 0 4 4m9-6h3v2a4 4 0 0 1-4 4"/>',
  spark: '<path d="M12 2.8c.5 4.8 4.4 8.7 9.2 9.2-4.8.5-8.7 4.4-9.2 9.2-.5-4.8-4.4-8.7-9.2-9.2 4.8-.5 8.7-4.4 9.2-9.2Z" fill="currentColor" stroke="none"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  left: '<path d="M20 12H5m6-6-6 6 6 6"/>',
  check: '<path d="m4 12 5 5L20 6"/>'
};
const icon = name => `<svg class="sg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const guideLink = id => '#guia?passo=' + id;
let controller;
let followedStep;

export function closeSpaceGuide() {
  controller?.abort();
  controller = undefined;
}

function listen(node, event, handler, signal) {
  node.addEventListener(event, handler, { signal });
}

function showHint(main, text) {
  const output = main.querySelector('.sg-error');
  if (output) output.textContent = text;
}

function nameView(main, api, profile, params, fromSignup, signal) {
  const next = params.get('voltar') === 'perfil' || fromSignup === false ? '#perfil' : '#preferencias?boasvindas=1';
  main.innerHTML = `<section class="sg-shell sg-name" aria-labelledby="sg-name-title">
    <div class="sg-illustration sg-robot-stage" aria-hidden="true">
      <div class="sg-orbit sg-orbit-wide"></div><div class="sg-orbit sg-orbit-short"></div>
      <span class="sg-spark sg-spark-a">${icon('spark')}</span><span class="sg-spark sg-spark-b">${icon('spark')}</span>
      <span class="sg-spark sg-spark-c">${icon('spark')}</span>
      <img class="sg-robot" src="/astronauta.webp" width="768" height="768" alt="">
    </div>
    <div class="sg-content">
      <p class="sg-label">${icon('spark')} Preparando seu espaço</p>
      <h1 id="sg-name-title">Como você gostaria de ser chamado?</h1>
      <p class="sg-description">Pode ser seu nome ou um apelido. Você pode mudar depois no perfil.</p>
      <form id="space-name-form" class="sg-name-form">
        <label for="preferred-name">Nome de preferência</label>
        <input id="preferred-name" name="preferredName" type="text" autocomplete="nickname" maxlength="80"
          placeholder="Ex.: Manu" required value="${escape(profile?.preferredName)}">
        <p class="sg-error" role="alert"></p>
        <div class="sg-actions"><button type="submit" class="button primary">Continuar ${icon('arrow')}</button>
          <a href="${escape(next)}" class="sg-quiet">${next === '#perfil' ? 'Cancelar' : 'Pular por agora'}</a></div>
      </form>
    </div>
  </section>`;
  const form = main.querySelector('#space-name-form');
  const name = form.elements.preferredName;
  const button = form.querySelector('button');
  listen(name, 'input', () => {
    name.setCustomValidity('');
    showHint(main, '');
  }, signal);
  listen(form, 'submit', async event => {
    event.preventDefault();
    const preferredName = name.value.trim().replace(/\s+/g, ' ');
    const validation = !preferredName ? 'Digite o nome que você quer usar.' :
      [...preferredName].length > 40 ? 'Use até 40 caracteres no seu nome.' : '';
    if (validation) {
      name.setCustomValidity(validation);
      name.reportValidity();
      return;
    }
    button.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      await api('/api/profile', 'PATCH', { preferredName });
      if (!signal.aborted) location.hash = next;
    } catch (error) {
      if (!signal.aborted) showHint(main, error.message);
    } finally {
      button.disabled = false;
      form.removeAttribute('aria-busy');
    }
  }, signal);
}

function storageKey(profile) {
  return 'notch.spaceGuide.' + (profile?.handle ?? 'local');
}

function rememberedStep(profile) {
  try { return localStorage.getItem(storageKey(profile)); }
  catch { return null; }
}

function storeStep(profile, id) {
  try {
    if (id) localStorage.setItem(storageKey(profile), id);
    else localStorage.removeItem(storageKey(profile));
  } catch { /* The explicit link still preserves the current step. */ }
}

function tourView(main, api, profile, params, name, signal) {
  const saved = params.get('passo') ?? (params.get('recomecar') ? null : rememberedStep(profile));
  let index = Math.max(0, steps.findIndex(step => step.id === saved));
  let completing = false;
  let stepController;
  const exit = params.get('voltar') === 'perfil' ? '#perfil' : '#inicio';

  function showStep(position, focus = false) {
    index = Math.max(0, Math.min(position, steps.length - 1));
    const step = steps[index];
    const last = index === steps.length - 1;
    storeStep(profile, step.id);
    stepController?.abort();
    stepController = new AbortController();
    const stepSignal = AbortSignal.any([signal, stepController.signal]);
    if (focus) history.replaceState(history.state, '', guideLink(step.id) + (exit === '#perfil' ? '&voltar=perfil' : ''));
    main.innerHTML = `<section class="sg-shell sg-tour" aria-labelledby="sg-step-title">
      <div class="sg-illustration sg-star-stage sg-topic-${step.id}" aria-hidden="true">
        <div class="sg-tour-halo"></div>
        <span class="sg-spark sg-spark-a">${icon('spark')}</span><span class="sg-spark sg-spark-b">${icon('spark')}</span>
        <span class="sg-subject-stamp">${icon(step.motif)}</span>
        <img class="sg-teacher" src="${step.art}" width="${step.artSize[0]}" height="${step.artSize[1]}" alt="">
      </div>
      <div class="sg-content">
        <p class="sg-label">${icon('spark')} ${name ? 'Olá, ' + escape(name) + '! Sou sua estrela-guia.' : 'Sua estrela-guia'}</p>
        <ol class="sg-step-status" aria-label="Etapas do guia">
          ${steps.map((item, stepIndex) => `<li ${stepIndex === index ? 'aria-current="step"' : ''}>
            <button type="button" class="sg-step-button" data-step="${stepIndex + 1}">
              <span aria-hidden="true">${stepIndex < index ? icon('check') : stepIndex + 1}</span>
              ${item.title}</button></li>`).join('')}
        </ol>
        <h1 id="sg-step-title" tabindex="-1">${step.title}</h1>
        <p class="sg-description">${step.description}</p>
        <a class="sg-destination" href="${step.destination}">${step.action} ${icon('arrow')}</a>
        <p class="sg-error" role="alert"></p>
        <div class="sg-actions sg-tour-actions">
          <button type="button" class="button secondary" id="sg-back" ${index === 0 ? 'disabled' : ''}>${icon('left')} Voltar</button>
          <button type="button" class="button primary" id="sg-next">${last ? 'Concluir guia' : 'Próxima etapa'} ${icon(last ? 'check' : 'arrow')}</button>
        </div>
        <div class="sg-minor-actions"><a class="sg-quiet" href="${exit}">Continuar depois</a>
          <button class="sg-quiet" id="sg-skip" type="button">Pular guia</button></div>
      </div>
    </section>`;

    const advance = () => last ? complete() : showStep(index + 1, true);
    const back = main.querySelector('#sg-back');
    listen(back, 'click', () => showStep(index - 1, true), stepSignal);
    listen(main.querySelector('#sg-next'), 'click', advance, stepSignal);
    listen(main.querySelector('#sg-skip'), 'click', complete, stepSignal);
    for (const button of main.querySelectorAll('.sg-step-button')) {
      listen(button, 'click', () => showStep(Number(button.dataset.step) - 1, true), stepSignal);
    }
    listen(document, 'keydown', event => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || completing) return;
      if (event.target instanceof Element && event.target.closest('input,select,textarea,[contenteditable]')) return;
      if (event.key === 'ArrowLeft' && index > 0) {
        event.preventDefault();
        showStep(index - 1, true);
      }
      if (event.key === 'ArrowRight' && !last) {
        event.preventDefault();
        showStep(index + 1, true);
      }
    }, stepSignal);
    if (focus) main.querySelector('#sg-step-title').focus();
  }

  async function complete() {
    if (completing) return;
    completing = true;
    const controls = [...main.querySelectorAll('.sg-tour button')].filter(button => !button.disabled);
    for (const button of controls) button.disabled = true;
    showHint(main, '');
    try {
      if (profile && !profile.tourCompleted) await api('/api/profile', 'PATCH', { tourCompleted: true });
      if (signal.aborted) return;
      storeStep(profile, null);
      location.hash = exit;
    } catch (error) {
      if (!signal.aborted) showHint(main, error.message);
    } finally {
      completing = false;
      for (const button of controls) button.disabled = false;
    }
  }
  showStep(index);
}

export function renderSpaceGuide(main, api, { route, profile, params = new URLSearchParams(), fromSignup = true, name }) {
  closeSpaceGuide();
  controller = new AbortController();
  if (route === 'apelido') nameView(main, api, profile, params, fromSignup, controller.signal);
  else tourView(main, api, profile, params, name, controller.signal);
}

export function renderSpaceGuideReturn(main, { page, params = new URLSearchParams() }) {
  const requested = steps.find(step => step.id === params.get('guia') && step.pages.includes(page));
  if (requested) followedStep = requested;
  else if (!followedStep?.pages.includes(page)) followedStep = undefined;
  if (!followedStep || params.has('nome')) return;
  const step = followedStep;
  const index = steps.indexOf(step);
  const nextStep = steps[index + 1] ?? step;
  const banner = document.createElement('aside');
  banner.className = 'sg-return';
  banner.setAttribute('aria-label', 'Guia do Notch');
  banner.innerHTML = `<span class="sg-return-icon" aria-hidden="true">${icon(step.motif)}</span>
    <div><strong>${step.title} · guia</strong><p>${step.hint}</p></div>
    <a class="button secondary" href="${guideLink(nextStep.id)}">${index === steps.length - 1 ? 'Voltar ao guia' : 'Continuar guia'} ${icon('arrow')}</a>`;
  main.prepend(banner);
}
