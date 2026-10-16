package cc.harbor.personal;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.net.URLDecoder;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    private static final int PICK_TORRENT=10, STORAGE_PERMISSION=11;
    private static final int INK=0xff20212a, CREAM=0xfff7f7f2, VIOLET=0xff5b3bc4;
    private LinearLayout root, toolbar;
    private WebView web;
    private ProgressBar loading;
    private SharedPreferences preferences;
    private String origin;
    private ValueCallback<Uri[]> chooser;
    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private String[] pendingDownload;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        preferences=getSharedPreferences("harbor",MODE_PRIVATE);
        origin=preferences.getString("origin","");
        if(origin.isEmpty()) showConnectionScreen(); else openWorkspace();
    }
    private int dp(int value) { return Math.round(value*getResources().getDisplayMetrics().density); }
    private TextView text(String value,int size,int color) {
        TextView view=new TextView(this);view.setText(value);view.setTextSize(size);view.setTextColor(color);return view;
    }
    private LinearLayout frame(int padding) {
        LinearLayout view=new LinearLayout(this);view.setOrientation(LinearLayout.VERTICAL);view.setPadding(dp(padding),dp(padding),dp(padding),dp(padding));return view;
    }
    private void mount(View content) {
        root=frame(0);root.setBackgroundColor(CREAM);root.addView(content,new LinearLayout.LayoutParams(-1,-1));setContentView(root);
        // Target 35 uses edge-to-edge: respect system bars, cutouts and the keyboard.
        root.setOnApplyWindowInsetsListener((v,insets)->{
            if(Build.VERSION.SDK_INT>=30) {
                android.graphics.Insets i=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(i.left,i.top,i.right,i.bottom);
            } else v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });root.requestApplyInsets();
    }
    private void releaseWeb() {
        if(web!=null) {web.stopLoading();web.destroy();web=null;}
        if(chooser!=null){chooser.onReceiveValue(null);chooser=null;}
    }
    private void showConnectionScreen() {
        releaseWeb();
        ScrollView scroll=new ScrollView(this);scroll.setFillViewport(true);
        LinearLayout content=frame(28);content.setGravity(Gravity.CENTER_VERTICAL);scroll.addView(content);
        TextView mark=text("H  harbor",32,INK);mark.setTypeface(null,1);content.addView(mark);
        TextView heading=text("Your Mac. In your pocket.",26,INK);heading.setPadding(0,dp(36),0,dp(16));content.addView(heading);
        TextView description=text("Keep your phone and Mac on the same trusted WiFi. Start Harbor on your Mac, then paste its address below.",16,0xff656570);content.addView(description);
        TextView label=text("MAC ADDRESS",12,VIOLET);label.setPadding(0,dp(28),0,dp(8));content.addView(label);
        EditText address=new EditText(this);address.setSingleLine(true);address.setTextSize(16);address.setHint("http://192.168.1.10:4310");address.setText(origin);address.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);address.setContentDescription("Mac address");content.addView(address,new LinearLayout.LayoutParams(-1,dp(60)));
        Button connect=new Button(this);connect.setText("Connect to Harbor");connect.setTextColor(Color.WHITE);connect.setBackgroundTintList(android.content.res.ColorStateList.valueOf(VIOLET));LinearLayout.LayoutParams button=new LinearLayout.LayoutParams(-1,dp(56));button.topMargin=dp(20);content.addView(connect,button);
        connect.setOnClickListener(v->{
            try { String next=HostAddress.normalize(address.getText().toString());
                ((InputMethodManager)getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(address.getWindowToken(),0);
                if(!next.equals(origin)) CookieManager.getInstance().removeAllCookies(null);
                origin=next;preferences.edit().putString("origin",origin).apply();openWorkspace();
            } catch(IllegalArgumentException e){address.setError("Paste your Mac’s local IPv4 address, for example http://192.168.1.10:4310");}
        });
        TextView help=text("Find the address in Harbor → Settings on your Mac. After connecting, sign in with your Mac’s access key. The Mac must stay awake.",14,0xff656570);help.setPadding(0,dp(24),0,0);content.addView(help);
        mount(scroll);
    }
    private boolean trusted(String url) { return HostAddress.sameOrigin(origin,url); }
    private void openWorkspace() {
        releaseWeb();
        LinearLayout workspace=frame(0);
        toolbar=new LinearLayout(this);toolbar.setGravity(Gravity.CENTER_VERTICAL);toolbar.setBackgroundColor(INK);toolbar.setPadding(dp(12),0,dp(8),0);
        TextView brand=text("H  harbor",20,Color.WHITE);brand.setTypeface(null,1);toolbar.addView(brand,new LinearLayout.LayoutParams(0,dp(56),1));brand.setGravity(Gravity.CENTER_VERTICAL);
        Button refresh=new Button(this);refresh.setText("Reload");refresh.setTextColor(Color.WHITE);refresh.setBackgroundColor(Color.TRANSPARENT);refresh.setContentDescription("Reload Harbor");refresh.setOnClickListener(v->{if(web!=null)web.reload();});toolbar.addView(refresh);
        Button settings=new Button(this);settings.setText("Mac");settings.setTextColor(Color.WHITE);settings.setBackgroundColor(Color.TRANSPARENT);settings.setContentDescription("Change Mac address");settings.setOnClickListener(v->showConnectionScreen());toolbar.addView(settings);workspace.addView(toolbar);
        loading=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);loading.setMax(100);workspace.addView(loading,new LinearLayout.LayoutParams(-1,dp(3)));
        web=new WebView(this);workspace.addView(web,new LinearLayout.LayoutParams(-1,0,1));
        web.getSettings().setJavaScriptEnabled(true);web.getSettings().setDomStorageEnabled(true);web.getSettings().setAllowFileAccess(false);web.getSettings().setAllowContentAccess(true);web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);web.getSettings().setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptCookie(true);CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);WebView.setWebContentsDebuggingEnabled(false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){if(trusted(request.getUrl().toString()))return false;Toast.makeText(MainActivity.this,"This app opens your Harbor host only.",Toast.LENGTH_SHORT).show();return true;}
            @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){if(request.isForMainFrame())new AlertDialog.Builder(MainActivity.this).setTitle("Cannot reach your Mac").setMessage("Check that Harbor is running, your Mac is awake, and both devices are on the same WiFi. Guest or campus WiFi may block connections between devices.").setPositiveButton("Retry",(d,w)->view.reload()).setNegativeButton("Change address",(d,w)->showConnectionScreen()).show();}
            @Override public void onPageFinished(WebView view,String url){CookieManager.getInstance().flush();}
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView view,int progress){loading.setProgress(progress);loading.setVisibility(progress<100?View.VISIBLE:View.GONE);}
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params){if(chooser!=null)chooser.onReceiveValue(null);chooser=callback;Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT);intent.addCategory(Intent.CATEGORY_OPENABLE);intent.setType("*/*");try{startActivityForResult(intent,PICK_TORRENT);}catch(Exception e){chooser.onReceiveValue(null);chooser=null;Toast.makeText(MainActivity.this,"No file picker found.",Toast.LENGTH_SHORT).show();}return true;}
            @Override public void onShowCustomView(View view,CustomViewCallback callback){if(fullscreen!=null){callback.onCustomViewHidden();return;}fullscreen=view;fullscreenCallback=callback;((FrameLayout)getWindow().getDecorView()).addView(view,new FrameLayout.LayoutParams(-1,-1));getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN|View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);}
            @Override public void onHideCustomView(){exitFullscreen();}
        });
        web.setDownloadListener((url,agent,disposition,mime,length)->{
            if(!trusted(url)){Toast.makeText(this,"Download blocked: different host.",Toast.LENGTH_SHORT).show();return;}
            String[] details={url,agent,disposition,mime};
            if(Build.VERSION.SDK_INT<=28&&checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)!=PackageManager.PERMISSION_GRANTED){pendingDownload=details;requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},STORAGE_PERMISSION);}else download(details);
        });mount(workspace);web.loadUrl(origin+"/");
    }
    private void download(String[] details) {
        try {
            String url=details[0];if(!trusted(url))return;
            String name=URLUtil.guessFileName(url,details[2],details[3]);
            Matcher encoded=Pattern.compile("filename\\*=UTF-8''([^;]+)",Pattern.CASE_INSENSITIVE).matcher(details[2]==null?"":details[2]);
            if(encoded.find())name=URLDecoder.decode(encoded.group(1),"UTF-8");
            name=name.replace('/','_').replace('\\','_');if(name.isEmpty()||name.equals(".")||name.equals(".."))name="harbor-download";
            DownloadManager.Request request=new DownloadManager.Request(Uri.parse(url));
            String cookie=CookieManager.getInstance().getCookie(url);if(cookie!=null)request.addRequestHeader("Cookie",cookie);
            if(details[1]!=null)request.addRequestHeader("User-Agent",details[1]);
            request.setTitle(name).setDescription("From your Harbor workspace").setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED).setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS,name);
            if(details[3]!=null)request.setMimeType(details[3]);
            ((DownloadManager)getSystemService(DOWNLOAD_SERVICE)).enqueue(request);
            Toast.makeText(this,"Saving to your phone’s Downloads folder.",Toast.LENGTH_LONG).show();
        } catch(Exception e){Toast.makeText(this,"Download could not start. Check your connection and free space.",Toast.LENGTH_LONG).show();}
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){super.onRequestPermissionsResult(code,permissions,results);if(code==STORAGE_PERMISSION&&pendingDownload!=null){String[] details=pendingDownload;pendingDownload=null;if(results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)download(details);else Toast.makeText(this,"Storage permission is required on this Android version.",Toast.LENGTH_SHORT).show();}}
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(request==PICK_TORRENT&&chooser!=null){chooser.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,data));chooser=null;}}
    private void exitFullscreen(){if(fullscreen==null)return;((ViewGroup)fullscreen.getParent()).removeView(fullscreen);fullscreen=null;getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);if(fullscreenCallback!=null)fullscreenCallback.onCustomViewHidden();fullscreenCallback=null;}
    @Override public void onBackPressed(){if(fullscreen!=null)exitFullscreen();else if(web!=null&&web.canGoBack())web.goBack();else super.onBackPressed();}
    @Override protected void onPause(){if(web!=null)web.onPause();CookieManager.getInstance().flush();super.onPause();}
    @Override protected void onResume(){super.onResume();if(web!=null)web.onResume();}
    @Override protected void onDestroy(){exitFullscreen();releaseWeb();super.onDestroy();}
}
