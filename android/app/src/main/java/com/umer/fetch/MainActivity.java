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
  private static final Map<String, String> FILES = new HashMap<>();

  static {
    FILES.put("index.html", "text/html");
    FILES.put("style.css", "text/css");
    FILES.put("model.js", "application/javascript");
    FILES.put("extra.js", "application/javascript");
    FILES.put("extra.css", "text/css");
    FILES.put("renderer.js", "application/javascript");
    FILES.put("logo.png", "image/png");
  }

  private WebView web;
  Downloads downloads;
  private LocalMedia media;
  private boolean locked, prompting;
  private int folderKey;
  private String shared = "";
  private final android.content.BroadcastReceiver controls =
      new android.content.BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent intent) {
          post(0, "control", intent.getStringExtra("action"), null);
        }
      };

  // Only packaged scripts can load. All requests outside FILES and every navigation are blocked.
  @android.annotation.SuppressLint("SetJavaScriptEnabled")
  @Override
  public void onCreate(Bundle state) {
    super.onCreate(state);
    web = new WebView(this);
    web.setBackgroundColor(Color.rgb(14, 15, 22));
    android.widget.FrameLayout container = new android.widget.FrameLayout(this);
    container.setBackgroundColor(Color.rgb(16, 17, 26));
    container.addView(web);
    setContentView(container);
    container.setOnApplyWindowInsetsListener(
        (v, insets) -> {
          if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets pad =
                insets.getInsets(
                    android.view.WindowInsets.Type.systemBars()
                        | android.view.WindowInsets.Type.displayCutout()
                        | android.view.WindowInsets.Type.ime());
            v.setPadding(pad.left, pad.top, pad.right, pad.bottom);
          }
          return insets;
        });
    WebSettings settings = web.getSettings();
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setJavaScriptCanOpenWindowsAutomatically(false);
    web.setWebViewClient(
        new WebViewClient() {
          @Override
          public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
          }

          @Override
          public WebResourceResponse shouldInterceptRequest(
              WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            if (!request.isForMainFrame()
                && url.matches("https://i[0-9]?\\.ytimg\\.com/vi[^?]*")
                && "GET".equals(request.getMethod())) return null;
            if (url.startsWith(ORIGIN)) {
              String name = url.substring(ORIGIN.length());
              if (FILES.containsKey(name)) {
                try {
                  return new WebResourceResponse(FILES.get(name), "UTF-8", getAssets().open(name));
                } catch (IOException ignored) {
                }
              }
            }
            return new WebResourceResponse(
                "text/plain", "UTF-8", 403, "Blocked", null, new ByteArrayInputStream(new byte[0]));
          }
        });
    media = new LocalMedia(this);
    downloads = new Downloads(this);
    androidx.core.content.ContextCompat.registerReceiver(
        this,
        controls,
        new IntentFilter("com.umer.fetch.CONTROL"),
        androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED);
    locked = getPreferences(0).getBoolean("lock", false);
    if (locked) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
    if (locked) web.setVisibility(android.view.View.INVISIBLE);
    onNewIntent(getIntent());
    web.addJavascriptInterface(new Bridge(), "FetchAndroid");
    if (!locked) web.loadUrl(ORIGIN + "index.html");
  }

  private final class Bridge {
    @JavascriptInterface
    public void post(String raw) {
      if (raw == null || raw.length() > 40000) return;
      try {
        JSONObject request = new JSONObject(raw);
        int key = request.getInt("key");
        String op = request.getString("op");
        JSONObject args = request.getJSONObject("payload");
        if (op.equals("media")) {
          runOnUiThread(() -> media.pick(key, args));
          return;
        }
        if (op.equals("select")
            || op.equals("lock")
            || op.equals("report")
            || op.equals("releaseNotes")) {
          onScreen(key, op, null);
          return;
        }
        if (op.equals("shared")) {
          MainActivity.this.post(key, null, shared, null);
          shared = "";
          return;
        }
        downloads.dispatch(key, op, args);
      } catch (JSONException ignored) {
      }
    }
  }

  void post(int key, String type, Object result, String error) {
    try {
      String json =
          new JSONObject()
              .put("key", key)
              .put("type", type)
              .put("result", result)
              .put("error", error)
              .toString();
      runOnUiThread(
          () -> {
            if (web != null)
              web.evaluateJavascript(
                  "window.receiveFetch && window.receiveFetch(JSON.parse("
                      + JSONObject.quote(json)
                      + "))",
                  null);
          });
    } catch (JSONException ignored) {
    }
  }

  void onScreen(int key, String op, Uri uri) {
    runOnUiThread(
        () -> {
          try {
            Object result = null;
            switch (op) {
              case "select":
                folderKey = key;
                new android.app.AlertDialog.Builder(this)
                    .setTitle("Save downloads in")
                    .setItems(
                        new String[] {"Downloads/Fetch", "Choose folder or SD card"},
                        (d, n) -> {
                          if (n == 0) {
                            getPreferences(0).edit().remove("folder").apply();
                            post(key, null, folder(), null);
                          } else
                            startActivityForResult(
                                new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                                    .addFlags(
                                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                                            | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                                            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION),
                                90);
                        })
                    .setOnCancelListener(d -> post(key, null, folder(), null))
                    .show();
                return;
              case "lock":
                if (getPreferences(0).getBoolean("lock", false)) {
                  getPreferences(0).edit().putBoolean("lock", false).apply();
                  getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
                  result = false;
                } else {
                  authenticate(key);
                  return;
                }
                break;
              case "report":
              case "releaseNotes":
                startActivity(
                    new Intent(
                        Intent.ACTION_VIEW,
                        Uri.parse(
                            "https://github.com/SMPanther/Fetch-video-downloader/"
                                + (op.equals("report")
                                    ? "issues/new/choose"
                                    : "releases/latest"))));
                break;
              case "paste":
                ClipboardManager manager = getSystemService(ClipboardManager.class);
                ClipData clip = manager.getPrimaryClip();
                CharSequence text = clip == null ? null : clip.getItemAt(0).getText();
                result =
                    text == null
                        ? ""
                        : text.subSequence(0, Math.min(8192, text.length())).toString();
                break;
              case "open":
                startActivity(
                    new Intent(Intent.ACTION_VIEW)
                        .setDataAndType(uri, getContentResolver().getType(uri))
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                break;
              case "installApp":
                startActivity(
                    new Intent(Intent.ACTION_VIEW)
                        .setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                break;
            }
            post(key, null, result, null);
          } catch (Exception e) {
            post(key, null, null, "No matching app found or the file is missing.");
          }
        });
  }

  String folder() {
    String tree = getPreferences(0).getString("folder", null);
    return tree == null
        ? "Downloads/Fetch"
        : android.provider.DocumentsContract.getTreeDocumentId(Uri.parse(tree));
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    if (Intent.ACTION_SEND.equals(intent.getAction())) {
      String value = intent.getStringExtra(Intent.EXTRA_TEXT);
      if (value != null) {
        shared = value.substring(0, Math.min(value.length(), 8192));
        post(0, "shared", true, null);
      }
    }
  }

  @Override
  protected void onActivityResult(int code, int result, Intent data) {
    super.onActivityResult(code, result, data);
    if (code == 90) {
      try {
        if (result == RESULT_OK && data != null) {
          Uri uri = data.getData();
          getContentResolver()
              .takePersistableUriPermission(
                  uri,
                  Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
          getPreferences(0).edit().putString("folder", uri.toString()).apply();
        }
        post(folderKey, null, folder(), null);
      } catch (Exception e) {
        post(folderKey, null, null, "Cannot use this folder.");
      }
    } else if (code == 91) media.selected(result, data);
  }

  @Override
  protected void onStop() {
    if (getPreferences(0).getBoolean("lock", false)) {
      locked = true;
      web.setVisibility(android.view.View.INVISIBLE);
    }
    super.onStop();
  }

  @Override
  protected void onResume() {
    super.onResume();
    if (locked && !prompting) authenticate(0);
  }

  private void authenticate(int key) {
    if (prompting) return;
    prompting = true;
    new android.hardware.biometrics.BiometricPrompt.Builder(this)
        .setTitle("Unlock Fetch")
        .setDeviceCredentialAllowed(true)
        .build()
        .authenticate(
            new CancellationSignal(),
            getMainExecutor(),
            new android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
              @Override
              public void onAuthenticationSucceeded(
                  android.hardware.biometrics.BiometricPrompt.AuthenticationResult value) {
                prompting = false;
                locked = false;
                web.setVisibility(android.view.View.VISIBLE);
                if (web.getUrl() == null) web.loadUrl(ORIGIN + "index.html");
                getPreferences(0).edit().putBoolean("lock", true).apply();
                getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
                if (key > 0) post(key, null, true, null);
              }

              @Override
              public void onAuthenticationError(int code, CharSequence message) {
                prompting = false;
                if (locked) moveTaskToBack(true);
                else post(key, null, null, "Unlock unavailable. Set up device security first.");
              }
            });
  }

  void foreground() {
    if (!TransferService.live) startForegroundService(new Intent(this, TransferService.class));
    if (Build.VERSION.SDK_INT >= 33
        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        && !getPreferences(0).getBoolean("asked", false)) {
      getPreferences(0).edit().putBoolean("asked", true).apply();
      runOnUiThread(
          () -> requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1));
    }
  }

  @Override
  public void onBackPressed() {
    web.evaluateJavascript(
        "window.goBack ? window.goBack() : false",
        value -> {
          if (!"true".equals(value)) moveTaskToBack(true);
        });
  }

  @Override
  public void onDestroy() {
    unregisterReceiver(controls);
    media.close();
    downloads.close();
    web.removeJavascriptInterface("FetchAndroid");
    web.destroy();
    web = null;
    super.onDestroy();
  }
}
