import {RealtimeClient} from './net/realtime.js';
import {renderQrSvg} from './net/qr.js';
import {allowed,idOK,rosterOK,inputOK,newId,pairFor} from './net/policy.js';
import {CONFIG} from './net/config.js';
// SHOOTOUT 4's transport, isolated NIN2 topics. Public QR is casual only.
const $=s=>document.querySelector(s),game=()=>window.TONO;
const ja=()=>game().S.lang==='ja',tr=(a,b)=>ja()?a:b;
const show=id=>$(id).classList.add('show'),hide=id=>$(id).classList.remove('show');
function status(a,b){$('#netStatus').textContent=tr(a,b)}
// No localStorage, query parameter or public peer claim can grant Pro.
window.NIN2Access=Object.freeze({canStage:id=>allowed('local',id,1),canMode:(m,id,n)=>allowed(m,id,n),verifiedPro:()=>false});
const access=window.NIN2Access;
let s=null,interval=null,seq=0,held=false,lastSend=0,lastPulse=0;
const stage=()=>game().UI.stageId;
const seconds=id=>{const st=game().DATA.stages.find(x=>x.id===id);return st.seconds.includes(game().UI.seconds)?game().UI.seconds:st.defaultSeconds};
function send(event,body={}){if(s?.client.joined(s.topic))s.client.broadcast(s.topic,event,{...body,from:s.id,session:s.session});}
function reset(bye=true){const old=s;if(!old)return;if(bye)send('bye');s=null;clearInterval(interval);interval=null;held=false;old.client.close();$('#netStart').disabled=true;$('#netQr').replaceChildren();$('#netInvite').value='';}
function fail(a,b){if(game().G.network&&game().G.running)game().abortNet();reset(false);show('#onlineModal');status(a,b);}
function open(role,mode,id,session,st,count,topic){
  reset();const client=new RealtimeClient({url:CONFIG.url,key:CONFIG.key,clientId:id});
  const a={client,id,role,mode,session,stage:st,count,topic,host:role==='host'?id:null,roster:role==='host'?[id]:[],started:Date.now(),lastSeen:Date.now(),last:{},readyIds:{},inputSeq:{},stateSeq:0,received:-1,playing:false,ready:false,finishing:0};s=a;
  seq=0;held=false;lastSend=0;lastPulse=0;$('#netStart').disabled=true;show('#onlineModal');status('接続中…','Connecting…');
  client.subscribe(topic,{onStatus:x=>{if(s!==a)return;if(x==='joined'){client.track(topic,{kind:mode,id,role});if(role==='guest')send('hello');else status('相手を待っています…','Waiting for players…');}else if(['error','closed','reconnecting'].includes(x))status('通信を確認中…','Checking connection…');},
  onBroadcast:(event,m)=>{if(s===a)receive(event,m)},
  onPresence:({members})=>{
    if(s!==a||role!=='quick'||!access.canMode('quick',st,2))return;
    const pair=pairFor(members.filter(m=>m.kind==='quick').map(m=>m.id),id);if(pair){const code=pair.join('-');open(id===pair[0]?'host':'guest','quick',id,code,st,2,'nin2-match:'+code);}
  }});
  interval=setInterval(tick,100);
}
function create(mode){const n=mode==='qr'?2:Math.max(2,Math.min(4,game().UI.players));if(!access.canMode(mode,stage(),n)){show('#proModal');return}const code=newId();open('host',mode,newId(),code,stage(),n,'nin2-'+mode+':'+code);
  const u=new URL(CONFIG.base);u.searchParams.set(mode==='qr'?'nin2qr':'nin2room',code);$('#netInvite').value=u.href;
  if(mode==='qr')$('#netQr').innerHTML=renderQrSvg(u.href,{sizePx:196});
}
function join(mode,code){if(!idOK(code)){status('招待コードが無効です。','Invalid invitation.');return;}if(!access.canMode(mode,stage(),2)){show('#proModal');return;}open('guest',mode,newId(),code,stage(),2,'nin2-'+mode+':'+code);}
function quick(){if(!access.canMode('quick',stage(),2)){show('#proModal');return;}open('quick','quick',newId(),'quick',stage(),2,'nin2-quick:'+stage());}
function receive(event,m){
  if(!s||!m||!idOK(m.from)||m.from===s.id||m.session!==s.session)return;
  const t=Date.now();
  if(s.role==='host'){
    if(event==='hello'&&!s.playing){
      if(!s.roster.includes(m.from)&&s.roster.length<s.count)s.roster.push(m.from);
      if(s.roster.includes(m.from))send('accept',{to:m.from,roster:s.roster,stage:s.stage,count:s.count});return;
    }
    if(!s.roster.includes(m.from))return;s.last[m.from]=t;
    if(event==='ready'&&!s.playing){s.readyIds[m.from]=true;s.ready=s.roster.length===s.count&&s.roster.slice(1).every(x=>s.readyIds[x]);$('#netStart').disabled=!s.ready;status(s.ready?'全員そろいました！':'相手を待っています…',s.ready?'All ready!':'Waiting for players…');}
    if(event==='input'&&s.playing&&!s.finishing&&inputOK(m,game().G.aims.length)&&m.seq>(s.inputSeq[m.from]??-1)){
      s.inputSeq[m.from]=m.seq;const idx=s.roster.indexOf(m.from);
      if(m.action==='hold')game().netHold(idx,m.value);else game().netTap(idx,m.value);publish();
    }
    if(event==='bye'){if(s.playing&&!s.finishing)fail('相手が退出しました。','Opponent left.');else if(!s.playing){s.roster=s.roster.filter(x=>x!==m.from);delete s.readyIds[m.from];s.ready=false;$('#netStart').disabled=true;}}
  }else if(s.role==='guest'){
    if(event==='accept'&&!s.playing&&m.to===s.id&&rosterOK(m.roster,s.mode==='room'?4:2)&&m.roster.includes(s.id)&&m.roster[0]===m.from&&access.canMode(s.mode,m.stage,m.count)){
      if(s.host&&s.host!==m.from)return;s.host=m.from;s.roster=m.roster;s.stage=m.stage;s.count=m.count;s.ready=true;s.lastSeen=t;send('ready');status('ホストの開始を待っています…','Waiting for host…');
    }
    if(m.from!==s.host)return;s.lastSeen=t;
    if(event==='snapshot'&&s.ready&&Number.isSafeInteger(m.n)&&m.n>s.received&&rosterOK(m.roster,s.mode==='room'?4:2)&&m.roster[0]===s.host&&m.roster.includes(s.id)&&m.roster.length===s.count&&m.stage===s.stage&&access.canMode(s.mode,m.stage,m.roster.length)){
      if(!s.playing){if(!game().startRemote(m.stage,m.roster.length,m.seconds,{mode:s.mode,guest:true,idx:m.roster.indexOf(s.id)})){fail('対戦設定が無効です。','Invalid match.');return;}s.playing=true;hide('#onlineModal');}
      if(!game().applyRemote(m.state))return;s.received=m.n;
      if(m.state.phase==='over')reset(false);
    }
    if(event==='bye')fail('ホストが退出しました。','Host left.');
  }
}
function start(){if(!s||s.role!=='host'||!s.ready||s.roster.length!==s.count||!access.canMode(s.mode,s.stage,s.count))return;s.playing=true;s.roster.slice(1).forEach(id=>s.last[id]=Date.now());hide('#onlineModal');if(!game().startMatch(s.stage,s.count,seconds(s.stage),{mode:s.mode,guest:false,idx:0})){fail('開始できません。','Cannot start.');return;}publish(true);}
function publish(force=false){if(!s||!s.playing||s.role!=='host')return;const t=Date.now();if(!force&&t-lastSend<160)return;lastSend=t;send('snapshot',{n:++s.stateSeq,roster:s.roster,stage:s.stage,seconds:game().G.seconds,state:game().netSnapshot()});}
function tick(){if(!s)return;const t=Date.now();s.client.checkAlive(t);if(!s.playing){if(t-s.started>120000){fail('待機時間終了。','Lobby timed out.');return;}if(s.role==='guest'&&t-lastPulse>=1500){lastPulse=t;send(s.ready?'ready':'hello');}return;}
  if(s.finishing){if(t>=s.finishing){reset(false);return;}publish();return;}
  if(s.role==='host'){for(const id of s.roster.slice(1)){const delta=t-(s.last[id]||s.started);if(delta>1200)game().netHold(s.roster.indexOf(id),false);if(delta>12000){fail('通信が切れました。','Connection lost.');return;}}publish();}
  else {if(t-s.lastSeen>12000){fail('通信が切れました。','Connection lost.');return;}if(t-lastPulse>=500){lastPulse=t;send('input',{seq:++seq,action:'hold',value:held});}}
}
function input(idx,action,value){if(!s?.playing||s.finishing||idx!==game().G.network?.idx)return;if(action==='hold')held=value;if(s.role==='host'){if(action==='hold')game().netHold(idx,value);else game().netTap(idx,value);publish();}else send('input',{seq:++seq,action,value});}
window.NIN2Net=Object.freeze({input,publish,end:()=>{if(s?.role==='host'){publish(true);s.finishing=Date.now()+1800}},leave:()=>reset()});
document.addEventListener('DOMContentLoaded',()=>{
  $('#btnOnline').onclick=()=>{show('#onlineModal');status('対戦方法を選択。','Choose a match mode.');};
  $('#netQrCreate').onclick=()=>create('qr');$('#netRoomCreate').onclick=()=>create('room');$('#netQuick').onclick=quick;
  $('#netRoomJoin').onclick=()=>join('room',$('#netCode').value.trim().toLowerCase());
  $('#netStart').onclick=start;$('#netCancel').onclick=()=>{reset();hide('#onlineModal');};
  $('#netCopy').onclick=async()=>{try{await navigator.clipboard.writeText($('#netInvite').value);status('リンクをコピーしました。','Link copied.');}catch{$('#netInvite').select();}};
  window.addEventListener('pagehide',()=>reset());
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&s?.playing){input(game().G.network.idx,'hold',false);}});
  const u=new URL(location.href),code=u.searchParams.get('nin2qr');if(idOK(code)){
    $('#netJoinInvite').hidden=false;show('#onlineModal');status('QR招待を受け取りました。参加を押してください。','QR invitation received. Tap Join.');
    $('#netJoinInvite').onclick=()=>{game().selectStage('morning-dojo');join('qr',code);$('#netJoinInvite').hidden=true;};
  }
});
