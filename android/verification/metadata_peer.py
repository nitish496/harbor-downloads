"""Generated BEP 9 peer: supplies metadata and records any premature piece requests."""
import socket,threading,struct,json,hashlib
from http.server import HTTPServer,BaseHTTPRequestHandler
from pathlib import Path
root=Path(__file__).parent

def decode(data,offset=0):
 c=data[offset:offset+1]
 if c==b'i':
  end=data.index(b'e',offset);return int(data[offset+1:end]),end+1
 if c in (b'l',b'd'):
  result=[] if c==b'l' else {};offset+=1
  while data[offset:offset+1]!=b'e':
   a,offset=decode(data,offset)
   if c==b'd':v,offset=decode(data,offset);result[a]=v
   else:result.append(a)
  return result,offset+1
 end=data.index(b':',offset);length=int(data[offset:end]);return data[end+1:end+1+length],end+1+length

def encode(v):
 if isinstance(v,bytes):return str(len(v)).encode()+b':'+v
 if isinstance(v,int):return b'i'+str(v).encode()+b'e'
 return b'd'+b''.join(encode(k)+encode(v[k]) for k in sorted(v))+b'e'
metadata=encode(decode((root/'phone-proof.torrent').read_bytes())[0][b'info'])
infohash=hashlib.sha1(metadata).digest();stats={'connections':0,'validHandshakes':0,'trackerRequests':0,'metadataRequests':0,'payloadRequests':0}
lock=threading.Lock()
def record(key):
 with lock:stats[key]+=1;(root/'metadata-peer-results.json').write_text(json.dumps(stats)+'\n')
def exact(s,n):
 result=b''
 while len(result)<n:
  p=s.recv(n-len(result))
  if not p:raise EOFError()
  result+=p
 return result
def send(s,data):s.sendall(struct.pack('>I',len(data))+data)
def peer(s):
 try:
  record('connections');s.settimeout(30);h=exact(s,68)
  if h[28:48]!=infohash:return
  record('validHandshakes')
  s.sendall(b'\x13BitTorrent protocol'+b'\0'*5+b'\x10'+b'\0'*2+infohash+b'-HT0001-'+b'0'*12)
  send(s,b'\x14\0'+encode({b'm':{b'ut_metadata':1},b'metadata_size':len(metadata)}))
  send(s,b'\x05\x80');send(s,b'\x01');remote=1
  while True:
   size=struct.unpack('>I',exact(s,4))[0]
   if not size:continue
   if size>262144:return
   m=exact(s,size)
   if m[0]==20 and m[1]==0:
    remote=decode(m[2:])[0].get(b'm',{}).get(b'ut_metadata',1)
   elif m[0]==20 and m[1]==1:
    request=decode(m[2:])[0]
    if request.get(b'msg_type')==0:
     record('metadataRequests');piece=request[b'piece'];chunk=metadata[piece*16384:(piece+1)*16384]
     send(s,bytes([20,remote])+encode({b'msg_type':1,b'piece':piece,b'total_size':len(metadata)})+chunk)
   elif m[0]==6:record('payloadRequests')
 except (OSError,EOFError,ValueError):pass
 finally:s.close()
class Tracker(BaseHTTPRequestHandler):
 def do_GET(self):
  record('trackerRequests');data=encode({b'interval':10,b'complete':1,b'incomplete':0,b'peers':socket.inet_aton('10.0.2.2')+struct.pack('>H',4314)})
  self.send_response(200);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
 def log_message(self,*args):pass
threading.Thread(target=HTTPServer(('127.0.0.1',4315),Tracker).serve_forever,daemon=True).start()
s=socket.socket();s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1);s.bind(('127.0.0.1',4314));s.listen(8)
(root/'metadata-peer-results.json').write_text(json.dumps(stats)+'\n')
while True:
 client,_=s.accept();threading.Thread(target=peer,args=(client,),daemon=True).start()
