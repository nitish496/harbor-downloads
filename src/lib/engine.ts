import { findTorrentTask, missingTorrentTask } from './torrent-recovery';
import { torrentMetrics } from './transfer-display';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, stat, statfs, readdir, unlink, writeFile, rename, rm, open } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Agent, request } from 'undici';
import { dataDir, downloadsDir, db, rows, transfer, update, ownerId, type Transfer } from './store';
import { AppError, safeURL, filename, safeFile, pinnedLookup } from './security';
const secret=randomBytes(24).toString('hex');
const rpcPort=Number(process.env.HARBOR_RPC_PORT||4311);
let child:ChildProcess|undefined;let engineReady=false;let engineIssue='Starting download engine…';let timer:NodeJS.Timeout;let busy=false;let stopping=false;let recoveryDone=false;
const workers=new Map<string,{abort:AbortController;done:Promise<void>}>();
const queues=new Map<string,Promise<unknown>>();
export async function serial<T>(id:string,fn:()=>Promise<T>):Promise<T> {const previous=queues.get(id)||Promise.resolve();const p=previous.catch(()=>{}).then(fn);queues.set(id,p);try{return await p;}finally{if(queues.get(id)===p)queues.delete(id);}}
export const jobDir=(id:string)=>path.join(downloadsDir,id);
export async function disk() {const s=await statfs(downloadsDir);return {free:Number(s.bavail)*Number(s.bsize),total:Number(s.blocks)*Number(s.bsize)};}
async function space() {if((await disk()).free<128*1024*1024)throw new AppError('Your disk is nearly full. Free space before continuing.',409);}
export async function rpc(method:string,params:unknown[]=[]) {const r=await fetch(`http://127.0.0.1:${rpcPort}/jsonrpc`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:randomUUID(),method,params:['token:'+secret,...params]}),signal:AbortSignal.timeout(4000)});const b=await r.json() as any;if(b.error)throw new AppError(b.error.message,409);return b.result;}
export async function startEngine() {
 await mkdir(downloadsDir,{recursive:true});const session=path.join(dataDir,'aria2.session');if(!existsSync(session))await writeFile(session,'',{mode:0o600});
 const bin=process.env.ARIA2_BIN|| (existsSync('/opt/homebrew/bin/aria2c')?'/opt/homebrew/bin/aria2c':'aria2c');
 child=spawn(bin,['--enable-rpc=true','--rpc-listen-all=false',`--rpc-listen-port=${rpcPort}`,`--rpc-secret=${secret}`,`--dir=${downloadsDir}`,`--input-file=${session}`,`--save-session=${session}`,'--save-session-interval=5','--force-save=true','--continue=true','--max-overall-download-limit=0','--max-download-limit=0','--max-overall-upload-limit=0','--max-upload-limit=0','--seed-time=0','--bt-save-metadata=true','--bt-load-saved-metadata=true','--auto-file-renaming=false','--allow-overwrite=false','--file-allocation=none','--enable-color=false','--console-log-level=warn','--no-netrc=true','--enable-dht=true','--enable-dht6=false',`--dht-file-path=${path.join(dataDir,'dht.dat')}`],{stdio:['ignore','pipe','pipe']});
 child.on('error',()=>{engineIssue='aria2 is unavailable. Install it with brew install aria2, then restart Harbor.';engineReady=false;});
 child.on('exit',()=>{engineReady=false;if(!stopping)engineIssue='The torrent engine stopped. Restart Harbor to reconnect.';});
 // Never emit engine output: it may contain private source links.
 child.stdout?.resume();child.stderr?.resume();
 db.prepare("UPDATE transfers SET status='queued',speed=0 WHERE kind='http' AND status IN ('active','queued')").run();
 timer=setInterval(()=>void tick(),1000);await tick();
}
export function engineHealth() {return {ready:engineReady,message:engineReady?'Torrent engine connected':engineIssue};}
function startHTTP(t:Transfer) {if(workers.has(t.id))return;const abort=new AbortController();const done=runHTTP(t,abort.signal).catch(e=>{if(!abort.signal.aborted)update(t.id,{status:'error',speed:0,error:e instanceof AppError?e.message:'The source disconnected or could not be reached. Retry to resume.'});}).finally(()=>workers.delete(t.id));workers.set(t.id,{abort,done});}
async function runHTTP(t:Transfer,signal:AbortSignal) {
 await space();await mkdir(jobDir(t.id),{recursive:true});const target=path.join(jobDir(t.id),filename(t.name));let offset=await stat(target).then(s=>s.size).catch(()=>0);
 // Resume only with a validator, otherwise overwrite to avoid joining different versions.
 if(!t.validator)offset=0;
 update(t.id,{status:'active',error:null,speed:0});let current=t.source;let body:any;let client:Agent|undefined;
 try {
 for(let redirects=0;redirects<=5;redirects++) {
  const {url,addresses}=await safeURL(current);const a=addresses.find(a=>a.family===4)||addresses[0];
  client=new Agent({connect:{lookup:pinnedLookup(a) as any}});
  const headers:Record<string,string>={'user-agent':'Harbor/0.1'};if(offset){headers.range=`bytes=${offset}-`;headers['if-range']=t.validator!;}
  const r=await request(url,{dispatcher:client,signal,headers,headersTimeout:30000,bodyTimeout:30000});body=r.body;
  if([301,302,303,307,308].includes(r.statusCode)) {if(!r.headers.location)throw new AppError('The source returned an invalid redirect.');current=new URL(String(r.headers.location),url).href;body.destroy();await client.close();client=undefined;continue;}
  if(r.statusCode===416 && offset && t.total===offset) {body.destroy();update(t.id,{status:'complete',completed:offset,speed:0});return;}
  if(r.statusCode!==200&&r.statusCode!==206)throw new AppError(`The source returned HTTP ${r.statusCode}. Check the link or retry.`,409);
  if(r.statusCode===206) {const range=String(r.headers['content-range']||'').match(/^bytes (\d+)-(\d+)\/(\d+)$/);if(!range||Number(range[1])!==offset)throw new AppError('The source returned an invalid resume range.');}
  else offset=0;
  const range=String(r.headers['content-range']||'').match(/\/(\d+)$/);const total=range?Number(range[1]):Number(r.headers['content-length']||0)+offset;
  const validator=String(r.headers.etag||r.headers['last-modified']||'')||null;
  update(t.id,{validator,total,completed:offset});if(total-offset>(await disk()).free-128*1024*1024)throw new AppError('This file will not fit in the available disk space.',409);
  const f=await open(target,offset?'a':'w');let count=offset;let lastCount=count;let last=Date.now();
  try {for await(const chunk of body){if(signal.aborted)throw new Error('aborted');let written=0;while(written<chunk.length){const result=await f.write(chunk,written,chunk.length-written);written+=result.bytesWritten;}count+=chunk.length;if(Date.now()-last>=500){await space();update(t.id,{completed:count,speed:Math.round((count-lastCount)*1000/(Date.now()-last))});last=Date.now();lastCount=count;}}
  } finally {await f.close();}
  if(total&&count!==total)throw new AppError('The source ended before the file was complete. Retry to resume.',409);
  update(t.id,{status:'complete',total:count,completed:count,speed:0,error:null});return;
 }
 throw new AppError('The link redirected too many times.');
 } finally {body?.destroy();await client?.close().catch(()=>{});}
}
async function tick() {if(busy||stopping)return;busy=true;try {
 try{await rpc('aria2.getVersion');engineReady=true;engineIssue='';}catch{engineReady=false;}
 if(engineReady&&!recoveryDone){
 recoveryDone=true;
 for(const t of rows().filter(t=>t.kind!=='http'&&t.status==='error'&&t.error?.includes('not restored by the engine'))){
  try{const task=await findTorrentTask(jobDir(t.id),rpc);if(task)update(t.id,{gid:task.gid,status:task.status==='paused'?'paused':'queued',error:null});}catch{recoveryDone=false;}
 }
 }
 const all=rows();for(const t of all) {
 if(t.kind==='http'){if(t.status==='queued'&&workers.size<4)startHTTP(t);continue;}
 if(!engineReady||!t.gid||['complete','cancelled','error'].includes(t.status))continue;
 await serial(t.id,async()=>{const fresh=transfer(t.id);if(!fresh||!fresh.gid||['complete','cancelled','error'].includes(fresh.status))return;try {const s=await rpc('aria2.tellStatus',[fresh.gid]);if(s.followedBy?.length){update(t.id,{gid:s.followedBy[0],metadata_pending:0,completed:0,total:0,speed:0,connections:null,seeders:null});return;}
 const peerList=await rpc('aria2.getPeers',[fresh.gid]).catch(()=>null);
 const status=({waiting:'queued',active:'active',paused:'paused',complete:'complete',error:'error',removed:'cancelled'} as any)[s.status]||'queued';
 update(t.id,{status,...torrentMetrics(fresh.kind,s),peers:peerList?.length??null,error:status==='error'?`Torrent engine error ${s.errorCode}: ${s.errorMessage||'Retry or check source availability.'}`:null,name:s.bittorrent?.info?.name||t.name});
 if(status==='active'&&(await disk()).free<128*1024*1024){await rpc('aria2.forcePause',[t.gid]);update(t.id,{status:'paused',speed:0,error:'Paused because your disk is nearly full.'});}
 }catch(e) {
 if(!missingTorrentTask(e)){update(t.id,{speed:0,error:'Engine status temporarily unavailable. Retrying…'});return;}
 try {const restored=await findTorrentTask(jobDir(t.id),rpc);if(restored){update(t.id,{gid:restored.gid,status:restored.status==='paused'?'paused':'queued',error:null,speed:0});return;}}
 catch {update(t.id,{speed:0,error:'Reconnecting to the torrent engine…'});return;}
 update(t.id,{status:'error',speed:0,error:'Torrent was not restored by the engine. Retry to add it again.'});}});
 }
 }finally{busy=false;}}
export async function add(source:string,kind:Transfer['kind'],name?:string) {
 await space();if(kind==='http')await safeURL(source);if(kind==='magnet'){let valid=false;try{valid=new URL(source).searchParams.getAll('xt').some(xt=>/^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i.test(xt));}catch{}if(!valid)throw new AppError('Enter a valid BitTorrent v1 magnet link.');}
 if(kind!=='http'&&!engineReady)throw new AppError(engineIssue,503);
 const id=randomUUID();const label=name|| (kind==='http'?filename(decodeURIComponent(new URL(source).pathname.split('/').pop()||'download.bin')):'Finding torrent metadata…');
 await mkdir(jobDir(id),{recursive:true});let gid:null|string=null;
 const options={dir:jobDir(id),'max-download-limit':'0','max-upload-limit':'0','seed-time':'0'};
 if(kind==='torrent')gid=await rpc('aria2.addTorrent',[source,[],options]);if(kind==='magnet')gid=await rpc('aria2.addUri',[[source],options]);
 const now=new Date().toISOString();db.prepare('INSERT INTO transfers(id,owner_id,name,source,kind,status,gid,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id,ownerId,label,source,kind,'queued',gid,now,now);if(kind==='magnet')update(id,{metadata_pending:1});await tick();return id;
}
export async function action(id:string,action:string,payload:any={}) {return serial(id,async()=>{
 const t=transfer(id);if(!t)throw new AppError('Transfer not found.',404);
 if(['pause','cancel','delete'].includes(action)) {const worker=workers.get(id);worker?.abort.abort();await worker?.done;}
 if(action==='pause') {if(!['active','queued'].includes(t.status))throw new AppError('This transfer cannot be paused.');if(t.kind!=='http'&&t.gid)await rpc('aria2.forcePause',[t.gid]);update(id,{status:'paused',speed:0});}
 else if(action==='resume'||action==='retry') {if(!['paused','error','cancelled'].includes(t.status))throw new AppError('This transfer cannot be resumed.');await space();if(t.kind!=='http') {if(!engineReady)throw new AppError(engineIssue,503);if(t.status==='paused'&&t.gid)await rpc('aria2.unpause',[t.gid]);else {const existing=await findTorrentTask(jobDir(id),rpc);if(existing&&['active','waiting','paused'].includes(existing.status)){update(id,{gid:existing.gid});if(existing.status==='paused')await rpc('aria2.unpause',[existing.gid]);}else{const options={dir:jobDir(id),'seed-time':'0','max-download-limit':'0'};const gid=t.kind==='torrent'?await rpc('aria2.addTorrent',[t.source,[],options]):await rpc('aria2.addUri',[[t.source],options]);update(id,{gid});}}}update(id,{status:'queued',error:null});}
 else if(action==='cancel'||action==='delete'){if(t.kind!=='http'&&t.gid&&!['complete','cancelled','error'].includes(t.status))await rpc('aria2.forceRemove',[t.gid]);update(id,{status:'cancelled',speed:0});if(action==='delete'){await rm(jobDir(id),{recursive:true,force:true});db.prepare('DELETE FROM transfers WHERE id=? AND owner_id=?').run(id,ownerId);}}
 else if(action==='move'){if(payload.folderId&&!db.prepare('SELECT id FROM folders WHERE id=? AND owner_id=?').get(payload.folderId,ownerId))throw new AppError('Folder not found.');update(id,{folder_id:payload.folderId||null});}
 else if(action==='rename'){if(t.status!=='complete')throw new AppError('Rename downloads after they finish.');update(id,{name:filename(payload.name)});}
 else if(action==='select'){if(t.kind==='http'||!t.gid||!Array.isArray(payload.indices)||!payload.indices.length||payload.indices.some((i:any)=>!Number.isInteger(i)||i<1))throw new AppError('Select at least one torrent file.');const files=await rpc('aria2.getFiles',[t.gid]);if(payload.indices.some((i:number)=>!files.some((f:any)=>Number(f.index)===i)))throw new AppError('Unknown torrent file.');await rpc('aria2.changeOption',[t.gid,{'select-file':payload.indices.join(',')}]);}
 else throw new AppError('Unknown transfer action.');
 return {ok:true};
 });}
export async function files(id:string) {const t=transfer(id);if(!t)throw new AppError('Transfer not found.',404);if(t.status!=='complete')return [];const list:any[]=[];async function walk(dir:string){for(const f of await readdir(dir,{withFileTypes:true})){if(f.isSymbolicLink()||f.name.endsWith('.aria2')||f.name.endsWith('.torrent'))continue;const p=path.join(dir,f.name);if(f.isDirectory())await walk(p);else if(f.isFile()){const s=await stat(p);list.push({path:path.relative(jobDir(id),p),name:f.name,size:s.size,modified:s.mtime.toISOString()});}}}await walk(jobDir(id));return list;}
export async function torrentFiles(id:string) {const t=transfer(id);if(!t)throw new AppError('Transfer not found.',404);if(t.kind==='http'||t.status==='complete'||!t.gid||!engineReady)return [];return (await rpc('aria2.getFiles',[t.gid])).map((f:any)=>({index:Number(f.index),name:path.relative(jobDir(id),f.path),size:Number(f.length),selected:f.selected==='true'}));}
export async function fileAction(id:string,payload:any) {return serial(id,async()=>{const t=transfer(id);if(!t||t.status!=='complete')throw new AppError('Only completed files can be changed.');const p=await safeFile(jobDir(id),payload.path);if(!(await stat(p)).isFile())throw new AppError('Choose a file.');if(payload.action==='delete')await unlink(p);else if(payload.action==='rename'){const dest=path.join(path.dirname(p),filename(payload.name));if(await stat(dest).then(()=>true).catch(()=>false))throw new AppError('A file with that name already exists.',409);await rename(p,dest);}else throw new AppError('Unknown file action.');return {ok:true};});}
export async function stopEngine() {stopping=true;clearInterval(timer);for(const w of workers.values())w.abort.abort();await Promise.all([...workers.values()].map(w=>w.done));if(engineReady){await rpc('aria2.saveSession').catch(()=>{});await rpc('aria2.shutdown').catch(()=>{});}child?.kill('SIGTERM');}

export async function diagnostics() {
 const global=await rpc('aria2.getGlobalOption');
 const live=[...await rpc('aria2.tellActive'),...await rpc('aria2.tellWaiting',[0,1000]),...await rpc('aria2.tellStopped',[0,1000])];
 const tasks=[];
 for(const t of rows().filter(t=>t.kind!=='http')){
  const task=await findTorrentTask(jobDir(t.id),rpc);
  if(!task){tasks.push({id:t.id,found:false});continue;}
  const options=await rpc('aria2.getOption',[task.gid]);
  let peerError:string|null=null;const peers=await rpc('aria2.getPeers',[task.gid]).catch((e)=>{peerError=e.message;return null;});
  tasks.push({id:t.id,found:true,status:task.status,...torrentMetrics(t.kind,task),peerCount:peers?.length??null,seedingPeers:peers?.filter((p:any)=>p.seeder==='true').length??null,fastestPeerSpeed:peers?Math.max(0,...peers.map((p:any)=>Number(p.downloadSpeed||0))):null,chokingPeers:peers?.filter((p:any)=>p.peerChoking==='true').length??null,peerError,bittorrentMode:task.bittorrent?.mode??null,downloadLimit:options['max-download-limit'],errorCode:task.errorCode||null});
 }
 return {globalDownloadLimit:global['max-overall-download-limit'],globalUploadLimit:global['max-overall-upload-limit'],liveTaskCount:live.length,tasks};
}
