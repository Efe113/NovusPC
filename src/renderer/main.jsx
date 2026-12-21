import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/globals.css';

/* Anything that fails to load would otherwise leave a silent half-rendered UI. */
window.addEventListener('error', (event) => {
  const node = event.target;
  if (node && node !== window && (node.src || node.href)) {
    console.error(`[asset] yüklenemedi: ${node.src || node.href}`);
  } else {
    console.error(`[renderer] ${event.message} @ ${event.filename}:${event.lineno}`);
  }
}, true);
window.addEventListener('unhandledrejection', (event) => {
  console.error(`[renderer] yakalanmayan promise: ${event.reason}`);
});

/**
 * StrictMode is deliberately left off: the embedded-tab bounds reporter and the
 * stat pollers must attach exactly one listener per mount, and the double-invoke
 * in development would create duplicate native tabs.
 */
createRoot(document.getElementById('root')).render(<App />);
