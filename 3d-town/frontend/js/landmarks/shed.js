/** Factory shed of the industrial avenue, any size: see hall.js. Its walls come from the world generator. */
import { make } from './hall.js';
const H = make(); export const { build, supports, light } = H;
export const solids = () => [], doors = [], lamps = [];
