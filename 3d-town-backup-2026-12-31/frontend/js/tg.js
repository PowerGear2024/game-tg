/**
 * Telegram Mini App SDK adapter.
 * Extracts signed initData for backend HMAC-SHA256 verification and provides
 * safe haptic / viewport helpers. Falls back to a persistent devKey only when
 * the server explicitly runs with DEV_MODE=1.
 */

const DEV_KEY_STORAGE = 'town3d_dev_key';

export class TelegramBridge {
  constructor() {
    this.webApp = window.Telegram?.WebApp || null;
    this.isTelegram = Boolean(this.webApp && this.webApp.initData);
  }

  init() {
    if (!this.webApp) return;
    try {
      this.webApp.ready();
      this.webApp.expand();
      if (this.webApp.setHeaderColor) {
        this.webApp.setHeaderColor('#1c2838');
      }
      if (this.webApp.setBackgroundColor) {
        this.webApp.setBackgroundColor('#1c2838');
      }
      if (this.webApp.disableVerticalSwipes) {
        this.webApp.disableVerticalSwipes();
      }
    } catch {
      // Older Telegram clients may omit newer WebApp methods
    }
  }

  getInitData() {
    return this.webApp?.initData || '';
  }

  getDevKey() {
    try {
      let key = localStorage.getItem(DEV_KEY_STORAGE);
      if (!key) {
        key = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(DEV_KEY_STORAGE, key);
      }
      return key;
    } catch {
      return `mem_${Math.random().toString(36).slice(2, 10)}`;
    }
  }

  haptic(kind = 'light') {
    try {
      const hf = this.webApp?.HapticFeedback;
      if (!hf) return;
      if (kind === 'success' || kind === 'warning' || kind === 'error') {
        hf.notificationOccurred(kind);
      } else {
        hf.impactOccurred(kind);
      }
    } catch {
      // Ignore unsupported haptic calls
    }
  }
}
