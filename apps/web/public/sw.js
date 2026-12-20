self.addEventListener("install", (e) => {
  e.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (e) => {
  e.waitUntil(self.clients.claim());
});
self.addEventListener("push", (e) => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch {}
  const title = data.title || "Taskly";
  const body = data.body || "通知があります";
  const icon = data.icon; // only include when provided
  const badge = data.badge; // only include when provided
  const tag = data.tag || undefined;
  const dataPayload = { ...data.data, url: data.data?.url || data.url || "/home" };
  e.waitUntil(
    self.registration.showNotification(
      title,
      Object.assign(
        { body, tag, data: dataPayload },
        icon ? { icon } : {},
        badge ? { badge } : {}
      )
    )
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let target = new URL("/home", self.location.origin);
  try {
    const requested = new URL(event.notification.data?.url || "/home", self.location.origin);
    if (requested.origin === self.location.origin) target = requested;
  } catch {}
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of clients) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      if (client.url !== target.href) {
        const navigated = await client.navigate(target.href);
        if (navigated) return navigated.focus();
      } else {
        return client.focus();
      }
    }
    return self.clients.openWindow(target.href);
  })());
});
