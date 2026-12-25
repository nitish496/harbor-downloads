import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { publicIP, safeURL, safeFile, filename, pinnedLookup } from './security';
test('public-address guard blocks loopback, private, metadata, mapped IPv6 and reserved addresses',()=>{for(const ip of ['127.0.0.1','192.168.1.2','10.1.0.1','169.254.169.254','0.0.0.0','224.0.0.1','::1','fe80::1','fc00::1','::ffff:127.0.0.1','100.64.0.1','192.0.2.1','::7f00:1','64:ff9b::7f00:1','2002:7f00:1::'])assert.equal(publicIP(ip),false,ip);for(const ip of ['1.1.1.1','8.8.8.8','2606:4700:4700::1111'])assert.equal(publicIP(ip),true,ip);});
test('URL guard rejects local targets, credentials, unsupported protocols and ports',async()=>{for(const value of ['http://127.0.0.1/x','http://[::1]/x','file:///etc/passwd','https://user:password@1.1.1.1/x','http://1.1.1.1:4311/x','ftp://1.1.1.1/x'])await assert.rejects(safeURL(value));});
test('file containment rejects traversal and symlink escapes',async()=>{const temp=await mkdtemp(path.join(os.tmpdir(),'harbor-path-'));try{const root=path.join(temp,'root');await mkdir(root);await writeFile(path.join(root,'hello.txt'),'hello');await writeFile(path.join(temp,'secret'),'secret');await symlink(path.join(temp,'secret'),path.join(root,'shortcut'));assert.equal(await safeFile(root,'hello.txt'),await realpath(path.join(root,'hello.txt')));for(const p of ['../secret','shortcut','/etc/passwd','x\0y'])await assert.rejects(safeFile(root,p));}finally{await rm(temp,{recursive:true,force:true});}});
test('filenames preserve unicode and reject path/control names',()=>{assert.equal(filename('résumé 🌊.txt'),'résumé 🌊.txt');for(const n of ['../x','a/b','a\\b','..','a\nb','.','','.harbor-download.json','x.aria2'])assert.throws(()=>filename(n));});

test('pinned DNS lookup supports both single-address and Node auto-select array callbacks',()=>{const address={address:'1.1.1.1',family:4};const lookup=pinnedLookup(address);lookup('ignored',{all:true},(...args)=>assert.deepEqual(args,[null,[address]]));lookup('ignored',{},(...args)=>assert.deepEqual(args,[null,address.address,4]));});
