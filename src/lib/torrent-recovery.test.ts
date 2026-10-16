import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findTorrentTask, missingTorrentTask } from './torrent-recovery';
test('restored torrent is reattached by directory even when its GID changes', async () => {
 const task={gid:'new-gid',status:'paused'};
 const rpc=async(method:string,params:unknown[]=[])=>method==='aria2.tellActive'?[]:method==='aria2.tellWaiting'?[task]:method==='aria2.tellStopped'?[]:{dir:'/downloads/owner-job'};
 assert.equal((await findTorrentTask('/downloads/owner-job',rpc))?.gid,'new-gid');
 assert.equal((await findTorrentTask('/downloads/owner-job',rpc))?.status,'paused');
});
test('metadata parent and unrelated transfer are never mistaken for payload',async()=>{
 const parent={gid:'parent',status:'complete',followedBy:['child']};const other={gid:'other',status:'active'};const child={gid:'child',status:'active'};
 const rpc=async(method:string,params:unknown[]=[])=>method==='aria2.tellActive'?[other,child]:method==='aria2.tellWaiting'?[]:method==='aria2.tellStopped'?[parent]:{dir:params[0]==='other'?'/downloads/another-job':'/downloads/owner-job'};
 assert.equal((await findTorrentTask('/downloads/owner-job',rpc))?.gid,'child');
});
test('temporary RPC failures are not treated as a missing torrent',()=>{
 assert.equal(missingTorrentTask(new Error('GID#abcdef is not found')),true);
 for(const text of ['fetch failed','RPC timed out','Unauthorized','Disk full'])assert.equal(missingTorrentTask(new Error(text)),false);
});
