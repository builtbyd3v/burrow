// Install/activate only. No fetch handler, so nothing is cached and /api/* is always live.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
