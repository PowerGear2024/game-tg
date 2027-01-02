/** Telegram Mini App adapter: signed initData, haptics, safe areas, fullscreen, back button, theme. Harmless in a plain browser. */

const DEV_KEY = 'town3d_dev_key';
const BG = '#1c2838';

export class TelegramBridge {
  constructor() {
    this.app = window.Telegram?.WebApp || null;
    this.isTelegram = Boolean(this.app && this.app.initData);
    this._back = null;
  }

  _try(fn) { try { return fn(this.app); } catch { return undefined; } }
  _has(v) { return Boolean(this.app?.isVersionAtLeast?.(v)); }

  init() {
    this._safeArea();
    for (const [t, ev] of [[window, 'orientationchange'], [window.visualViewport, 'resize'], [document, 'fullscreenchange']]) t?.addEventListener(ev, () => { this._safeArea(); setTimeout(() => this._safeArea(), 300); }); // some phones report the new size late
    if (!this.isTelegram) return;
    this._try((a) => a.ready());
    this._try((a) => a.expand());
    this._try((a) => a.setHeaderColor?.(BG));
    this._try((a) => a.setBackgroundColor?.(BG));
    if (this._has('7.10')) this._try((a) => a.setBottomBarColor?.(BG));
    if (this._has('7.7')) this._try((a) => a.disableVerticalSwipes?.());
    if (this._has('6.2')) this._try((a) => a.enableClosingConfirmation?.());
    if (this._has('8.0') && /^(ios|android)/.test(this.app.platform || '')) this._try((a) => a.requestFullscreen?.());
    for (const ev of ['safeAreaChanged', 'contentSafeAreaChanged', 'viewportChanged', 'fullscreenChanged', 'fullscreenFailed', 'activated']) this._try((a) => a.onEvent(ev, () => this._safeArea()));
    this._try((a) => a.onEvent('themeChanged', () => this._theme()));
    this._theme();
    this._try((a) => a.BackButton?.onClick(() => this._back?.()));
  }

  /** CSS variables --safe-top/right/bottom/left in px: device cut-outs plus Telegram's own floating buttons. */
  _safeArea() {
    const s = this.app?.safeAreaInset || {}, c = this.app?.contentSafeAreaInset || {};
    const st = document.documentElement.style;
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const px = (s[side] || 0) + (c[side] || 0);
      st.setProperty(`--safe-${side}`, this.isTelegram && px ? `${px}px` : `env(safe-area-inset-${side}, 0px)`);
    }
    // The stable height ignores half-dragged sheets, so the HUD does not jump while the window is being pulled.
    const h = this.isTelegram && (this.app.viewportStableHeight || this.app.viewportHeight);
    st.setProperty('--app-height', h ? `${Math.round(h)}px` : '100dvh');
    window.dispatchEvent(new Event('town:viewport'));
  }

  _theme() { document.documentElement.dataset.tgTheme = this.app?.colorScheme || 'light'; }

  toggleFullscreen() {
    if (this.isTelegram && this._has('8.0')) { this._try((a) => (a.isFullscreen ? a.exitFullscreen() : a.requestFullscreen())); return; }
    if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  /** Show Telegram's back arrow while something is open; pass null to hide it. */
  setBack(fn) {
    this._back = fn;
    if (this.isTelegram && this._has('6.1')) this._try((a) => (fn ? a.BackButton.show() : a.BackButton.hide()));
  }

  getInitData() { return this.app?.initData || ''; }

  getStartParam() {
    const raw = this.app?.initDataUnsafe?.start_param || new URLSearchParams(location.search).get('tgWebAppStartParam') || new URLSearchParams(location.search).get('startapp') || '';
    return String(raw).trim().slice(0, 64);
  }

  shareLink(url, text = '') {
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(url)}${text ? `&text=${encodeURIComponent(text)}` : ''}`;
    if (this.isTelegram && this.app?.openTelegramLink) {
      this._try((a) => a.openTelegramLink(shareUrl));
      return true;
    }
    try { window.open(shareUrl, '_blank', 'noopener,noreferrer'); return true; } catch { return false; }
  }

  openInvoice(url) {
    return new Promise((resolve) => {
      if (this.isTelegram && this.app?.openInvoice) {
        try {
          this.app.openInvoice(url, (status) => resolve(status || 'unknown'));
          return;
        } catch { /* fall through */ }
      }
      resolve('unavailable');
    });
  }

  getDevKey() {
    const forced = new URLSearchParams(location.search).get('dev');
    if (forced) return forced;
    try {
      let key = localStorage.getItem(DEV_KEY);
      if (!key) { key = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`; localStorage.setItem(DEV_KEY, key); }
      return key;
    } catch { return `mem_${Math.random().toString(36).slice(2, 10)}`; }
  }

  resetDevKey() {
    const k = `dev_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    try { localStorage.setItem(DEV_KEY, k); } catch { /* private mode */ }
    return k;
  }

  haptic(kind = 'light') {
    if (!this.isTelegram || !this._has('6.1')) return;
    this._try(({ HapticFeedback: h }) => {
      if (kind === 'success' || kind === 'warning' || kind === 'error') h.notificationOccurred(kind);
      else if (kind === 'select') h.selectionChanged();
      else h.impactOccurred(kind);
    });
  }
}
