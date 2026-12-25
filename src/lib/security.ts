import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { realpath, lstat } from 'node:fs/promises';
import ipaddr from 'ipaddr.js';

export class AppError extends Error { constructor(message: string, public status=400) { super(message); } }
export function publicIP(address: string) {
  try { let ip=ipaddr.parse(address); if(ip.kind()==='ipv6' && (ip as ipaddr.IPv6).isIPv4MappedAddress()) ip=(ip as ipaddr.IPv6).toIPv4Address();
    // Public IPv6 is 2000::/3 only; ipaddr.js also calls e.g. ::7f00:1 (an embedded 127.0.0.1) unicast.
    if(ip.kind()==='ipv6' && ((ip as ipaddr.IPv6).parts[0]&0xe000)!==0x2000) return false;
    return ip.range()==='unicast'; } catch { return false; }
}
export async function safeURL(input: string) {
  let url: URL; try { url=new URL(input); } catch { throw new AppError('Enter a valid HTTPS or HTTP file link.'); }
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password) throw new AppError('Only public HTTP or HTTPS links without embedded passwords are supported.');
  if(url.port && !['80','443'].includes(url.port)) throw new AppError('File links must use standard HTTP or HTTPS ports.');
  const host=url.hostname.replace(/^\[|\]$/g,'');
  const addresses=isIP(host)?[{address:host,family:isIP(host)}]:await lookup(host,{all:true}).catch(()=>{throw new AppError('The link’s hostname could not be resolved.');});
  if(!addresses.length || addresses.some(a=>!publicIP(a.address))) throw new AppError('Links to local or reserved network addresses are blocked.');
  return {url,addresses};
}
export function filename(input:string) { if(!input || input.length>240 || /[\x00-\x1f/\\]/.test(input) || ['.','..'].includes(input) || input.endsWith('.aria2') || input.startsWith('.harbor-')) throw new AppError('Choose a filename without slashes or control characters.'); return input; }
export async function safeFile(root:string, relative:string) {
  if(!relative || relative.includes('\0') || path.isAbsolute(relative)) throw new AppError('Invalid file path.');
  const base=await realpath(root);const resolved=path.resolve(base,relative); const inside=(p:string)=>p.startsWith(base+path.sep);
  if(!inside(resolved)) throw new AppError('Invalid file path.');
  const actual=await realpath(resolved).catch(()=>{throw new AppError('File no longer exists.',404);});
  if(!inside(actual) || (await lstat(resolved)).isSymbolicLink()) throw new AppError('Symbolic links are not accessible.');
  return actual;
}

export function pinnedLookup(address:{address:string;family:number}) {return (_host:string,opts:{all?:boolean},cb:(...args:any[])=>void)=>opts.all?cb(null,[address]):cb(null,address.address,address.family);}
