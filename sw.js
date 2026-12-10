// sw.js — service worker de Matriz: solo hace falta para Web Push (portátil + móvil)
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data?.json() || {}; } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Enfoque', {
    body: d.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: d.tag || 'matriz',
    data: d.url ? { url: d.url } : undefined,
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => {
    for (const c of cs) { if ('focus' in c) { c.navigate(e.notification.data?.url || '/'); return c.focus(); } }
    return self.clients.openWindow(e.notification.data?.url || '/');
  }));
});
