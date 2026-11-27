export function durationText(minutes) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const parts = [];
  if (hours) parts.push(hours + (hours === 1 ? ' hora' : ' horas'));
  if (remainder || !hours) parts.push(remainder + (remainder === 1 ? ' minuto' : ' minutos'));
  return parts.join(' e ');
}

export function clockState(started, deadline, now) {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const duration = (deadline - started) / 60_000;
  const elapsed = Math.min(duration, Math.max(0, Math.floor((now - started) / 1_800_000) * 30));
  const display = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(unit => String(unit).padStart(2, '0')).join(':');
  const message = elapsed > 0 && seconds > 0
    ? 'Já passaram ' + durationText(elapsed) + '. ' + (duration - elapsed === 60 ? 'Falta ' : 'Faltam ') + durationText(duration - elapsed) + '.'
    : '';
  return { display, elapsed, seconds, duration, message };
}
