/** Workshops on the industrial avenue: see hall.js. */
import { make } from './hall.js';
const H = make({ w: 60, d: 20.8, h: 10, sign: 'МАЙСТЕРНІ', col: '#a0614a' });
export const { build, solids, supports, light } = H, doors = H.doorsOf({});
export const lamps = [{ pos: [0, 4.6, 12.6], color: '#ffd9a4', intensity: 30, range: 14 }];
