/** Cable car station «Парк» with the first half of the line. */
import { station } from './cable.js';
export const { build, extra, solids, supports, doors, lamps, light } = station({ park: true, turn: -0.1672, y: 6, sign: 'КАНАТНА ДОРОГА' });
