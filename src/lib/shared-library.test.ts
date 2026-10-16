import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canOpenLocally,copyLabel,validateFiles,validateCopy,type DeviceCopy} from '../shared/library';
const base:DeviceCopy={itemId:'item',deviceId:'phone',deviceName:'Phone',state:'complete',completedBytes:5_900_000_000,totalBytes:5_900_000_000,speedBytes:0,updatedAt:'2026-10-16T00:00:00Z'};
test('a complete phone copy never enables opening on the laptop',()=>{
 assert.equal(canOpenLocally([base],'item','laptop'),false);
 assert.equal(canOpenLocally([base],'item','phone'),true);
 assert.equal(copyLabel(base,'laptop'),'Downloaded on Phone');
});
test('large file counters are exact and incomplete copies cannot be marked complete',()=>{
 assert.doesNotThrow(()=>validateCopy(base));
 assert.throws(()=>validateCopy({...base,completedBytes:2_090_000_000}));
 assert.throws(()=>validateCopy({...base,totalBytes:null}));
 assert.throws(()=>validateCopy({...base,speedBytes:-1}));
});
test('stale device telemetry is not shown as live downloading',()=>{
 assert.equal(copyLabel({...base,state:'downloading'},'laptop',Date.parse('2026-10-16T00:05:00Z')),'Last seen downloading on Phone');
});
test('shared file metadata rejects traversal, absolute paths and duplicate paths',()=>{
 assert.doesNotThrow(()=>validateFiles([{path:'folder/video.mkv',bytes:5_900_000_000}]));
 for(const path of ['../x','/tmp/x','C:\\x','a/../b','a//b','a\u0000b'])assert.throws(()=>validateFiles([{path,bytes:1}]));
 assert.throws(()=>validateFiles([{path:'a/b',bytes:1},{path:'a\\b',bytes:1}]));
});
