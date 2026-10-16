#!/usr/bin/env python3
"""Build a small, personally signed APK with installed Android SDK tools; no Gradle or downloads."""
import argparse, os, pathlib, secrets, shutil, subprocess, zipfile, hashlib
root=pathlib.Path(__file__).resolve().parent
p=argparse.ArgumentParser()
p.add_argument('--sdk',default=os.environ.get('ANDROID_SDK_ROOT',str(pathlib.Path.home()/'Library/Android/sdk')))
p.add_argument('--jdk',default=os.environ.get('JAVA_HOME',''))
a=p.parse_args()
sdk=pathlib.Path(a.sdk);tools=sdk/'build-tools/35.0.0';android=sdk/'platforms/android-35/android.jar'
env=os.environ.copy()
if a.jdk:env['JAVA_HOME']=a.jdk;env['PATH']=str(pathlib.Path(a.jdk)/'bin')+os.pathsep+env['PATH']
def run(*args):subprocess.run([str(v) for v in args],check=True,env=env,cwd=root)
if not android.exists():raise SystemExit('Android SDK platform 35 is required. Pass --sdk /your/sdk/path.')
build=root/'build';private=root/'.tooling';dist=root/'dist'
if build.exists():shutil.rmtree(build)
for folder in (build,private,dist,build/'generated',build/'classes',build/'dex'):folder.mkdir(parents=True,exist_ok=True)
private.chmod(0o700)
password=private/'signing-password.txt';keystore=private/'harbor.keystore'
if not password.exists():password.write_text(secrets.token_hex(32)+'\n');password.chmod(0o600)
if not keystore.exists():
 run('keytool','-genkeypair','-keystore',keystore,'-storepass:file',password,'-keypass:file',password,'-alias','harbor-personal','-keyalg','RSA','-keysize','2048','-validity','10000','-dname','CN=Harbor Personal,O=Personal,C=IN','-noprompt')
 keystore.chmod(0o600)
run(tools/'aapt2','compile','--dir',root/'res','-o',build/'resources.zip')
run(tools/'aapt2','link','-o',build/'unsigned.apk','--manifest',root/'AndroidManifest.xml','-I',android,'--java',build/'generated','--auto-add-overlay','-A',root/'assets',build/'resources.zip')
libraries=list((root/'libs').glob('*.jar'))
java=list((root/'src').rglob('*.java'))+list((build/'generated').rglob('*.java'))
run('javac','--release','8','-classpath',os.pathsep.join([str(android)]+[str(j) for j in libraries]),'-d',build/'classes',*java)
classes=list((build/'classes').rglob('*.class'))
run(tools/'d8','--lib',android,'--min-api','28','--output',build/'dex',*classes,root/'libs/libtorrent4j.jar')
with zipfile.ZipFile(build/'unsigned.apk','a') as apk:
 for dex in (build/'dex').glob('*.dex'):apk.write(dex,dex.name)
 for jar in libraries:
  if 'android' in jar.name:
   with zipfile.ZipFile(jar) as native:
    for name in native.namelist():
     if name.endswith('.so'):apk.writestr(name,native.read(name),compress_type=zipfile.ZIP_DEFLATED)
run(tools/'zipalign','-f','4',build/'unsigned.apk',build/'aligned.apk')
key_password=private/'key-password.txt';key_password.write_text(password.read_text());key_password.chmod(0o600)
run(tools/'apksigner','sign','--ks',keystore,'--ks-key-alias','harbor-personal','--ks-pass','file:'+str(password),'--key-pass','file:'+str(key_password),'--out',dist/'Harbor.apk',build/'aligned.apk')
run(tools/'apksigner','verify','--verbose',dist/'Harbor.apk')
apk=dist/'Harbor.apk';digest=hashlib.sha256(apk.read_bytes()).hexdigest();(dist/'Harbor.apk.sha256').write_text(digest+'  Harbor.apk\n')
print('APK:',apk,'\nSize:',apk.stat().st_size,'bytes\nSHA-256:',digest)
