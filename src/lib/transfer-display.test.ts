import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transferDisplay, torrentMetrics } from './transfer-display';
test('known-size download shows numeric percentage and actual speed', () => {
 const d=transferDisplay({kind:'torrent',status:'active',completed:25*1024*1024,total:100*1024*1024,speed:512*1024,connections:3,seeders:1,peers:3});
 assert.equal(d.percentageLabel,'25.0%');assert.equal(d.speedLabel,'512.0 KB/s');assert.equal(d.label,'Downloading');assert.equal(d.peerLabel,'3 connected peers · 1 seeder');
});
test('metadata is indeterminate, never a fabricated payload percentage', () => {
 const d=transferDisplay({kind:'magnet',status:'active',completed:0,total:0,speed:0,metadata_pending:1,connections:0});
 assert.equal(d.percent,null);assert.equal(d.percentageLabel,'Progress pending');assert.equal(d.speedLabel,'0 B/s');assert.equal(d.label,'Fetching metadata');assert.ok(d.hint.includes('file size'));
});
test('zero-speed known-size torrent reports waiting for peers and 0%', () => {
 const d=transferDisplay({kind:'torrent',status:'active',completed:0,total:1000,speed:0,connections:0,seeders:0});
 assert.equal(d.label,'Waiting for peers');assert.equal(d.percentageLabel,'0.0%');assert.equal(d.speedLabel,'0 B/s');
});
test('completed, paused and unknown-length HTTP transfers retain honest labels',()=>{
 assert.equal(transferDisplay({kind:'http',status:'complete',total:100,completed:100,speed:0}).percentageLabel,'100.0%');
 assert.equal(transferDisplay({kind:'magnet',status:'paused',total:0,completed:0,speed:0,metadata_pending:1}).label,'Paused');
 assert.equal(transferDisplay({kind:'http',status:'active',total:0,completed:100,speed:20}).percent,null);
});
test('torrent telemetry distinguishes metadata from payload and normalizes peer counts',()=>{
 assert.equal(torrentMetrics('magnet',{totalLength:'12000',completedLength:'300',downloadSpeed:'20',connections:'2',bittorrent:{}}).total,0);
 const m=torrentMetrics('magnet',{totalLength:'1000',completedLength:'100',downloadSpeed:'40',connections:'3',numSeeders:'2',bittorrent:{info:{name:'fixture'}}});
 assert.deepEqual(m,{metadata_pending:0,total:1000,completed:100,speed:40,connections:3,seeders:2});
});

test('magnet display name and connected peers do not imply payload metadata has arrived',()=>{const m=torrentMetrics('magnet',{totalLength:'0',completedLength:'0',downloadSpeed:'0',connections:'44',numSeeders:'1',bittorrent:{info:{name:'magnet display name'}},files:[{path:'display name'}]});assert.equal(m.metadata_pending,1);assert.equal(transferDisplay({kind:'magnet',status:'active',...m}).label,'Fetching metadata');});

test('transport connections are not misreported as usable BitTorrent peers',()=>{const d=transferDisplay({kind:'torrent',status:'active',total:1000,completed:0,speed:0,connections:48,seeders:0,peers:0});assert.equal(d.label,'Waiting for peers');assert.equal(d.peerLabel,'0 connected peers · 0 seeders');});
