/**
 * Telegram Stars (XTR) cosmetic boutique and invite link helpers.
 * Purely cosmetic, zero pay-to-win. Uses Telegram openInvoice in TMA and dev-complete confirmation in DEV_MODE.
 */
import { h, icon, btn } from './dom.js';
import { t, cityName } from '../i18n.js';
import { empty, sure } from './property.js';

export function buildInviteLink(ref, ui) {
  const code = ref?.code || (ui.self?.no ? `inv_${ui.self.no}` : '');
  const bot = (ref?.botUsername || '').replace(/^@/, '');
  const app = ref?.appShortName || '';
  if (bot && app) return `https://t.me/${bot}/${app}?startapp=${encodeURIComponent(code)}`;
  if (bot) return `https://t.me/${bot}?startapp=${encodeURIComponent(code)}`;
  return `${location.origin}/?startapp=${encodeURIComponent(code)}`;
}

export class Stars {
  constructor(ui) {
    this.ui = ui;
    this.catalog = null;
    this.loading = false;
    this.busySku = null;
    this.confirm = null;
  }

  async load(force = false) {
    if (this.loading || (this.catalog && !force)) return;
    this.loading = true;
    try {
      this.catalog = await this.ui.h.fetchStarsCatalog?.();
    } catch {
      this.catalog = null;
    } finally {
      this.loading = false;
      this.ui.win.refresh('stars');
    }
  }

  onOk(m) {
    if (m?.supporter) {
      this.ui.self.supporter = true;
      this.ui.win.refresh('me');
    }
    this.ui.h.haptic?.('success');
    this.load(true);
  }

  async buy(item) {
    if (!item?.canBuy || this.busySku) return;
    this.busySku = item.sku;
    this.ui.win.refresh('stars');
    try {
      const inv = await this.ui.h.createStarsInvoice?.(item.sku);
      if (inv?.invoiceUrl) {
        const status = await this.ui.h.openInvoice?.(inv.invoiceUrl);
        if (status === 'paid') {
          this.ui.toast(t('stars.paid', { title: item.title }), 'success');
          this.ui.h.haptic?.('success');
          await this.load(true);
        } else if (status === 'failed') {
          this.ui.toast(t('stars.failed'), 'warn');
        }
      } else if (inv?.devMode && inv?.orderId) {
        await this.ui.h.devCompleteStars?.(inv.orderId);
        await this.load(true);
      } else {
        this.ui.toast(t('stars.unavailable'), 'warn');
      }
    } catch (e) {
      this.ui.toast(e?.message || t('stars.failed'), 'warn');
    } finally {
      this.busySku = null;
      this.confirm = null;
      this.ui.win.refresh('stars');
    }
  }
}

function stars(ui, w) {
  const S = ui.stars;
  if (!w.asked) { w.asked = true; S.load(true); }
  const C = S.catalog;
  if (S.loading && !C) {
    return w.fill({ title: t('stars.title'), body: empty('star3', t('stars.loading'), '') });
  }
  const items = C?.items || [];
  if (!items.length) {
    return w.fill({ title: t('stars.title'), body: empty('star3', t('stars.empty'), t('stars.unavailable')) });
  }
  const cards = items.map((it) => {
    const busy = S.busySku === it.sku;
    const isSupporter = it.sku === 'supporter_kharkiv' || Boolean(it.grants?.supporter) || (Boolean(it.unique) && it.icon === 'star3');
    const ownedTxt = it.owned > 0 ? t('stars.owned', { n: it.owned, max: it.max }) : '';
    const disabled = !it.canBuy || busy || !C.enabled;
    const cls = [!it.canBuy ? 'is-done' : '', isSupporter ? 'is-supporter' : ''].filter(Boolean).join(' ');
    return h('div.star-card', { cls },
      h('div.star-card__top',
        h('span.pic.wood.star-card__ic', { cls: isSupporter ? 'is-supporter' : '' }, icon(it.icon || 'star3')),
        h('div.grow',
          isSupporter ? h('span.rank.rank--star.star-card__badge', icon('star3'), t('stars.badge')) : null,
          h('h4', it.title),
          h('p.muted.small', it.desc),
          ownedTxt ? h('p.star-card__own', ownedTxt) : null)),
      h('div.star-card__foot',
        h('span.star-price', icon('star3'), h('b', String(it.stars))),
        btn(!it.canBuy ? t('stars.done') : busy ? t('stars.wait') : t('stars.buy'), () => {
          if (C.devMode) { S.confirm = it; w.render(w); } else S.buy(it);
        }, { cls: `btn--sm${isSupporter && it.canBuy ? ' star-card__cta' : ''}`, disabled })));
  });

  w.fill({
    title: t('stars.title'),
    body: [
      h('p.told.star-note', icon('star3'), h('span', t('stars.note', { city: cityName(ui.city) }))),
      C.devMode ? h('p.own.star-dev', icon('info'), t('stars.devNote')) : null,
      h('div.stars-grid', cards),
    ],
    foot: S.confirm
      ? sure(
          t('stars.confirmTitle', { title: S.confirm.title }),
          t('stars.confirmBody', { n: S.confirm.stars }),
          t('stars.buy'),
          () => S.buy(S.confirm),
          () => { S.confirm = null; w.render(w); },
        )
      : null,
  });
}

export const STARS_SCREENS = { stars };
