import assert from 'node:assert/strict';
import { Transport } from '../frontend/js/transport/index.js';
const t=Object.create(Transport.prototype);Object.assign(t,{cars:[],taxi:{prompt:()=>undefined},ride:null,metro:null,_b:{},fare:0,ticket:0});
t.aside=()=>({x:-1.8,y:0,z:4.35});
const c={no:0,x:0,y:0,z:0,side:1,dir:0,show:0,v:0,line:{n:27,stops:[{name:'A'},{name:'B'}],goal:()=> 'B'},local:(x,z,out)=>Object.assign(out,{x,z})};t.cars=[c];
assert.equal(t.prompt({x:-4.15,y:0,z:6.15}).local,'tram_walk','A visible boarding prompt outside server range must walk to the actual door first');
assert.equal(t.prompt({x:-1.8,y:0,z:4.35}).payload.cmd,'board');
assert.equal(t.prompt({x:-1.8,y:4,z:4.35}),undefined,'A player upstairs must not be offered boarding on the street');
console.log('OK: boarding range, walk to open door and floor separation.');
