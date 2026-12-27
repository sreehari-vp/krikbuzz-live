const CACHE_VERSION = "krikbuzz-shell-v1";
const SHELL_ASSETS = [
  "/",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/marina-oval.webp",
];

function isCacheableStatic(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws")) {
    return false;
  }
  return (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest" ||
    url.pathname === "/marina-oval.webp"
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Never cache API, WebSocket, auth, or cross-origin requests.
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/ws")
  ) {
    return;
  }

  // SPA navigation: network-first, falling back to cached shell "/" when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches
              .open(CACHE_VERSION)
              .then((cache) => cache.put("/", copy))
              .catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match("/")),
    );
    return;
  }

  // Static versioned assets: cache-first with network population.
  if (isCacheableStatic(url)) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches
                .open(CACHE_VERSION)
                .then((cache) => cache.put(request, copy))
                .catch(() => {});
            }
            return response;
          }),
      ),
    );
  }
});

// Safe Web Push handler: validates fields and restricts click target to app match routes.
function safeAppRoute(rawUrl) {
  if (typeof rawUrl !== "string") return "/";
  if (/^\/match\/[A-Za-z0-9_-]{1,32}$/.test(rawUrl)) return rawUrl;
  return "/";
}

self.addEventListener("push", (event) => {
  let payload;
  try {
    payload = event.data ? event.data.json() : null;
  } catch {
    payload = null;
  }
  const title =
    payload && typeof payload.title === "string"
      ? payload.title.slice(0, 120)
      : "Krikbuzz Live wicket alert";
  const body =
    payload && typeof payload.body === "string"
      ? payload.body.slice(0, 200)
      : "A wicket fell in your followed match.";
  const tag =
    payload && typeof payload.tag === "string"
      ? payload.tag.slice(0, 80)
      : "krikbuzz-wicket";
  const url = safeAppRoute(payload && payload.url);

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath = safeAppRoute(
    event.notification.data && event.notification.data.url,
  );
  const fullUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if (
            client.url.startsWith(self.location.origin) &&
            "focus" in client
          ) {
            if ("navigate" in client) {
              return client.navigate(fullUrl).then(() => client.focus());
            }
            return client.focus();
          }
        }
        return self.clients.openWindow(fullUrl);
      }),
  );
});
