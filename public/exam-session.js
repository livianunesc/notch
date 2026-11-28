const maps = ['answers', 'openAnswers'];
const scalar = ['essay', 'current'];

export function answerState(attempt) {
  return {
    answers: { ...attempt.answers },
    openAnswers: { ...attempt.openAnswers },
    marked: [...attempt.marked],
    essay: attempt.essay,
    current: attempt.current,
    revision: attempt.revision
  };
}

const keyFor = attempt => 'notch:draft:' + attempt.scope + ':' + attempt.id;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function localDraft(attempt) {
  try {
    const draft = JSON.parse(localStorage.getItem(keyFor(attempt)));
    return draft?.base && draft?.state ? draft : null;
  } catch { return null; }
}

export function persistDraft(attempt, base) {
  try {
    const state = answerState(attempt);
    if (same({ ...state, revision: base.revision }, base)) localStorage.removeItem(keyFor(attempt));
    else localStorage.setItem(keyFor(attempt), JSON.stringify({ base, state }));
    return true;
  } catch { return false; }
}

export function reconcileDraft(draft, confirmed) {
  const { base, state } = draft;
  const merged = structuredClone(confirmed);
  let conflict = false;
  for (const field of maps) {
    const keys = new Set([...Object.keys(base[field]), ...Object.keys(state[field])]);
    for (const key of keys) {
      const old = base[field][key];
      const local = state[field][key];
      const server = confirmed[field][key];
      if (old === local) continue;
      if (server !== old && server !== local) conflict = true;
      if (local === undefined) delete merged[field][key];
      else merged[field][key] = local;
    }
  }
  const marks = new Set(confirmed.marked);
  for (const id of base.marked) if (!state.marked.includes(id)) marks.delete(id);
  for (const id of state.marked) if (!base.marked.includes(id)) marks.add(id);
  merged.marked = [...marks];
  for (const field of scalar) {
    if (state[field] === base[field]) continue;
    if (field !== 'current' && confirmed[field] !== base[field] && confirmed[field] !== state[field]) conflict = true;
    merged[field] = state[field];
  }
  return { state: merged, conflict, changed: !same(merged, confirmed) };
}

export function downloadDraft(attempt, draft) {
  const state = draft.state;
  const lines = [
    'Rascunho do Notch — ' + attempt.exam.meta.exam + ' ' + attempt.exam.meta.year,
    'Estas respostas ficaram neste navegador e não entraram no resultado salvo.',
    '',
    ...Object.entries(state.answers).map(([id, answer]) => id + ': ' + answer),
    ...Object.entries(state.openAnswers).map(([id, answer]) => id + ': ' + answer),
    ...(state.essay ? ['', 'Redação', state.essay] : [])
  ];
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'notch-rascunho.txt';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
