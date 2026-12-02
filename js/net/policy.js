// Paid features fail closed pending trusted purchase verification and server authorization.
export const FREE = Object.freeze(['morning-dojo','noon-temple']);
export function allowed(mode,stage,count,pro=false,authorized=false){
  if(![...FREE,'night-castle'].includes(stage)||!Number.isInteger(count)||count<1||count>4)return false;
  if(mode==='local')return FREE.includes(stage)||pro===true;
  if(mode==='qr')return FREE.includes(stage)&&count===2;
  return (mode==='quick'&&count===2||mode==='room'&&count>=2)&&pro===true&&authorized===true;
}
export const idOK=id=>typeof id==='string'&&/^[a-f0-9]{24}$/.test(id);
export const rosterOK=(ids,max)=>Array.isArray(ids)&&ids.length>=2&&ids.length<=max&&ids.every(idOK)&&new Set(ids).size===ids.length;
export const inputOK=(p,n)=>p&&Number.isSafeInteger(p.seq)&&p.seq>=0&&(p.action==='hold'&&typeof p.value==='boolean'||p.action==='tap'&&Number.isInteger(p.value)&&p.value>=0&&p.value<n);
export const newId=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,'0')).join('');
export function pairFor(ids,id){const a=[...new Set(ids.filter(idOK))].sort(),i=a.indexOf(id);if(i<0)return null;const p=a.slice(i-i%2,i-i%2+2);return p.length===2?p:null;}
