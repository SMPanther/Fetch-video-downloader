package com.umer.fetch;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import java.io.*;
import java.util.*;
import org.json.*;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net/";
    private static final Map<String,String> FILES = new HashMap<>();
    static {
        FILES.put("index.html","text/html");
        FILES.put("style.css","text/css");
        FILES.put("renderer.js","application/javascript");
        FILES.put("logo.png","image/png");
    }
    private WebView web;
    private Downloads downloads;

    // Only packaged scripts can load. All requests outside FILES and every navigation are blocked.
    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(14,15,22));
        android.widget.FrameLayout container = new android.widget.FrameLayout(this);
        container.setBackgroundColor(Color.rgb(16,17,26));
        container.addView(web);
        setContentView(container);
        container.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets pad = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                    | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                v.setPadding(pad.left,pad.top,pad.right,pad.bottom);
            }
            return insets;
        });
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith(ORIGIN)) {
                    String name = url.substring(ORIGIN.length());
                    if (FILES.containsKey(name)) {
                        try { return new WebResourceResponse(FILES.get(name), "UTF-8", getAssets().open(name)); }
                        catch (IOException ignored) {}
                    }
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",null,new ByteArrayInputStream(new byte[0]));
            }
        });
        downloads = new Downloads(this);
        web.addJavascriptInterface(new Bridge(),"FetchAndroid");
        web.loadUrl(ORIGIN+"index.html");
    }
    private final class Bridge {
        @JavascriptInterface public void post(String raw) {
            if (raw == null || raw.length() > 40000) return;
            try {
                JSONObject request = new JSONObject(raw);
                int key = request.getInt("key");
                String op = request.getString("op");
                JSONObject args = request.getJSONObject("payload");
                downloads.dispatch(key,op,args);
            } catch (JSONException ignored) {}
        }
    }
    void post(int key, String type, Object result, String error) {
        try {
            String json = new JSONObject().put("key",key).put("type",type).put("result",result).put("error",error).toString();
            runOnUiThread(() -> {
                if (web != null) web.evaluateJavascript("window.receiveFetch && window.receiveFetch(JSON.parse("
                    + JSONObject.quote(json) + "))",null);
            });
        } catch (JSONException ignored) {}
    }
    void onScreen(int key, String op, Uri uri) {
        runOnUiThread(() -> {
            try {
                Object result = null;
                switch (op) {
                    case "paste":
                        ClipboardManager manager = getSystemService(ClipboardManager.class);
                        ClipData clip = manager.getPrimaryClip();
                        CharSequence text = clip == null ? null : clip.getItemAt(0).getText();
                        result = text == null ? "" : text.subSequence(0, Math.min(8192, text.length())).toString();
                        break;
                    case "open":
                        startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,getContentResolver().getType(uri))
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                        break;
                    case "installApp":
                        startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse("https://github.com/SMPanther/Fetch-video-downloader/releases/latest")));
                        break;
                }
                post(key,null,result,null);
            } catch (Exception e) { post(key,null,null,"No matching app found or the file is missing."); }
        });
    }
    void foreground() {
        startForegroundService(new Intent(this,TransferService.class));
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            && !getPreferences(0).getBoolean("asked",false)) {
            getPreferences(0).edit().putBoolean("asked",true).apply();
            runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},1));
        }
    }
    @Override public void onBackPressed() {
        web.evaluateJavascript("window.goBack ? window.goBack() : false",value -> {
            if (!"true".equals(value)) moveTaskToBack(true);
        });
    }
    @Override public void onDestroy() {
        downloads.close();
        web.removeJavascriptInterface("FetchAndroid");
        web.destroy();
        web = null;
        super.onDestroy();
    }
}
