const CACHE = 'draftpunk-v156';

const PRECACHE = [
    './',
    './index.html',
    './style.css?v=20261224a',
    './script.js',
    './fx.js',
    './sidebar.js',
    './period-notice.js',
    './streak.js',
    './streak-ui.js',
    './repair-nov2026.js',
    './push.js',
    './data.js',
    './DRAFTPUNK.png',
    './partner.png',
    './bosses/1.png',
    './bosses/2.png',
    './bosses/3.png',
    './bosses/4.png',
    './bosses/5.png',
    './bosses/6.png',
    './bosses/7.png',
    './bosses/8.png',
    './bosses/9.png',
    './bosses/10.png',
    './bosses/11.png',
    './bosses/12.png',
    './bosses/13.png',
    './bosses/14.png',
    './bosses/15.png',
    './wordrunner.html',
    './wordrunner.js',
    './wordrunner-data.js',
    './sprint-editor.js',
    './buddy-reveal.js',
    './beat-notes.html',
    './beat-notes.js',
    './characters.html',
    './characters.js',
    './backup.js',
    './start-over.js',
    './chapter-store.js',
    './buddy-data.js',
    './sync.js',
    './data-merge.js',
    './theme.js',
    './sounds.js',
    './groups.html',
    './groups.js',
    './write.html',
    './write.js',
    './wordcount.js',
    './chapter-merge.js',
    './messages.html',
    './messages.js',
    './reactions.js',
    './privacy.html',
    './terms.html',
    './faq.html',
    './about.html',
    './sentry.js',
    './notes.html',
    './notes.js',
    './tracker.js',
    './evidence.js',
    './record.html',
    './record.js',
    './export.js',
    './import.js',
    './versions.js',
    './nav-height.js',
    './friend-picker.js',
    './tips.js',
    './welcome.js',
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE).then(cache => cache.addAll(PRECACHE))
    );
    self.skipWaiting();
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
        )
    );
    self.clients.claim();
});

// Network-first for HTML/JS/CSS — always serve fresh code, fall back to cache offline
// Cache-first for images — they rarely change
self.addEventListener('fetch', event => {
    // Cache API only supports GET — skip everything else (Firebase POST calls etc.)
    if (event.request.method !== 'GET') return;

    const url = new URL(event.request.url);
    const isImage = /\.(png|jpg|jpeg|gif|svg|webp|ico)$/i.test(url.pathname);

    if (isImage) {
        event.respondWith(
            caches.match(event.request).then(cached => {
                if (cached) return cached;
                return fetch(event.request).then(response => {
                    if (!response.ok) return response;
                    const clone = response.clone();
                    caches.open(CACHE).then(cache => cache.put(event.request, clone));
                    return response;
                });
            })
        );
    } else {
        event.respondWith(
            fetch(event.request).then(response => {
                if (!response.ok) return response;
                const clone = response.clone();
                caches.open(CACHE).then(cache => cache.put(event.request, clone));
                return response;
            }).catch(() => caches.match(event.request)
                // Offline: pages ask for files with a ?v= version on the end;
                // fall back to the precached copy saved without it
                .then(hit => hit || caches.match(event.request, { ignoreSearch: true })))
        );
    }
});

// ── Notifications ────────────────────────────────────────────────────────────
// Sent by the "draftpunk" Cloud Functions as data-only FCM messages. Every push
// must show a notification (Safari and Chrome both require it).
self.addEventListener('push', event => {
    let payload = {};
    try { payload = event.data ? event.data.json() : {}; } catch (e) { payload = {}; }
    const d = payload.data || payload.notification || payload || {};
    const title = d.title || 'DRAFT PUNK';
    const options = {
        body: d.body || '',
        icon: './icon-192.png',
        badge: './icon-192.png',
        data: { url: d.url || 'write.html' }
    };
    // Same tag replaces the previous one (e.g. a busy group chat shows one
    // notification, not twenty)
    if (d.tag) { options.tag = d.tag; options.renotify = true; }
    event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    const target = new URL((event.notification.data && event.notification.data.url) || 'write.html', self.registration.scope).href;
    event.waitUntil((async () => {
        const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const w of wins) {
            if (w.url.split('#')[0] === target.split('#')[0] && 'focus' in w) {
                if (w.url !== target && 'navigate' in w) { try { await w.navigate(target); } catch (e) {} }
                return w.focus();
            }
        }
        // Never navigate another open page away (it could be mid-writing):
        // open the target in a new window instead.
        return self.clients.openWindow(target);
    })());
});
