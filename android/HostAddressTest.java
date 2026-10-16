import cc.harbor.personal.HostAddress;
public class HostAddressTest {
 public static void main(String[] args) {
  if(!HostAddress.normalize("10.161.230.59").equals("http://10.161.230.59:4310"))throw new AssertionError();
  if(!HostAddress.normalize("http://192.168.1.10:4310/").equals("http://192.168.1.10:4310"))throw new AssertionError();
  for(String s:new String[]{"https://example.com","http://8.8.8.8:4310","http://127.0.0.1:4310","javascript:alert(1)","http://user:pass@10.1.2.3:4310","http://10.1.2.999","http://10.1.2.3:0","http://10.1.2.3/private","http://10.1.2.3?key=x"}) {
   boolean rejected=false;try{HostAddress.normalize(s);}catch(IllegalArgumentException e){rejected=true;}if(!rejected)throw new AssertionError(s);
  }
  if(!HostAddress.sameOrigin("http://10.1.2.3:4310","http://10.1.2.3:4310/api/file/id?path=x"))throw new AssertionError();
  if(HostAddress.sameOrigin("http://10.1.2.3:4310","http://10.1.2.4:4310/api/file/id"))throw new AssertionError();
  if(HostAddress.sameOrigin("http://10.1.2.3:4310","http://10.1.2.3:4311/"))throw new AssertionError();
  System.out.println("PASS: local host validation and cross-origin navigation/download guard.");
 }
}
