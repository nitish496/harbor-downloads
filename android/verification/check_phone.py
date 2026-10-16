"""Generated-fixture check on the isolated Harbor_Check emulator only."""
import os,subprocess,xml.etree.ElementTree as ET,re,time,pathlib,hashlib,json
root=pathlib.Path(__file__).resolve().parents[2]
p=[os.environ.get('ADB','adb'),'-s','emulator-5580']
def call(*a):return subprocess.run(p+list(a),capture_output=True,check=True,timeout=20)
def tree():
 call('shell','uiautomator','dump','/data/local/tmp/harbor-check.xml')
 return ET.fromstring(call('exec-out','cat','/data/local/tmp/harbor-check.xml').stdout)
def tap(label):
 for n in tree().iter('node'):
  if label in (n.attrib.get('text'),n.attrib.get('content-desc')):
   v=list(map(int,re.findall(r'\d+',n.attrib['bounds'])));call('shell','input','tap',str((v[0]+v[2])//2),str((v[1]+v[3])//2));time.sleep(.5);return
 raise AssertionError('Missing UI label: '+label)
def latest():
 xml=ET.fromstring(call('exec-out','cat','/data/user/0/cc.harbor.personal/shared_prefs/phone-torrents.xml').stdout)
 return json.loads(xml.find('string').text)[-1]
def texts():return [n.attrib['text'] for n in tree().iter('node') if n.attrib.get('text')]
def shot(name):(root/'android/verification'/name).write_bytes(call('exec-out','screencap','-p').stdout)
tap('Import .torrent');tap('Show roots');tap('Downloads');tap('phone-proof.torrent')
if 'Allow' in texts():tap('Allow')
for i in range(12):
 if latest()['state']=='ready':break
 time.sleep(1)
assert latest()['state']=='ready'
payload='/data/user/0/cc.harbor.personal/files/Downloads/'+latest()['id']
time.sleep(1.6)
files=call('shell','find','/data/user/0/cc.harbor.personal/files/Downloads','-type','f').stdout.decode().splitlines()
files=[f for f in files if f.startswith(payload+'/')]
assert not files,files
shot('phone-saved.png');print('PASS: metadata saved; payload files absent.',flush=True)
tap('View file list');assert any('phone-proof.txt' in s for s in texts());tap('CLOSE')
tap('Download to this phone')
for i in range(16):
 if latest()['state']=='complete':break
 time.sleep(1)
assert latest()['state']=='complete',latest()['state']
files=call('shell','find','/data/user/0/cc.harbor.personal/files/Downloads','-type','f').stdout.decode().splitlines()
expected=(root/'android/verification/webseed/phone-proof.txt').read_bytes()
files=[f for f in files if f.startswith(payload+'/')]
actual=call('exec-out','cat',next(f for f in files if f.endswith('/phone-proof.txt'))).stdout
assert actual==expected,(len(actual),hashlib.sha256(actual).hexdigest())
shot('phone-complete.png');print('PASS: explicit download; 100%; byte-exact phone-local payload.',flush=True)
call('shell','am','force-stop','cc.harbor.personal');call('shell','am','start','-W','-n','cc.harbor.personal/.TorrentActivity')
assert 'Downloaded on this phone' in texts()
assert call('exec-out','cat',next(f for f in files if f.endswith('/phone-proof.txt'))).stdout==expected
print('PASS: completed file and library persist after app restart.',flush=True)
(root/'android/verification/phone-proof-results.json').write_text(json.dumps({'metadataOnly':True,'explicitDownload':True,'phonePayloadExact':True,'appRestart':True,'bytes':len(actual),'sha256':hashlib.sha256(actual).hexdigest(),'device':'isolated Android '+call('shell','getprop','ro.build.version.release').stdout.decode().strip()+' ARM64 emulator; physical phone untested'},indent=2)+'\n')
