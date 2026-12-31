/** kind → { fn(k,p), variants, colors?, pal? }. p = { v: variant, broken, ...params, ...state }. */
export const KINDS = {};
export const def = (kind, fn, o = {}) => { KINDS[kind] = { fn, variants: 1, ...o }; };
