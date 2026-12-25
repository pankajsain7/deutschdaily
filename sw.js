// Bump the cache version when any precached asset changes.
importScripts('/src/lid-catalog.js?v=20261213');

const CACHE_VERSION = 'dd-v45-lid';
const APP_PAGE = '/index.html';
const LID_IMAGES = [...new Set(LID_QUESTIONS.flatMap(
  question => (question.figures || []).map(figure => `/src/assets/lid/${figure.file}`),
))];
const APP_SHELL = [
  APP_PAGE,
  '/src/styles/lid.css?v=solo-8',
  '/src/styles/pwa.css?v=20261224',
  '/src/lid-catalog.js?v=20261213',
  '/src/lid-english.js?v=20261213',
  '/src/lid-learning.js?v=20261225-6',
  '/src/lid-voice.js?v=1',
  '/src/lid-view.js?v=20261225-7',
  '/src/lid-sync.js?v=2',
  '/src/pwa.js?v=20261224',
  '/src/assets/lid-logo.svg',
  '/src/assets/fonts/source-sans-3.woff2',
  '/src/assets/icon-180.png',
  '/src/assets/icon-192.png',
  '/src/assets/icon-512.png',
  '/manifest.json',
  ...LID_IMAGES,
];
const SHELL_ASSETS = new Set(APP_SHELL);

// Earlier installs and bookmarks open /DEDaily.html. The old vocabulary app always has ?view= or ?mode=.
function opensLiD({ pathname, searchParams: query }) {
  if (pathname === '/' || pathname === APP_PAGE) return true;
  return pathname === '/DEDaily.html'
    && (query.get('view') === 'leben-in-deutschland' || !(query.has('view') || query.has('mode')));
}

function precache(cache, paths) {
  return cache.addAll(paths.map(path => new Request(path, { cache: 'reload' })));
}

self.addEventListener('install', event => {
  // Take over right away; otherwise installed apps keep the old version until every window closes.
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_VERSION).then(cache => precache(cache, APP_SHELL)));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => /^dd-v\d/.test(key) && key !== CACHE_VERSION)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || request.method !== 'GET') return;

  const path = request.mode === 'navigate' && opensLiD(url) ? APP_PAGE : url.pathname + url.search;
  if (!SHELL_ASSETS.has(path)) return;

  event.respondWith(
    caches.match(path, { cacheName: CACHE_VERSION }).then(response => response || fetch(request)),
  );
});
