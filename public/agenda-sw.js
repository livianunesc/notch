self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); }
  catch { return; }
  if (typeof message?.id !== 'string' || typeof message?.title !== 'string') return;
  event.waitUntil(self.registration.showNotification(message.title, {
    body: typeof message.body === 'string' ? message.body : '',
    tag: 'notch-' + message.id,
    data: { href: typeof message.href === 'string' && message.href.startsWith('#') ? message.href : '#agenda' }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const hash = event.notification.data?.href;
  const target = new URL(typeof hash === 'string' && hash.startsWith('#') ? hash : '#agenda', self.location.origin + '/');
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = clients.find(client => new URL(client.url).origin === target.origin);
    if (existing) {
      const updated = await existing.navigate(target.href);
      if (updated) return updated.focus();
    }
    return self.clients.openWindow(target.href);
  })());
});
