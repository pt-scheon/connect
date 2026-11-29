/* A system notification for a call, shown only while this tab is in the background and only if the person allowed
   notifications. It goes through the service worker (public/sw.js), which phones need and which opens `url` when it
   is tapped. The tag matches the one a push for the same call uses, so the two never show twice. */
export function systemNote(title: string, body: string, tag: string, url: string, data: Record<string, unknown> = {}) {
  if (typeof document === "undefined" || !document.hidden) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.ready.then((reg) => reg.showNotification(title, {
    body, tag, renotify: true, requireInteraction: true, icon: "/app-icon/192", badge: "/app-icon/192", data: { url, ...data },
  } as NotificationOptions)).catch(() => {});
}

/* Closes a call's notification once the call is answered, declined or over. */
export function closeSystemNote(tag: string) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.getRegistration().then((reg) => reg?.getNotifications({ tag }))
    .then((ns) => ns?.forEach((n) => n.close())).catch(() => {});
}
