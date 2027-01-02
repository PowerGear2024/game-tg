import assert from 'node:assert/strict';
import * as data from '../frontend/js/ui/data.js';

assert.equal(typeof data.cityClock, 'function', 'HUD needs real city time, separately from the accelerated story clock');
assert.deepEqual(data.cityClock(Date.parse('2027-01-01T21:47:00Z')), { time: '23:47', date: '01.01.2027', hour: 23 + 47 / 60 });
assert.deepEqual(data.cityClock(Date.parse('2027-01-01T23:58:00Z')), { time: '01:58', date: '02.01.2027', hour: 1 + 58 / 60 });
assert.deepEqual(data.cityClock(Date.parse('2026-07-01T09:03:00Z')), { time: '12:03', date: '01.07.2026', hour: 12 + 3 / 60 });
assert.deepEqual(data.cityClock(Date.parse('2027-01-01T09:03:00Z'), 'UTC'), { time: '09:03', date: '01.01.2027', hour: 9 + 3 / 60 });
assert.equal(data.clockText({ hour: 19.5 }), '19:30', 'story scheduling keeps its independent clock');
console.log('OK: real city date, minute precision, midnight, summer offset and independent game time.');
