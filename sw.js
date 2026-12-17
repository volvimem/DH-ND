'use strict';

// Static app shell only. Auth, Firebase data, functions, and private media stay on the network.
const VERSION = 'dhnd-v0.1.27-perfil-chave';
const APP_SCOPE = new URL(self.registration.scope);
const SCOPE = APP_SCOPE.href;
const CACHE_SCOPE = 'dhnd-public:' + SCOPE + ':';
const SHELL_CACHE = CACHE_SCOPE + 'shell:' + VERSION;
const RUNTIME_CACHE = CACHE_SCOPE + 'runtime:' + VERSION;
const localURL = path => new URL(path, SCOPE).href;

const ESSENTIAL_LOCAL = [
  './index.html', './script.js?v=204',
  './offline-journal.js?v=1',
  './ranking-policy.js?v=6', './season-policy.js?v=1',
  './maintenance.js?v=8', './maintenance-admin.js?v=1', './roster-policy.js?v=3',
  './direct-timing.js?v=6', './direct-timing.css?v=5',
  './style.css?v=170',
  './logo-login.png?v=1',
  './dhclub.html', './dhclub.js?v=60', './dhclub.css?v=7',
  // DH-Club is a separate page and still references the v5 query.
  './maintenance.js?v=5',
  './manifest.json?v=17', './logo.png?v=17',
  './mobile-navigation.js?v=3', './mobile-navigation.js?v=4', './login-recovery-ui.js?v=5',
  './icons/dh-nordeste-192.png?v=17', './icons/dh-nordeste-512.png?v=17'
];

const ESSENTIAL_CDN = [
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css',
  ...['app', 'auth', 'functions', 'database', 'storage', 'messaging'].map(
    name => 'https://www.gstatic.com/firebasejs/9.6.1/firebase-' + name + '-compat.js'
  ),
  ...['app', 'auth', 'database', 'functions'].map(
    name => 'https://www.gstatic.com/firebasejs/9.7.0/firebase-' + name + '-compat.js'
  )
];

const OPTIONAL_LOCAL = [
  './logo_cbc.png',
  ...[
    'trek-session', 'santa-cruz-v10', 'commencal-supreme-dh-v5',
    'specialized-demo-race', 'canyon-sender-cfr', 'yt-tues', 'giant-glory-advanced',
    'scott-gambler', 'pivot-phoenix', 'gt-fury'
  ].map(name => './bikes/' + name + '.png'),
  './sounds/wrapped/wrapped-theme.mp3?v=3'
];

const OPTIONAL_CDN = [
  ...['6.5.1', '6.5.2'].flatMap(version => [
    'solid-900', 'regular-400', 'brands-400'
  ].map(font => 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/' + version +
    '/webfonts/fa-' + font + '.woff2')),
  'https://html2canvas.hertzen.com/dist/html2canvas.min.js',
  'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js'
];

const NAVIGATION_PAGES = new Set(['', 'index.html', 'dhclub.html']);
const NAVIGATION_QUERY = new Set(['release', 'check', 'verificacao', 'v']);
const PUBLIC_PATHS = new Set([...ESSENTIAL_LOCAL, ...OPTIONAL_LOCAL]
  .map(path => new URL(path, SCOPE).pathname)
  .filter(path => !NAVIGATION_PAGES.has(path.slice(APP_SCOPE.pathname.length))));
const PUBLIC_CDN = new Set([...ESSENTIAL_CDN, ...OPTIONAL_CDN]);

function isPublicRequest(request) {
  return request.method === 'GET' && !request.headers.has('authorization') &&
    !request.headers.has('range');
}

function isKnownNavigation(request, url) {
  if (!isPublicRequest(request) || request.mode !== 'navigate' ||
      url.origin !== APP_SCOPE.origin || !url.pathname.startsWith(APP_SCOPE.pathname)) return false;
  const relative = url.pathname.slice(APP_SCOPE.pathname.length);
  // Only simple version/check flags. Never cache or fall back for auth, reset, or unknown URLs.
  return NAVIGATION_PAGES.has(relative) && [...url.searchParams].every(
    ([key, value]) => NAVIGATION_QUERY.has(key) && /^\d+$/.test(value)
  );
}

function isKnownAsset(request, url) {
  if (!isPublicRequest(request) || request.mode === 'navigate') return false;
  if (url.origin === APP_SCOPE.origin) {
    return url.pathname.startsWith(APP_SCOPE.pathname) &&
      PUBLIC_PATHS.has(url.pathname) &&
      (!url.search || /^\?v=\d+$/.test(url.search));
  }
  return PUBLIC_CDN.has(url.href);
}

function isPublicResponse(response) {
  return !!response && response.ok && !response.redirected &&
    response.type !== 'opaque' && response.type !== 'opaqueredirect';
}

async function fetchPublic(url, milliseconds) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), milliseconds);
  try {
    // Deliberately omit all credentials for public assets, including same-origin assets.
    // Required CDN resources support CORS; this lets us verify their actual HTTP status.
    return await fetch(new Request(url, {
      mode: new URL(url).origin === APP_SCOPE.origin ? 'same-origin' : 'cors',
      credentials: 'omit', cache: 'reload', redirect: 'error', signal: controller.signal
    }));
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchAndSave(cache, url) {
  const response = await fetchPublic(url, 20000);
  if (!isPublicResponse(response)) throw new Error('Recurso obrigatório indisponível: ' + url);
  const pageAssets = {
    'index.html': ['ranking-policy.js?v=6', 'script.js?v=204', 'style.css?v=170', 'mobile-navigation.js?v=4', 'roster-policy.js?v=3',
      'login-recovery-ui.js?v=5', 'maintenance.js?v=8', 'offline-journal.js?v=1', 'direct-timing.js?v=6'],
    'dhclub.html': ['ranking-policy.js?v=6', 'dhclub.js?v=60', 'dhclub.css?v=7', 'maintenance.js?v=5', 'mobile-navigation.js?v=3']
  };
  for (const [page, refs] of Object.entries(pageAssets)) {
    if (url !== localURL('./' + page)) continue;
    const html = await response.clone().text();
    if (!refs.every(ref => html.includes('"' + ref + '"'))) {
      throw new Error('O HTML ainda não está na mesma versão do pacote offline.');
    }
  }
  await cache.put(url, response);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // Do not activate a replacement with only half an application available.
    const cache = await caches.open(SHELL_CACHE);
    const required = [...ESSENTIAL_LOCAL.map(localURL), ...ESSENTIAL_CDN];
    const results = await Promise.allSettled(required.map(url => fetchAndSave(cache, url)));
    const failed = results.find(result => result.status === 'rejected');
    if (failed) {
      await caches.delete(SHELL_CACHE);
      throw failed.reason;
    }
    // Cosmetic assets, export helpers and presentation media may fail independently.
    await Promise.allSettled([...OPTIONAL_LOCAL.map(localURL), ...OPTIONAL_CDN].map(async url => {
      const response = await fetchPublic(url, 6000);
      if (isPublicResponse(response)) await cache.put(url, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Only touch public caches created by this app under this exact registration scope.
    // Never delete queues, Firebase persistence or other app scopes.
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_SCOPE) &&
      key !== SHELL_CACHE && key !== RUNTIME_CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function matchCurrent(request) {
  // The request has already passed the strict public allowlist. Use its exact
  // URL with the anonymous cache key, regardless of the asset fetch mode/Origin.
  const key = request.url;
  const shell = await caches.open(SHELL_CACHE).catch(() => null);
  const installed = await shell?.match(key).catch(() => null);
  if (installed) return installed;
  const runtime = await caches.open(RUNTIME_CACHE).catch(() => null);
  return await runtime?.match(key).catch(() => null);
}

async function cacheFirst(request) {
  const cached = await matchCurrent(request);
  if (cached) return cached;
  try {
    const response = await fetchPublic(request.url, 20000);
    if (isPublicResponse(response)) {
      const cache = await caches.open(RUNTIME_CACHE).catch(() => null);
      if (cache) await cache.put(request.url, response.clone()).catch(() => {});
    }
    return response;
  } catch (_) {
    // CDN without CORS may still be usable online in its original request mode.
    // Do not cache that response, because its public status is not verifiable.
    try { return await fetch(request); } catch (_) { return Response.error(); }
  }
}

async function navigationFirst(request) {
  // Return network if available; keep the offline shell fixed to the coherently installed release.
  // Do not runtime-cache arbitrary query URLs or newer HTML without its required assets.
  if (self.navigator?.onLine !== false) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try { return await fetch(request, { signal: controller.signal, cache: 'no-store' }); }
    catch (_) { /* real network failure, timeout, or loss of connectivity */ }
    finally { clearTimeout(timeout); }
  }
  const relative = new URL(request.url).pathname.slice(APP_SCOPE.pathname.length);
  const page = relative || 'index.html';
  const shell = await caches.open(SHELL_CACHE).catch(() => null);
  return await shell?.match(localURL('./' + page)).catch(() => null) || Response.error();
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (isKnownNavigation(request, url)) {
    event.respondWith(navigationFirst(request));
  } else if (isKnownAsset(request, url)) {
    event.respondWith(cacheFirst(request));
  }
  // All other requests (especially mutations, account functions, RTDB and private storage) are untouched.
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'DHPE_OFFLINE_STATUS') return;
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const required = [...ESSENTIAL_LOCAL.map(localURL), ...ESSENTIAL_CDN];
    const missing = [];
    for (const url of required) {
      if (!(await cache.match(url))) missing.push(url);
    }
    event.ports[0]?.postMessage({
      version: VERSION, ready: missing.length === 0,
      requiredCount: required.length, missing
    });
  })());
});

// Firebase notifications are independent of the static shell.
// If the imported CDN scripts are unavailable, offline navigation still works.
try {
  importScripts('https://www.gstatic.com/firebasejs/9.6.1/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/9.6.1/firebase-messaging-compat.js');
  
  firebase.initializeApp({
    apiKey: "AIzaSyDilUDfyFsebnbQ9pAXyL7ptbSy5CY_cmk",
    authDomain: "fpc-per.firebaseapp.com",
    databaseURL: "https://fpc-per-default-rtdb.firebaseio.com",
    projectId: "fpc-per",
    storageBucket: "fpc-per.firebasestorage.app",
    messagingSenderId: "817616563956",
    appId: "1:817616563956:web:21dbbbcbb69e0cae10f8a1"
  });
  
  const messaging = firebase.messaging();
  
  messaging.onBackgroundMessage((payload) => {
  
      console.log(
          "[SW] Push recebido em segundo plano:",
          payload
      );
  
      // Se a mensagem já possui "notification",
      // o próprio Firebase/Chrome mostra o aviso.
      // Não mostramos novamente para evitar duplicidade.
      if (payload && payload.notification) {
  
          console.log(
              "[SW] Notificação visual será exibida pelo Firebase/Chrome."
          );
  
          return;
      }
  
      // Fallback para mensagens antigas enviadas somente com DATA.
      const titulo =
          payload?.data?.title ||
          "DH-ND";
  
      const corpo =
          payload?.data?.body ||
          "Você recebeu uma nova notificação.";
  
      const options = {
  
          body: corpo,
  
          icon: "./icons/dh-nordeste-192.png?v=17",
          badge: "./icons/dh-nordeste-192.png?v=17",
  
          vibrate: [200, 100, 200],
  
          tag: "dhpe-" + Date.now(),
  
          renotify: true,
  
          data: {
              url: "./"
          }
      };
  
      return self.registration.showNotification(
          titulo,
          options
      );
  });
} catch (error) {
  console.warn('[DH-ND Offline] Push indisponível nesta sessão:', error?.message);
}

// ==========================================================
// CLIQUE NA NOTIFICAÇÃO
// ==========================================================

self.addEventListener("notificationclick", (event) => {

    console.log(
        "[SW] Usuário clicou na notificação."
    );

    event.notification.close();

    const url =
        event.notification.data &&
        event.notification.data.url
            ? event.notification.data.url
            : "./";

    const page = new URL(url, SCOPE);
    if (page.origin !== APP_SCOPE.origin || !page.pathname.startsWith(APP_SCOPE.pathname)) return;

    event.waitUntil(

        clients.matchAll({
            type: "window",
            includeUncontrolled: true
        }).then((clientList) => {

            for (const client of clientList) {

                if ("focus" in client) {

                    client.navigate(page.href);

                    return client.focus();
                }
            }

            if (clients.openWindow) {

                return clients.openWindow(page.href);
            }
        })
    );
});
