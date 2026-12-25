import { AppState } from 'react-native';
import { api } from './api';

const IDLE_MS = 30 * 60_000; // the server's limit for sessions without "Remember me"
const KEEP_ALIVE_MS = 5 * 60_000;

let lastTouch = 0;
let lastKeepAlive = 0;

/** Any touch, click or key. Reading a long list without loading anything still counts as activity. */
export function touched(): void {
  const now = Date.now();
  if (now - lastTouch >= IDLE_MS) return; // too late: the check below is about to sign out
  lastTouch = now;
  if (now - lastKeepAlive > KEEP_ALIVE_MS) {
    lastKeepAlive = now;
    void api.me().catch(() => undefined);
  }
}

/** Calls onIdle once after 30 quiet minutes, including minutes spent locked or in the background. */
export function watchIdle(onIdle: () => void): () => void {
  lastTouch = lastKeepAlive = Date.now();
  const check = () => {
    if (Date.now() - lastTouch < IDLE_MS) return;
    stop();
    onIdle();
  };
  const timer = setInterval(check, 15_000);
  const appState = AppState.addEventListener('change', (next) => { if (next === 'active') check(); });
  const stop = () => { clearInterval(timer); appState.remove(); };
  return stop;
}
