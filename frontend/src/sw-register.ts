import { registerSW } from 'virtual:pwa-register'

/**
 * Register the service worker in production builds only, and only on secure
 * origins (HTTPS or localhost). On plain http://<lan-ip> this is a silent no-op
 * and the app works as a normal web page.
 */
export function registerServiceWorker() {
  if (!import.meta.env.PROD) return
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return
  try {
    // autoUpdate: new SW skips waiting, claims clients, and the page reloads onto it.
    registerSW({ immediate: true })
  } catch {
    // Ignore: the app works without a service worker.
  }
}
