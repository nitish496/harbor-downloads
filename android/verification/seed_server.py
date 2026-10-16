"""Bounded loopback seed for generated Android fixtures, including HTTP Range."""
from http.server import HTTPServer,BaseHTTPRequestHandler
from pathlib import Path
import time,re
root=Path(__file__).parent/'webseed'
class Seed(BaseHTTPRequestHandler):
 def do_GET(self):
  if self.path not in ['/phone-proof.txt','/phone-stress.bin']:
   self.send_error(404);return
  data=(root/self.path[1:]).read_bytes();start=0;end=len(data)-1
  match=re.fullmatch(r'bytes=(\d+)-(\d*)',self.headers.get('Range',''))
  if match:
   start=int(match[1]);end=min(end,int(match[2])) if match[2] else end
  self.send_response(206 if match else 200)
  self.send_header('Accept-Ranges','bytes');self.send_header('Content-Length',str(end-start+1))
  if match:self.send_header('Content-Range',f'bytes {start}-{end}/{len(data)}')
  self.end_headers()
  try:
   for i in range(start,end+1,16384):
    self.wfile.write(data[i:min(i+16384,end+1)]);self.wfile.flush()
    if self.path.endswith('.bin'):time.sleep(.02)
  except (BrokenPipeError,ConnectionResetError):pass
 def log_message(self,*args):pass
HTTPServer(('127.0.0.1',4313),Seed).serve_forever()
