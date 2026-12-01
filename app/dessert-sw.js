const APP_SCOPE = new URL(self.registration.scope);
const PHOTO_BUCKET = "https://dmuhzirtkdbklperdzrz.supabase.co/storage/v1/object/public/menu-photos/";
const DEFAULT_ICON = new URL("icon-180.png", APP_SCOPE).href;

function validItemId(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,99}$/i.test(value) ? value : null;
}

function photoUrl(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value, APP_SCOPE);
    const localPhotos = new URL("photos/", APP_SCOPE);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (url.href.startsWith(localPhotos.href) || url.href.startsWith(PHOTO_BUCKET)) return url.href;
  } catch { /* Ignore an invalid photo URL. */ }
  return null;
}

self.addEventListener("push", event => {
  let message;
  try { message = event.data?.json(); } catch { /* Still show a visible notification. */ }
  const title = typeof message?.title === "string" ? message.title.trim().slice(0, 80) || "DAD" : "DAD";
  const body = typeof message?.body === "string" ? message.body.trim().slice(0, 300) : "В меню появилась новинка";
  const photo = photoUrl(message?.image_url);
  const itemId = validItemId(message?.item_id);
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: photo || DEFAULT_ICON,
    ...(photo ? { image: photo } : {}),
    ...(itemId ? { tag: `dad-dessert-${itemId}` } : {}),
    data: { itemId },
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const itemId = validItemId(event.notification.data?.itemId);
  const target = new URL(APP_SCOPE);
  if (itemId) target.searchParams.set("item", itemId);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const page = windows.find(client => {
      const url = new URL(client.url);
      return url.origin === APP_SCOPE.origin && [APP_SCOPE.pathname, APP_SCOPE.pathname + "index.html"].includes(url.pathname);
    });
    if (page) {
      try {
        const focused = await page.focus();
        focused.postMessage({ type: "dad-dessert-open", itemId });
        return;
      } catch { /* Open a new app window when focus is unavailable. */ }
    }
    await self.clients.openWindow(target.href);
  })());
});
