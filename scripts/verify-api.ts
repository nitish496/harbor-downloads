import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
const base='http://localhost:4310';const origin={Origin:base};let cookie='';const created:string[]=[];const results:string[]=[];
async function req(p:string,b?:unknown,headers:Record<string,string>={}){const r=await fetch(base+p,{method:b===undefined?'GET':'POST',headers:{...origin,...(b===undefined?{}:{'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{}),...headers},body:b===undefined?undefined:JSON.stringify(b)});return r;}
async function post(p:string,b:unknown){const r=await req(p,b);const j=await r.json() as any;assert.ok(r.ok,JSON.stringify(j));return j;}
async function state(){const r=await req('/api/state');return await r.json() as any;}
async function wait(id:string,expected:string,timeout=45000){const start=Date.now();while(Date.now()-start<timeout){const s=await state();const t=s.transfers.find((x:any)=>x.id===id);if(t?.status===expected)return t;if(t?.status==='error')throw new Error(t.error);await new Promise(r=>setTimeout(r,500));}throw new Error(`Timed out waiting for ${expected}`);}
function encode(v:any):Buffer{if(Buffer.isBuffer(v))return Buffer.concat([Buffer.from(v.length+':'),v]);if(typeof v==='string')return encode(Buffer.from(v));if(typeof v==='number')return Buffer.from('i'+v+'e');if(Array.isArray(v))return Buffer.concat([Buffer.from('l'),...v.map(encode),Buffer.from('e')]);return Buffer.concat([Buffer.from('d'),...Object.keys(v).sort().flatMap(k=>[encode(k),encode(v[k])]),Buffer.from('e')]);}
try{
 assert.equal((await req('/api/state')).status,401);results.push('Unauthenticated reads rejected (401)');
 assert.equal((await req('/api/login',{key:'wrong'})).status,401);results.push('Wrong access key rejected');
 const r=await req('/api/login',{key:readFileSync('data/access-key.txt','utf8').trim()});assert.equal(r.status,200);cookie=r.headers.get('set-cookie')!.split(';')[0];
 assert.equal((await req('/api/transfers',{source:'http://127.0.0.1:4311/jsonrpc'})).status,400);
 assert.equal((await req('/api/transfers',{source:'http://169.254.169.254/latest/meta-data/'})).status,400);
 assert.equal((await req('/api/transfers',{source:'https://releases.ubuntu.com/24.04/SHA256SUMS'},{Origin:'https://example.com'})).status,403);results.push('Private URL targets and cross-origin mutations rejected');
 const s=await state();assert.equal(s.engine.ready,true);results.push('Real aria2 RPC engine connected');
 const source='https://releases.ubuntu.com/24.04/SHA256SUMS';const expected=Buffer.from(await (await fetch(source)).arrayBuffer());
 const added=await post('/api/transfers',{source});created.push(added.id);await wait(added.id,'complete');const listing=await (await req(`/api/files/${added.id}`)).json() as any;assert.equal(listing.files.length,1);const filePath=listing.files[0].path;
 const download=await req(`/api/file/${added.id}?path=${encodeURIComponent(filePath)}`);assert.deepEqual(Buffer.from(await download.arrayBuffer()),expected);results.push('Real HTTPS transfer completed; downloaded bytes match public source');
 const range=await req(`/api/file/${added.id}?path=${encodeURIComponent(filePath)}`,undefined,{Range:'bytes=3-15'});assert.equal(range.status,206);assert.deepEqual(Buffer.from(await range.arrayBuffer()),expected.subarray(3,16));
 const suffix=await req(`/api/file/${added.id}?path=${encodeURIComponent(filePath)}`,undefined,{Range:'bytes=-9'});assert.equal(suffix.status,206);assert.deepEqual(Buffer.from(await suffix.arrayBuffer()),expected.subarray(-9));
 assert.equal((await req(`/api/file/${added.id}?path=${encodeURIComponent(filePath)}`,undefined,{Range:'bytes=999999999-'})).status,416);results.push('Range, suffix range and out-of-bounds media/file requests correct');
 assert.equal((await req(`/api/file/${added.id}?path=..%2F..%2Faccess-key.txt`)).status,400);results.push('Authenticated file traversal rejected');
 const folder=await post('/api/folders',{name:'Verification '+Date.now()});await post(`/api/transfers/${added.id}`,{action:'move',folderId:folder.id});assert.equal((await state()).transfers.find((t:any)=>t.id===added.id).folder_id,folder.id);
 await post(`/api/file/${added.id}`,{action:'rename',path:filePath,name:'résumé 🌊.txt'});const renamed=await (await req(`/api/files/${added.id}`)).json() as any;assert.equal(renamed.files[0].name,'résumé 🌊.txt');results.push('Folder creation, move and Unicode filename rename verified');
 const torrent=encode({'url-list':[source],info:{length:expected.length,name:'SHA256SUMS','piece length':16384,pieces:createHash('sha1').update(expected).digest()}});
 assert.equal((await req('/api/torrent',{name:'bad.torrent',base64:Buffer.from('bad').toString('base64')})).status,400);
 const torrentJob=await post('/api/torrent',{name:'Harbor verified torrent.torrent',base64:torrent.toString('base64')});created.push(torrentJob.id);await wait(torrentJob.id,'complete');const tf=await (await req(`/api/files/${torrentJob.id}`)).json() as any;assert.equal(tf.files.length,1);const torrentBytes=Buffer.from(await (await req(`/api/file/${torrentJob.id}?path=${encodeURIComponent(tf.files[0].path)}`)).arrayBuffer());assert.deepEqual(torrentBytes,expected);results.push('Real .torrent parsed and downloaded through aria2 webseed; piece-verified bytes match source (peer swarm not tested)');
 const magnet='magnet:?xt=urn:btih:'+randomBytes(20).toString('hex');const m=await post('/api/transfers',{source:magnet});created.push(m.id);await post(`/api/transfers/${m.id}`,{action:'pause'});await wait(m.id,'paused');await post(`/api/transfers/${m.id}`,{action:'resume'});results.push('Magnet accepted; pause/resume verified against real aria2 metadata task (synthetic hash, no content fetch)');
 await post(`/api/transfers/${m.id}`,{action:'pause'});writeFileSync('data/restart-check.json',JSON.stringify({complete:added.id,paused:m.id,torrent:torrentJob.id}));
 writeFileSync('replica/api-verification.md','# API verification\n\n'+results.map(r=>'- PASS: '+r).join('\n')+'\n\nRestart and cleanup pending.\n');console.log(results.join('\n'));
}catch(e){console.error(e);process.exitCode=1;}finally{if(process.exitCode)for(const id of created)await req(`/api/transfers/${id}`,{action:'delete'}).catch(()=>{});}
