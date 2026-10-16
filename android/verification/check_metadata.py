import os,subprocess,xml.etree.ElementTree as ET,re,time,pathlib,hashlib,shlex,json
root=pathlib.Path(__file__).resolve().parents[2]
p=[os.environ.get('ADB','adb'),'-s','emulator-5580']
def call(*a):return subprocess.run(p+list(a),capture_output=True,check=True,timeout=20)
def tree():
 call('shell','uiautomator','dump','/data/local/tmp/metadata-check.xml')
 return ET.fromstring(call('exec-out','cat','/data/local/tmp/metadata-check.xml').stdout)
def tap(label):
 for n in tree().iter('node'):
  if label in (n.attrib.get('text'),n.attrib.get('content-desc')):
   v=list(map(int,re.findall(r'\d+',n.attrib['bounds'])));call('shell','input','tap',str((v[0]+v[2])//2),str((v[1]+v[3])//2));return
 raise AssertionError('Missing '+label)
raw=(root/'android/verification/phone-proof.torrent').read_bytes()
info=raw[raw.index(b'4:info')+6:raw.index(b'8:url-list')]
magnet='magnet:?xt=urn:btih:'+hashlib.sha1(info).hexdigest()+'&x.pe=10.0.2.2:4314&tr=http%3A%2F%2F10.0.2.2%3A4315%2Fannounce&ws=http%3A%2F%2F10.0.2.2%3A4313%2Fphone-proof.txt'
before=json.loads((root/'android/verification/metadata-peer-results.json').read_text())['metadataRequests']
tap('Magnet link');call('shell','input','text',shlex.quote(magnet));call('shell','input','keyevent','4');tap('Save magnet')
for _ in range(45):
 prefs=ET.fromstring(call('exec-out','cat','/data/user/0/cc.harbor.personal/shared_prefs/phone-torrents.xml').stdout)
 records=json.loads(prefs.find('string').text)
 saved=next(r for r in reversed(records) if r['source'].startswith('magnet:'))
 if saved['state']=='ready':break
 time.sleep(2)
assert saved['state']=='ready',saved['state']
stats=json.loads((root/'android/verification/metadata-peer-results.json').read_text())
assert stats['metadataRequests']>before and stats['payloadRequests']==0,stats
prefs=ET.fromstring(call('exec-out','cat','/data/user/0/cc.harbor.personal/shared_prefs/phone-torrents.xml').stdout)
records=json.loads(prefs.find('string').text)
saved=next(r for r in reversed(records) if r['source'].startswith('magnet:'))
assert saved['state']=='ready' and saved['completed']==0,saved['state']
check= subprocess.run(p+['shell','test','-f','/data/user/0/cc.harbor.personal/files/Downloads/'+saved['id']+'/phone-proof.txt'],capture_output=True)
assert check.returncode!=0
print('PASS: actual BEP9 metadata exchange; zero payload piece requests and no payload file.',flush=True)
(root/'android/verification/magnet-proof-results.json').write_text(json.dumps({'metadataExchange':True,'metadataRequests':stats['metadataRequests'],'payloadRequests':0,'payloadFileAbsent':True},indent=2)+'\n')
