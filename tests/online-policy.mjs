import assert from 'node:assert/strict';
import {allowed,idOK,rosterOK,inputOK,pairFor} from '../js/net/policy.js';
let cases=0;
for(const mode of ['local','qr','quick','room','other'])for(const stage of ['morning-dojo','noon-temple','night-castle','bad'])for(const n of [0,1,2,3,4,5])for(const p of [false,true])for(const a of [false,true]){
const valid=['morning-dojo','noon-temple','night-castle'].includes(stage)&&n>=1&&n<=4,free=stage!=='night-castle';
assert.equal(allowed(mode,stage,n,p,a),valid&&(mode==='local'?(free||p):mode==='qr'?free&&n===2:mode==='quick'?p&&a&&n===2:mode==='room'?p&&a&&n>=2:false));cases++;}
const ids=['a','b','c','d'].map(x=>x.repeat(24));assert(idOK(ids[0]));assert(!idOK('bad'));assert(rosterOK(ids.slice(0,2),2));assert(!rosterOK(ids,2));assert(!rosterOK([ids[0],ids[0]],2));
assert.deepEqual(pairFor(ids,ids[3]),ids.slice(2));assert(inputOK({seq:1,action:'hold',value:false},2));assert(inputOK({seq:2,action:'tap',value:1},2));assert(!inputOK({seq:2,action:'tap',value:2},2));assert(!inputOK({seq:-1,action:'hold',value:true},2));
console.log('PASS policy cases='+cases+' plus roster/input/pair validation');
