'use strict';
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const app = express();
app.disable('x-powered-by');
app.use(express.json({limit:'10kb'}));
app.use(express.static(path.join(__dirname,'public'),{extensions:['html']}));
const port=Number(process.env.PORT||8765);
const secret=process.env.ADMIN_TOKEN||'';
const localOnly=process.env.NODE_ENV!=='production' && !process.env.RENDER;
if(!secret && !localOnly){console.error('Set ADMIN_TOKEN environment variable before deployment.');process.exit(1)}
const devSecret=secret||'local-test-only';
const random=(a,b)=>a+Math.random()*(b-a);
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const cleanName=s=>String(s||'').replace(/[<>\u0000-\u001f]/g,'').trim().slice(0,22)||'익명 오리';
const MAX=80;
let s={phase:'waiting',round:1,players:[],events:[],winner:null,remaining:0,started:0,closing:0,chat:{connected:false,status:'미연결',videoId:''},seq:0};
let live=null; let seen=new Set(); let lastTick=Date.now();
function emit(msg){s.events.unshift({id:++s.seq,text:msg,time:Date.now()});s.events=s.events.slice(0,12)}
function publicState(){return {phase:s.phase,round:s.round,players:s.players.map(({id,name,hp,shield,x,y,kills,alive,color,lastAction})=>({id,name,hp,shield,x,y,kills,alive,color,lastAction})),events:s.events,winner:s.winner,remaining:s.remaining,started:s.started,closing:s.closing,chat:s.chat,max:MAX}}
function send(res,obj){res.set('Cache-Control','no-store');res.json(obj)}
function authorization(req,res,next){const token=String(req.header('x-admin-token')||'');const a=Buffer.from(token),b=Buffer.from(devSecret);if(a.length===b.length&&crypto.timingSafeEqual(a,b))return next();return res.status(401).json({error:'관리자 암호가 올바르지 않습니다.'})}
function addPlayer(id,name){if(s.phase!=='waiting')return false;if(s.players.some(p=>p.id===id)||s.players.length>=MAX)return false;const k=s.players.length; s.players.push({id,name:cleanName(name),hp:100,shield:0,x:random(10,90),y:random(12,88),kills:0,alive:true,color:k%6,lastAction:'',lastCommand:0,heals:0});emit(`${cleanName(name)} 입장! (${s.players.length}/${MAX})`);return true}
function nearest(p){return s.players.filter(q=>q.alive&&q!==p).sort((a,b)=>(a.x-p.x)**2+(a.y-p.y)**2-( (b.x-p.x)**2+(b.y-p.y)**2))[0]}
function hit(p,q,d){if(!p||!q||!p.alive||!q.alive)return;const blocked=Math.min(q.shield,d);q.shield-=blocked;q.hp=Math.max(0,q.hp-(d-blocked));p.lastAction='⚔️';q.lastAction='💥';if(q.hp===0){q.alive=false;p.kills++;emit(`💥 ${p.name} → ${q.name} 탈락`)} }
function useCommand(id,cmd){let p=s.players.find(p=>p.id===id);if(!p||!p.alive||s.phase!=='fighting')return false;let now=Date.now();if(now-p.lastCommand<1900)return false;p.lastCommand=now;
 if(cmd==='!공격'){let q=nearest(p);if(q){p.x=clamp(p.x+(q.x-p.x)*.17,6,94);p.y=clamp(p.y+(q.y-p.y)*.17,7,93);hit(p,q,random(9,18)|0)}}
 else if(cmd==='!방어'){p.shield=clamp(p.shield+22,0,45);p.lastAction='🛡️'}
 else if(cmd==='!회복'){if(p.heals>=1)return false;p.heals++;p.hp=clamp(p.hp+30,0,100);p.lastAction='💚'}
 else return false;
 return true}
function handleChat(id,name,msg){const m=String(msg||'').trim().split(/\s+/)[0];if(m==='!참가')return addPlayer(id,name);if(['!공격','!방어','!회복'].includes(m))return useCommand(id,m);return false}
function roundEnd(){if(s.phase!=='fighting')return;const alive=s.players.filter(p=>p.alive).sort((a,b)=>b.hp-a.hp||b.kills-a.kills);const p=alive[0]||s.players.sort((a,b)=>b.kills-a.kills)[0];s.winner=p?{name:p.name,kills:p.kills,hp:p.hp}:null;s.phase='finished';emit(p?`🏆 ${p.name} 우승!`:'게임 종료')}
setInterval(()=>{let now=Date.now(),dt=Math.min(0.5,(now-lastTick)/1000);lastTick=now;if(s.phase!=='fighting')return;s.remaining=Math.max(0,Math.ceil((s.closing-now)/1000));const living=s.players.filter(p=>p.alive);if(living.length<=1||now>=s.closing){roundEnd();return}for(const p of living){p.x=clamp(p.x+random(-7,7)*dt,5,95);p.y=clamp(p.y+random(-7,7)*dt,8,92);if(Math.random()<dt*.32){let q=nearest(p);if(q)hit(p,q,random(4,10)|0)}}},200);
function parseVideoId(raw){let t=String(raw||'').trim();if(/^[\w-]{11}$/.test(t))return t;try{let u=new URL(t);if(!['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(u.hostname))return null;let id=u.hostname==='youtu.be'?u.pathname.split('/')[1]:u.searchParams.get('v')||u.pathname.match(/\/(live|shorts)\/([\w-]{11})/)?.[2];return /^[\w-]{11}$/.test(id||'')?id:null}catch{return null}}
async function stopChat(){if(live){try{live.stop()}catch{}live=null}s.chat={connected:false,status:'미연결',videoId:''};seen.clear()}
async function connectChat(videoId){await stopChat();const {LiveChat}=require('youtube-chat');let inst=new LiveChat({liveId:videoId});live=inst;s.chat={connected:false,status:'연결 중',videoId};inst.on('start',()=>{if(live!==inst)return;s.chat.connected=true;s.chat.status='실시간 채팅 연결됨'});inst.on('end',(reason)=>{if(live!==inst)return;s.chat.connected=false;s.chat.status='종료됨: '+String(reason||'')});inst.on('error',(err)=>{if(live!==inst)return;s.chat.connected=false;s.chat.status='오류: '+String(err?.message||err).slice(0,90)});inst.on('chat',(item)=>{if(live!==inst)return;const msgid=String(item.id||item.chatId||`${item.author?.channelId}:${item.timestamp}:${JSON.stringify(item.message)}`);if(seen.has(msgid))return;seen.add(msgid);if(seen.size>3000)seen.clear();const msg=(item.message||[]).map(a=>a.text||a.emojiText||'').join('');handleChat('yt:'+item.author?.channelId,item.author?.name,msg)});let ok=await inst.start();if(!ok){s.chat.connected=false;s.chat.status='연결 실패 — 라이브 방송/채팅 공개 여부 확인'}return ok}
app.get('/',(_,res)=>res.redirect('/overlay'));
app.get('/overlay',(_,res)=>res.sendFile(path.join(__dirname,'public','overlay.html')));
app.get('/admin',(_,res)=>res.sendFile(path.join(__dirname,'public','admin.html')));
app.get('/api/state',(_,res)=>send(res,publicState()));
app.get('/health',(_,res)=>send(res,{ok:true}));
app.post('/api/admin/:action',authorization,async(req,res)=>{try{const a=req.params.action;
if(a==='verify')return send(res,{ok:true});
if(a==='test'){for(let j=0;j<12;j++)addPlayer('test:'+j,['덕질단_공방','덕질단_제인','덕질단_아랑','덕질단_새벽','덕질단_솜이','덕질단_뀨뀨','오리전사','순무싫어','당근싫어','야채시러','고기조아','덕질단_콩이'][j]);}
else if(a==='start'){if(s.phase!=='waiting')throw Error('참가 대기 중에만 시작할 수 있습니다.');if(s.players.length<2)throw Error('최소 두 명이 참가해야 합니다.');s.phase='fighting';s.started=Date.now();s.closing=s.started+90000;s.remaining=90;emit('⚔️ 배틀 시작! !공격 !방어 !회복')}
else if(a==='pause'){if(s.phase!=='fighting')throw Error('진행 중인 게임이 없습니다.');s.remaining=Math.max(0,Math.ceil((s.closing-Date.now())/1000));s.phase='paused';emit('⏸️ 일시정지')}
else if(a==='resume'){if(s.phase!=='paused')throw Error('일시정지 상태가 아닙니다.');s.closing=Date.now()+s.remaining*1000;s.phase='fighting';emit('▶️ 게임 재개')}
else if(a==='finish'){if(s.phase==='paused')s.phase='fighting';roundEnd()}
else if(a==='reset'){const round=s.round+1; s={...s,phase:'waiting',round,players:[],events:[],winner:null,remaining:0,started:0,closing:0};emit('🦆 다음 판 참가 접수! !참가')}
else if(a==='chat'){let id=parseVideoId(req.body?.url);if(!id)throw Error('올바른 유튜브 라이브 주소 또는 영상 ID를 입력해 주세요.');await connectChat(id)}
else if(a==='disconnect'){await stopChat()}
else if(a==='simulate'){let name=cleanName(req.body?.name||'테스트');let id='sim:'+name;handleChat(id,name,String(req.body?.message||'!참가'))}
else throw Error('알 수 없는 명령');return send(res,{ok:true,state:publicState()})}catch(e){return res.status(400).json({error:String(e.message||e)})}});
app.listen(port,'0.0.0.0',()=>console.log(`Duck Battle Royale on port ${port} (admin token ${secret?'configured':'local test only'})`));
