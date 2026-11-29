let tracker;
const queues = new Map();
const tab = globalThis.crypto?.randomUUID?.() ?? 'tab-' + Date.now() + '-' + Math.random().toString(36).slice(2);
let seq = 0;

function store(queue) {
  try {
    if (queue.events.length) localStorage.setItem(queue.key, JSON.stringify(queue.events));
    else localStorage.removeItem(queue.key);
  } catch { /* A aba ainda mantém a fila em memória. */ }
}

function load(attempt, api) {
  const prefix = 'notch-attempt-events-v1:' + attempt.scope + ':' + attempt.id;
  const key = prefix + ':' + tab;
  if (queues.has(key)) return queues.get(key);
  const inherited = new Map();
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const other = localStorage.key(index);
      if (other === prefix || other?.startsWith(prefix + ':')) {
        const serialized = localStorage.getItem(other);
        const events = JSON.parse(serialized);
        if (Array.isArray(events)) inherited.set(other, { serialized, events });
      }
    }
  } catch { /* A fila atual continua disponível. */ }
  const queue = { key, events: [], inherited, api, path: '/api/attempts/' + attempt.id + '/events' };
  queues.set(key, queue);
  return queue;
}

function push(queue, event) {
  queue.events.push({ ...event, tab, seq: seq++ });
  store(queue);
}

async function send(queue) {
  if (!queue) return;
  if (queue.pending) return queue.pending;
  if (!navigator.onLine || !queue.events.length && !queue.inherited.size) return;
  async function upload(events, saved) {
    while (events.length && navigator.onLine) {
      const batch = events.slice(0, 60);
      try { await queue.api(queue.path, 'POST', { events: batch }); }
      catch (error) {
        if (![400, 404].includes(error.status)) return false;
      }
      events.splice(0, batch.length);
      saved?.();
    }
    return !events.length;
  }
  queue.pending = (async () => {
    for (const [other, { serialized, events }] of queue.inherited) {
      if (!await upload(events)) break;
      // Uma outra aba pode ter acrescentado eventos enquanto enviávamos este lote.
      try {
        if (localStorage.getItem(other) === serialized) localStorage.removeItem(other);
      } catch { /* O servidor deduplica um eventual reenvio. */ }
      queue.inherited.delete(other);
    }
    await upload(queue.events, () => store(queue));
  })().finally(() => { queue.pending = undefined; });
  return queue.pending;
}

function clock(tracking) {
  return Math.min(Date.now() + tracking.offset, tracking.attempt.deadline ?? Infinity);
}

function recordSpan(tracking, now) {
  let from = tracking.since;
  const { category, questionId } = tracking;
  if (now <= from) return;
  // A suspensão do JavaScript em primeiro plano deixa tempo sem medição.
  if (category !== 'hidden' && category !== 'paused' && now - from > 30_000) from = now - 8_000;
  for (; from < now; from += 30_000) {
    push(tracking.queue, { kind: 'span', value: category, from, at: Math.min(now, from + 30_000), questionId });
  }
  tracking.since = now;
}

function currentCategory(attempt) {
  if (attempt.pausedAt !== null) return 'paused';
  if (document.hidden) return 'hidden';
  return attempt.current === 'essay' ? 'essay' : 'visible';
}

export function sampleAttemptEvents(attempt) {
  if (tracker?.attempt !== attempt) return;
  const now = clock(tracker);
  const questionId = attempt.current;
  const category = currentCategory(attempt);
  const changedQuestion = questionId !== tracker.questionId;
  if (changedQuestion || category !== tracker.category || now - tracker.since >= 8_000) {
    recordSpan(tracker, now);
    if (changedQuestion) push(tracker.queue, { kind: 'visit', at: now, questionId });
    tracker.questionId = questionId;
    tracker.category = category;
    void send(tracker.queue);
  }
}

export function recordAnswerEvent(attempt, questionId, value) {
  if (tracker?.attempt !== attempt) return;
  push(tracker.queue, { kind: value ? 'selection' : 'clear', at: clock(tracker), questionId, value });
}

export function startAttemptEvents(attempt, offset, api) {
  const previous = tracker;
  stopAttemptEvents();
  const queue = load(attempt, api);
  const now = Math.min(Date.now() + offset, attempt.deadline ?? Infinity);
  tracker = { attempt, offset, queue, since: now, category: currentCategory(attempt), questionId: attempt.current };
  tracker.interval = setInterval(() => {
    sampleAttemptEvents(attempt);
    void send(queue);
  }, 8_000);
  if (previous?.attempt.id !== attempt.id || previous.questionId !== attempt.current) {
    push(queue, { kind: 'visit', at: now, questionId: attempt.current });
  }
  void send(queue);
}

export async function flushAttemptEvents() {
  if (!tracker) return;
  recordSpan(tracker, clock(tracker));
  await send(tracker.queue);
}

export function stopAttemptEvents() {
  if (!tracker) return;
  const current = tracker;
  tracker = undefined;
  clearInterval(current.interval);
  recordSpan(current, clock(current));
  void send(current.queue);
}

document.addEventListener('visibilitychange', () => {
  if (tracker) sampleAttemptEvents(tracker.attempt);
});
window.addEventListener('pagehide', stopAttemptEvents);
window.addEventListener('online', () => {
  for (const queue of queues.values()) void send(queue);
});
