import { WatchApp } from './app.js';
import { browserStorage, Store } from './store.js';

function boot(): void {
  const root = document.getElementById('watch-app');
  if (!root) return;
  const main = document.getElementById('top');
  root.textContent = '';
  const app = new WatchApp({
    root,
    store: new Store(browserStorage()),
    fetchFn: (url, init) => fetch(url, { ...init, cache: 'no-store', credentials: 'omit' }),
    onTheme: (t) => {
      document.documentElement.setAttribute('data-watch-theme', t);
      main?.setAttribute('data-theme', t);
    },
  });
  document.querySelectorAll('[data-watch-demo]').forEach((b) =>
    b.addEventListener('click', () => {
      app.startDemo();
      root.scrollIntoView({ block: 'start' });
    }),
  );
  if (location.hash === '#demo') app.startDemo();
  (window as unknown as { __watch?: WatchApp }).__watch = app;
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
