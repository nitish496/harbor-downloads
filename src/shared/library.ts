/** Shared catalog data contains metadata, never payload bytes or local paths. */
export type MetadataState = 'pending' | 'ready' | 'error';
export type CopyState = 'queued' | 'downloading' | 'paused' | 'complete' | 'error';
export type LibraryFile = {path:string; bytes:number};
export type LibraryItem = {
 id:string; name:string; source:string; kind:'magnet'|'torrent'|'http';
 metadataState:MetadataState; files:LibraryFile[]; totalBytes:number|null;
};
export type DeviceCopy = {
 itemId:string; deviceId:string; deviceName:string; state:CopyState;
 completedBytes:number; totalBytes:number|null; speedBytes:number; updatedAt:string;
};
export function validateFiles(files:LibraryFile[]):void {
 if(files.length>10000)throw new Error('Too many metadata entries.');
 const seen=new Set<string>();
 for(const file of files){
  if(typeof file.path!=='string'||!file.path||file.path.length>4096||/[\x00-\x1f]/.test(file.path)||file.path.startsWith('/')||file.path.startsWith('\\')||/^[a-z]:/i.test(file.path)||file.path.split(/[\\/]/).some(p=>p==='..'||p==='.'||p===''))throw new Error('Unsafe metadata file path.');
  if(!Number.isSafeInteger(file.bytes)||file.bytes<0)throw new Error('Invalid file size.');
  const normalized=file.path.replaceAll('\\','/');if(seen.has(normalized))throw new Error('Duplicate file path.');seen.add(normalized);
 }
}
export function copyLabel(copy:DeviceCopy,currentDeviceId:string,now=Date.now()):string {
 const here=copy.deviceId===currentDeviceId;
 const where=here?'this device':copy.deviceName;
 if(copy.state==='complete')return `Downloaded on ${where}`;
 if(copy.state==='paused')return `Paused on ${where}`;
 if(copy.state==='error')return `Needs attention on ${where}`;
 const stale=now-Date.parse(copy.updatedAt)>90000;
 if(stale)return `Last seen ${copy.state==='queued'?'queued':'downloading'} on ${where}`;
 return `${copy.state==='queued'?'Queued':'Downloading'} on ${where}`;
}
export function canOpenLocally(copies:DeviceCopy[],itemId:string,currentDeviceId:string):boolean {
 return copies.some(c=>c.itemId===itemId&&c.deviceId===currentDeviceId&&c.state==='complete');
}
export function validateCopy(copy:DeviceCopy):void {
 if(!['queued','downloading','paused','complete','error'].includes(copy.state))throw new Error('Invalid transfer state.');
 for(const n of [copy.completedBytes,copy.speedBytes])if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid transfer counter.');
 if(copy.totalBytes!==null&&(!Number.isSafeInteger(copy.totalBytes)||copy.totalBytes<0||copy.completedBytes>copy.totalBytes))throw new Error('Invalid transfer total.');
 if(copy.state==='complete'&&(copy.totalBytes===null||copy.completedBytes!==copy.totalBytes))throw new Error('Completion requires a known matching byte count.');
 if(!Number.isFinite(Date.parse(copy.updatedAt)))throw new Error('Invalid transfer timestamp.');
}
