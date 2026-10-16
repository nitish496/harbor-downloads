import next from 'next';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { createReadStream } from 'node:fs';
import { stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import parseTorrent from 'parse-torrent';
import { db, ownerId, rows, transfer, verifyKey, authenticated, login, logout, accessKeyPath, dataDir } from '../src/lib/store';
import { startEngine, stopEngine, add, action, files, torrentFiles, fileAction, jobDir, disk, engineHealth, diagnostics } from '../src/lib/engine';
import { AppError, safeFile, filename } from '../src/lib/security';
const port=Number(process.env.HARBOR_PORT||4310);const dev=process.argv.includes('--dev');
const app=next({dev,hostname:'0.0.0.0',port});await app.prepare();const handle=app.getRequestHandler();
function ips() {return Object.values(networkInterfaces()).flat().filter(i=>i?.family==='IPv4'&&!i.internal).map(i=>i!.address);}
function json(res:ServerResponse,status:number,value:unknown) {res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));}
async function body(req:IncomingMessage) {let size=0;const parts:Buffer[]=[];for await (const part of req){size+=part.length;if(size>6*1024*1024)throw new AppError('Torrent metadata is too large (maximum 4 MB). Downloaded files have no size cap.',413);parts.push(part);}try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new AppError('Invalid request.');}}
const attempts=new Map<string,{count:number;since:number}>();
async function serveFile(req:IncomingMessage,res:ServerResponse,id:string,url:URL) {
 const t=transfer(id);if(!t||t.status!=='complete')throw new AppError('This file is not ready yet.',404);
 const full=await safeFile(jobDir(id),url.searchParams.get('path')||'');const s=await stat(full);if(!s.isFile())throw new AppError('Choose a file.');
 const ext=path.extname(full).toLowerCase();const types:Record<string,string>={'.mp4':'video/mp4','.webm':'video/webm','.m4v':'video/mp4','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.flac':'audio/flac','.txt':'text/plain','.pdf':'application/pdf','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.gif':'image/gif','.webp':'image/webp'};
 const inline=url.searchParams.get('inline')==='1'&&!!types[ext];const headers:Record<string,string|number>={'Content-Type':inline?types[ext]:'application/octet-stream','Content-Disposition':`${inline?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(full))}`,'X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes','Cache-Control':'private, no-store','Content-Security-Policy':"sandbox; default-src 'none'; style-src 'unsafe-inline'",'Cross-Origin-Resource-Policy':'same-origin'};
 let start=0,end=s.size-1,status=200;
 if(req.headers.range){const m=req.headers.range.match(/^bytes=(\d*)-(\d*)$/);if(!m||(!m[1]&&!m[2])){res.writeHead(416,{'Content-Range':`bytes */${s.size}`});res.end();return;}
 if(!m[1])start=Math.max(0,s.size-Number(m[2]));else start=Number(m[1]);if(m[1]&&m[2])end=Math.min(Number(m[2]),end);
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=s.size){res.writeHead(416,{'Content-Range':`bytes */${s.size}`});res.end();return;}status=206;headers['Content-Range']=`bytes ${start}-${end}/${s.size}`;}
 headers['Content-Length']=s.size?end-start+1:0;res.writeHead(status,headers);if(req.method==='HEAD'||!s.size){res.end();return;}
 const stream=createReadStream(full,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
}
const server=createServer(async(req,res)=>{
 const host=req.headers.host||'';const allowed=['localhost','127.0.0.1',...ips()].map(h=>`${h}:${port}`);if(!allowed.includes(host)){json(res,403,{error:'Unrecognized host. Use the address shown in Harbor settings.'});return;}
 const url=new URL(req.url||'/',`http://${host}`);
 // This public route serves only the personally built APK; no key or user files.
 if(url.pathname==='/android/Harbor.apk' && ['GET','HEAD'].includes(req.method||'')) {
  const apk=path.resolve('android/dist/Harbor.apk');
  try {const info=await stat(apk);res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive','Content-Disposition':'attachment; filename="Harbor.apk"','Content-Length':info.size,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});if(req.method==='HEAD')res.end();else {const stream=createReadStream(apk);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);}}catch{json(res,404,{error:'Android package has not been built yet.'});}return;
 }
 if(!url.pathname.startsWith('/api/')){await handle(req,res);return;}
 try{
 if(!['GET','HEAD'].includes(req.method||'GET')&&req.headers.origin!==`http://${host}`)throw new AppError('Request origin did not match this app.',403);
 if(url.pathname==='/api/login'&&req.method==='POST'){
 const ip=req.socket.remoteAddress||'unknown';let a=attempts.get(ip);if(!a||Date.now()-a.since>15*60000){a={count:0,since:Date.now()};attempts.set(ip,a);}if(a.count>=10)throw new AppError('Too many login attempts. Try again in 15 minutes.',429);a.count++;
 const b=await body(req);if(!verifyKey(b.key))throw new AppError('The access key did not match. Check the key on your Mac.',401);attempts.delete(ip);const token=login();res.setHeader('Set-Cookie',`harbor_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800`);json(res,200,{ok:true});return;
 }
 if(!authenticated(req.headers.cookie))throw new AppError('Sign in to access your downloads.',401);
 if(url.pathname==='/api/logout'&&req.method==='POST'){logout(req.headers.cookie);res.setHeader('Set-Cookie','harbor_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');json(res,200,{ok:true});return;}
 if(url.pathname==='/api/diagnostics'&&req.method==='GET'){json(res,200,await diagnostics());return;}
 if(url.pathname==='/api/state'&&req.method==='GET'){const transfers=rows().map(({source,validator,...t})=>t);json(res,200,{transfers,folders:db.prepare('SELECT id,name FROM folders WHERE owner_id=? ORDER BY name').all(ownerId),disk:await disk(),engine:engineHealth(),phoneUrls:ips().map(ip=>`http://${ip}:${port}`)});return;}
 if(url.pathname==='/api/transfers'&&req.method==='POST'){const b=await body(req);if(typeof b.source!=='string'||b.source.length>16000)throw new AppError('Enter a download link.');const source=b.source.trim();json(res,201,{id:await add(source,source.startsWith('magnet:')?'magnet':'http')});return;}
 if(url.pathname==='/api/torrent'&&req.method==='POST'){const b=await body(req);if(typeof b.base64!=='string'||! /^[A-Za-z0-9+/]*={0,2}$/.test(b.base64))throw new AppError('Choose a valid torrent file.');const buffer=Buffer.from(b.base64,'base64');if(!buffer.length||buffer.length>4*1024*1024)throw new AppError('Torrent metadata must be at most 4 MB. Payload files have no size cap.');try{const parsed=await parseTorrent(buffer);if(!parsed.files.length||parsed.files.some(f=>path.isAbsolute(f.path)||f.path.split(/[\\/]/).some(part=>part==='..'||part==='.')||f.path.includes('\0')))throw new Error('Unsafe torrent paths');}catch{throw new AppError('This file is not valid BitTorrent metadata.');}json(res,201,{id:await add(b.base64,'torrent',filename(b.name||'Torrent download').replace(/\.torrent$/i,''))});return;}
 if(url.pathname==='/api/folders'&&req.method==='POST'){const b=await body(req);const name=filename(b.name);const id=randomUUID();const now=new Date().toISOString();try{db.prepare('INSERT INTO folders VALUES(?,?,?,?,?)').run(id,ownerId,name,now,now);}catch{throw new AppError('A folder with that name already exists.',409);}json(res,201,{id});return;}
 const t=url.pathname.match(/^\/api\/transfers\/([a-f0-9-]+)$/);if(t&&req.method==='POST'){const b=await body(req);json(res,200,await action(t[1],b.action,b));return;}
 const f=url.pathname.match(/^\/api\/files\/([a-f0-9-]+)$/);if(f&&req.method==='GET'){json(res,200,{files:await files(f[1]),torrentFiles:await torrentFiles(f[1])});return;}
 const file=url.pathname.match(/^\/api\/file\/([a-f0-9-]+)$/);if(file&&['GET','HEAD'].includes(req.method||'')){await serveFile(req,res,file[1],url);return;}if(file&&req.method==='POST'){json(res,200,await fileAction(file[1],await body(req)));return;}
 throw new AppError('Route not found.',404);
 }catch(e){if(res.headersSent){res.destroy();return;}json(res,e instanceof AppError?e.status:500,{error:e instanceof AppError?e.message:'The request could not be completed. Check the app and try again.'});}
});
server.requestTimeout=30000;server.headersTimeout=15000;
await startEngine();server.listen(port,'0.0.0.0',()=>{console.log(`Harbor: http://localhost:${port}\nAccess key stored privately at ${accessKeyPath}\nKeep this Mac awake for phone access. Use trusted WiFi only.`);});
let closing=false;async function shutdown(){if(closing)return;closing=true;await stopEngine();server.close(()=>process.exit(0));setTimeout(()=>process.exit(0),3000).unref();}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
