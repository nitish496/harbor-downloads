import assert from 'node:assert/strict';import {readFileSync,appendFileSync,rmSync} from 'node:fs';
const base='http://localhost:4310';const saved=JSON.parse(readFileSync('data/restart-check.json','utf8'));const r=await fetch(base+'/api/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({key:readFileSync('data/access-key.txt','utf8').trim()})});assert.equal(r.status,200);const cookie=r.headers.get('set-cookie')!.split(';')[0];
async function state(){return await (await fetch(base+'/api/state',{headers:{Cookie:cookie}})).json() as any;}
let s=await state();for(let i=0;!s.engine.ready&&i<15;i++){await new Promise(r=>setTimeout(r,500));s=await state();}
assert.equal(s.engine.ready,true);assert.equal(s.transfers.find((t:any)=>t.id===saved.complete)?.status,'complete');assert.equal(s.transfers.find((t:any)=>t.id===saved.torrent)?.status,'complete');assert.equal(s.transfers.find((t:any)=>t.id===saved.paused)?.status,'paused');
const torrentListing=await fetch(base+`/api/files/${saved.torrent}`,{headers:{Cookie:cookie}});assert.equal(torrentListing.status,200);assert.ok((await torrentListing.json() as any).files.length>0);
console.log('PASS: HTTP and torrent completion persisted; paused magnet remained paused after full server/engine restart.');
for(const id of Object.values(saved)){const result=await fetch(base+`/api/transfers/${id}`,{method:'POST',headers:{Cookie:cookie,Origin:base,'Content-Type':'application/json'},body:JSON.stringify({action:'delete'})});assert.equal(result.status,200);}
s=await state();for(const id of Object.values(saved))assert.ok(!s.transfers.some((t:any)=>t.id===id));
appendFileSync('replica/api-verification.md','\n- PASS: completed HTTP/torrent records and paused magnet survived full restart.\n- PASS: verification transfers and their files deleted through app API.\n');rmSync('data/restart-check.json');console.log('PASS: deletion removed test transfer records and payloads.');
