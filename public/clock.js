export function durationText(minutes) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const parts = [];
  if (hours) parts.push(hours + (hours === 1 ? ' hora' : ' horas'));
  if (remainder || !hours) parts.push(remainder + (remainder === 1 ? ' minuto' : ' minutos'));
  return parts.join(' e ');
}

export function clockDisplay(seconds) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(unit => String(unit).padStart(2, '0')).join(':');
}

export function clockState(started, deadline, now) {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const duration = (deadline - started) / 60_000;
  const marks = Array.from({ length: Math.ceil(duration / 30) }, (_, index) => {
    const end = Math.min(duration, (index + 1) * 30);
    return { end, minutes: end - index * 30, cleared: now >= started + end * 60_000 };
  });
  const elapsed = marks.findLast(mark => mark.cleared)?.end ?? 0;
  const message = elapsed && seconds ? 'Restam ' + durationText(duration - elapsed) : '';
  return { display: clockDisplay(seconds), elapsed, seconds, duration, message, marks };
}
