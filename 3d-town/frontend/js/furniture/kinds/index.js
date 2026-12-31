import * as living from './living.js';
import * as kitchen from './kitchen.js';
import * as bedroom from './bedroom.js';
import * as bath from './bath.js';
import * as pub from './public.js';
export const KINDS = { ...living, ...kitchen, ...bedroom, ...bath, ...pub };
