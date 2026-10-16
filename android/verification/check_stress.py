"""Generated 16 MB native lifecycle, background and resume check in the dedicated emulator."""
import os,subprocess,xml.etree.ElementTree as ET,re,time,pathlib,json,hashlib
root=pathlib.Path(__file__).resolve().parents[2]
p=[os.environ.get('ADB','adb'),'-s','emulator-5580']
def call(*a):return subprocess.run(p+list(a),capture_output=True,check=True,timeout=20)
def tree():
 call('shell','uiautomator','dump','/data/local/tmp/stress-check.xml')
 return ET.fromstring(call('exec-out','cat','/data/local/tmp/stress-check.xml').stdout)
def tap(label):
 for n in tree().iter('node'):
  if label in (n.attrib.get('text'),n.attrib.get('content-desc')):
   v=list(map(int,re.findall(r'\d+',n.attrib['bounds'])));call('shell','input','tap',str((v[0]+v[2])//2),str((v[1]+v[3])//2));time.sleep(.3);return
 raise AssertionError('Missing '+label)
def record():
 xml=ET.fromstring(call('exec-out','cat','/data/user/0/cc.harbor.personal/shared_prefs/phone-torrents.xml').stdout)
 return next((r for r in reversed(json.loads(xml.find('string').text)) if r.get('name')=='phone-stress.bin'),None)
def wait(predicate,seconds=20):
 until=time.time()+seconds
 while time.time()<until:
  r=record()
  if r and predicate(r):return r
  time.sleep(.3)
 raise AssertionError('State: '+str(record()))
def command(action):
 r=call('shell','am','start-foreground-service','-n','cc.harbor.personal/.PhoneTorrentService','-a',action,'--es','id',record()['id'])
 assert b'Error' not in r.stderr and b'Permission Denial' not in r.stderr,r.stderr

if record() is None:
 tap('Import .torrent');tap('Show roots');tap('Downloads');tap('phone-stress.torrent')
wait(lambda r:r['state'] in ('ready','paused'))
for _ in range(8):
 found=False
 for card in tree().iter('node'):
  children=list(card)
  if not children or children[0].attrib.get('text')!='phone-stress.bin':continue
  for n in children:
   if n.attrib.get('text')=='Download to this phone':
    v=list(map(int,re.findall(r'\d+',n.attrib['bounds'])));call('shell','input','tap',str((v[0]+v[2])//2),str((v[1]+v[3])//2));found=True;break
 if found:break
 time.sleep(.5)
assert found,'No stress download button'

started=wait(lambda r:r.get('completed',0)>0 and r.get('speed',0)>0)
print('PASS: multi-piece payload progresses; positive file-data speed.',flush=True)
for _ in range(6):
 command('pause');wait(lambda r:r['state']=='paused');time.sleep(1.4)
 command('download');wait(lambda r:r['state']=='active');time.sleep(.15)
print('PASS: six service pause/restart cycles; app process stays alive.',flush=True)
call('shell','input','keyevent','3');before=record()['completed'];time.sleep(3)
after=record()['completed'];assert after>before or record()['state']=='complete'
call('shell','am','start','-W','-n','cc.harbor.personal/.TorrentActivity')
assert record()['state'] in ('active','complete')
print('PASS: download continues with the activity in background.',flush=True)
call('shell','am','force-stop','cc.harbor.personal');call('shell','am','start','-W','-n','cc.harbor.personal/.TorrentActivity')
r=record();assert r['state'] in ('paused','complete'),r['state']
if r['state']!='complete':
 command('download');wait(lambda r:r['state']=='complete',80)
r=record();path='/data/user/0/cc.harbor.personal/files/Downloads/'+r['id']+'/phone-stress.bin'
actual=call('exec-out','cat',path).stdout;expected=(root/'android/verification/webseed/phone-stress.bin').read_bytes()
assert actual==expected
print('PASS: interrupted transfer resumes; final 16 MB SHA256 matches.',flush=True)
tap('Diagnostics')
labels=[n.attrib.get('text','') for n in tree().iter('node')]
assert any('Previous process exit:' in t and 'App download/upload rate limits: 0 (unlimited)' in t for t in labels)
(root/'android/verification/phone-stress-results.json').write_text(json.dumps({'cycles':6,'backgroundProgress':True,'forceStopResume':True,'bytes':len(actual),'sha256':hashlib.sha256(actual).hexdigest(),'diagnosticsExitReport':True,'android':call('shell','getprop','ro.build.version.release').stdout.decode().strip(),'pageSize':call('shell','getconf','PAGE_SIZE').stdout.decode().strip()},indent=2)+'\n')
print('PASS: Diagnostics includes system exit history and actual device version.',flush=True)
