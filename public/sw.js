/* Shark Club service worker: phone notifications for the owners only.
   Pushes carry no data, so the message is fixed. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  event.waitUntil(
    self.registration.showNotification("Shark Club", {
      body: "A player is asking for chips. Tap to open Requests.",
      icon: "/banners/app-icon.png",
      badge: "/banners/app-icon.png",
      tag: "chip-request",
      renotify: true,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = "/admin?tab=requests";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          c.navigate(url).catch(() => undefined);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
