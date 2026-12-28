package com.umer.fetch;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.*;
import java.io.*;
import java.net.URI;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import kotlin.Unit;
import org.json.*;

final class Downloads {
  private final MainActivity screen;
  private final ExecutorService queue = Executors.newSingleThreadExecutor();
  private final ExecutorService interrupts = Executors.newSingleThreadExecutor();
  private final YoutubeDL dl = YoutubeDL.getInstance();
  private final Updates updates;
  private final SharedPreferences prefs;
  private final Map<String, File> jobs = new ConcurrentHashMap<>();
  private final ExecutorService workers = Executors.newFixedThreadPool(3);
  private final ReentrantReadWriteLock gate = new ReentrantReadWriteLock(true);
  private final Set<String> running = ConcurrentHashMap.newKeySet();
  private final Set<String> paused = ConcurrentHashMap.newKeySet();
  private final AtomicReference<String> active = new AtomicReference<>();
  private final JSONObject engine = new JSONObject(), app = new JSONObject();
  private final JSONArray history;
  private boolean ready;

  Downloads(MainActivity screen) {
    this.screen = screen;
    updates = new Updates(screen);
    prefs = screen.getSharedPreferences("downloads", 0);
    JSONArray stored;
    try {
      stored = new JSONArray(prefs.getString("history", "[]"));
    } catch (JSONException e) {
      stored = new JSONArray();
    }
    history = stored;
  }

  private JSONObject settings() throws Exception {
    return new JSONObject()
        .put("autoApp", prefs.getBoolean("autoApp", true))
        .put("autoEngine", prefs.getBoolean("autoEngine", true))
        .put("subtitlesDefault", prefs.getBoolean("subtitlesDefault", false));
  }

  private JSONObject init() throws Exception {
    if (!ready) {
      // This app overrides the library's bundled script with the verified release used on Linux.
      try (InputStream bundled = screen.getResources().openRawResource(R.raw.ytdlp)) {
        if (bundled.read() == -1) throw new IOException("Missing bundled engine");
      }
      clean(7);
      dl.init(screen);
      FFmpeg.getInstance().init(screen);
      String v;
      try {
        v = updates.version();
      } catch (Exception e) {
        if (!updates.rollback()) {
          File old =
              new File(
                  screen.getNoBackupFilesDir(),
                  YoutubeDL.baseName + "/" + YoutubeDL.ytdlpDirName + "/" + YoutubeDL.ytdlpBin);
          try (InputStream in = screen.getResources().openRawResource(R.raw.ytdlp)) {
            Files.copy(in, old.toPath(), StandardCopyOption.REPLACE_EXISTING);
          }
        }
        v = updates.version();
      }
      engine
          .put("version", v)
          .put("channel", v.split("\\.").length > 3 ? "nightly" : "stable")
          .put("status", "Ready");
      app.put("version", BuildConfig.VERSION_NAME).put("status", "Ready to check");
      ready = true;
    }
    return new JSONObject()
        .put("mobile", true)
        .put("folder", screen.folder())
        .put("lock", screen.getPreferences(0).getBoolean("lock", false))
        .put("settings", settings())
        .put("history", history)
        .put("engine", engine)
        .put("app", app)
        .put("tools", new JSONObject().put("ready", true).put("status", "Included"));
  }

  private boolean check(boolean isEngine, boolean install, JSONObject args) throws Exception {
    boolean nightly = "nightly".equals(args.optString("channel"));
    String name = isEngine ? "engine" : "app";
    JSONObject state = isEngine ? engine : app;
    screen.post(0, name, state.put("busy", true).put("status", "Checking…"), null);
    try {
      JSONObject latest = Updates.latest(isEngine, nightly);
      String tag = latest.getString("tag_name");
      state.remove("action");
      state.remove("available");
      if (!Updates.newer(tag, state.getString("version"))
          && (!isEngine
              || (!args.optBoolean("force")
                  && state.optString("channel").equals(nightly ? "nightly" : "stable"))))
        state.put("status", "Up to date");
      else if (isEngine && install) {
        screen.post(0, name, state.put("status", "Updating…"), null);
        updates.install(latest, nightly);
        state.put("channel", nightly ? "nightly" : "stable");
        state.put("version", tag).put("status", "Updated successfully");
      } else {
        state.put("status", "Version " + tag + " available");
        if (isEngine) state.put("available", tag);
        else state.put("action", "Get APK");
      }
      return true;
    } catch (Exception e) {
      state.put("status", "Check or update failed. Try again later.");
      return false;
    } finally {
      screen.post(0, name, state.put("busy", false), null);
    }
  }

  void dispatch(int key, String op, JSONObject args) {
    String id = args.optString("id");
    if ("paste".equals(op)) {
      screen.onScreen(key, op, null);
      return;
    }
    if (op.equals("policy")) {
      try {
        screen.post(key, null, Support.policy(screen), null);
      } catch (Exception e) {
        screen.post(key, null, null, "Network status unavailable.");
      }
      return;
    }
    if (op.equals("paused") || op.equals("dismiss")) {
      NotificationManager nm = screen.getSystemService(NotificationManager.class);
      if (op.equals("paused"))
        nm.notify(2, TransferService.status(screen, "Tap Resume to continue", 0, true));
      else nm.cancel(2);
      screen.post(key, null, null, null);
      return;
    }
    if ("stop".equals(op)) {
      if (id.matches("[a-f0-9-]{36}")) {
        paused.add(id);
        interrupts.execute(
            () -> {
              for (int n = 0; n < 20 && running.contains(id) && paused.contains(id); n++) {
                try {
                  if (dl.destroyProcessById(id)) break;
                  Thread.sleep(100);
                } catch (Exception e) {
                  break;
                }
              }
            });
      }
      screen.post(key, null, null, null);
      return;
    }
    (op.equals("download") ? workers : queue)
        .execute(
            () -> {
              boolean exclusive =
                  op.equals("checkEngine") || op.equals("rollback") || op.equals("init");
              java.util.concurrent.locks.Lock gateLock =
                  exclusive ? gate.writeLock() : gate.readLock();
              gateLock.lock();
              try {
                Object result = null;
                switch (op) {
                  case "init":
                    result = init();
                    break;
                  case "settings":
                    SharedPreferences.Editor edit = prefs.edit();
                    for (String field : new String[] {"autoApp", "autoEngine", "subtitlesDefault"})
                      if (args.has(field)) edit.putBoolean(field, args.getBoolean(field));
                    edit.apply();
                    result = settings();
                    break;
                  case "checkApp":
                    result = check(false, false, args);
                    break;
                  case "installApp":
                    File apk = updates.apk();
                    screen.onScreen(
                        key,
                        op,
                        androidx.core.content.FileProvider.getUriForFile(
                            screen, "com.umer.fetch.updates", apk));
                    return;
                  case "rollback":
                    result = updates.rollback();
                    if (Boolean.TRUE.equals(result)) {
                      String v = updates.version();
                      screen.post(
                          0,
                          "engine",
                          engine
                              .put("version", v)
                              .put("channel", v.split("\\.").length > 3 ? "nightly" : "stable")
                              .put("status", "Restored previous engine"),
                          null);
                    }
                    break;
                  case "toolsCheck":
                  case "health":
                    JSONObject health = Support.policy(screen);
                    File bin = new File(screen.getApplicationInfo().nativeLibraryDir, "libqjs.so");
                    Process js = new ProcessBuilder(bin.getAbsolutePath(), "-e", "1+1").start();
                    boolean jsOk = js.waitFor(5, TimeUnit.SECONDS) && js.exitValue() == 0;
                    Process ff =
                        LocalMedia.start(
                            screen,
                            "libffmpeg.so",
                            Collections.singletonList("-version"),
                            screen.getCacheDir());
                    boolean ffOk = ff.waitFor(5, TimeUnit.SECONDS) && ff.exitValue() == 0;
                    health.put("runtime", jsOk ? "QuickJS ready" : "QuickJS unavailable");
                    screen.post(
                        0,
                        "tools",
                        new JSONObject()
                            .put("ready", ffOk)
                            .put(
                                "status",
                                ffOk
                                    ? "Bundled · updated with APK"
                                    : "Unavailable · reinstall APK"),
                        null);
                    if (op.equals("toolsCheck")) check(false, false, args);
                    result = health;
                    break;
                  case "clean":
                    clean(1);
                    break;
                  case "historyTrim":
                    synchronized (history) {
                      for (int i = history.length() - 1; i >= 0; i--)
                        if (history.getJSONObject(i).optLong("timestamp")
                            < System.currentTimeMillis() - args.optLong("days") * 86400000L)
                          history.remove(i);
                      result = save();
                    }
                    break;
                  case "notify":
                    NotificationManager nm = screen.getSystemService(NotificationManager.class);
                    String channel = args.optBoolean("sound") ? "complete" : "silent";
                    nm.createNotificationChannel(
                        new NotificationChannel(
                            channel,
                            "Completed · " + channel,
                            args.optBoolean("sound")
                                ? NotificationManager.IMPORTANCE_DEFAULT
                                : NotificationManager.IMPORTANCE_LOW));
                    nm.notify(
                        3,
                        new Notification.Builder(screen, channel)
                            .setSmallIcon(android.R.drawable.stat_sys_download_done)
                            .setContentTitle("Fetch")
                            .setContentText("Download completed")
                            .setAutoCancel(true)
                            .build());
                    break;
                  case "verify":
                    String hash = hash(uriFor(id));
                    String expected = history.getJSONObject(indexOf(id)).optString("sha256");
                    result =
                        (expected.isEmpty()
                                ? "SHA-256"
                                : hash.equals(expected) ? "Verified" : "File changed")
                            + " · "
                            + hash;
                    break;
                  case "checkEngine":
                    result = check(true, args.optBoolean("install"), args);
                    break;
                  case "resolve":
                    result = resolve(args.getString("url"));
                    break;
                  case "download":
                    result = download(id, args);
                    break;
                  case "discard":
                    removeTemp(id);
                    break;
                  case "open":
                  case "delete":
                  case "remove":
                    {
                      synchronized (history) {
                        int index = indexOf(id);
                        Uri uri = uriFor(id);
                        if (op.equals("open")) {
                          screen.onScreen(key, op, uri);
                          return;
                        }
                        if (op.equals("delete")) {
                          if (DocumentsContract.isDocumentUri(screen, uri))
                            DocumentsContract.deleteDocument(screen.getContentResolver(), uri);
                          else screen.getContentResolver().delete(uri, null, null);
                        }
                        history.remove(index);
                        result = save();
                      }
                      break;
                    }
                  case "clear":
                    synchronized (history) {
                      while (history.length() > 0) history.remove(0);
                      result = save();
                    }
                    break;
                  case "history":
                    result = history;
                    break;
                  default:
                    throw new IllegalArgumentException();
                }
                synchronized (history) {
                  screen.post(key, null, result, null);
                }
              } catch (Exception error) {
                if ("download".equals(op) && paused.remove(id)) {
                  screen.post(key, null, null, null);
                  return;
                }
                String message =
                    switch (op) {
                      case "init" -> "Engine startup failed. Check free storage and reopen Fetch.";
                      case "resolve", "download" -> Support.failure(error);
                      case "installApp" -> "APK check failed. Use the release page in Settings.";
                      default -> "Could not complete this action.";
                    };
                screen.post(key, null, null, message);
              } finally {
                gateLock.unlock();
              }
            });
  }

  private int indexOf(String id) throws Exception {
    for (int i = 0; i < history.length(); i++)
      if (history.getJSONObject(i).getString("id").equals(id)) return i;
    throw new IOException();
  }

  private JSONArray save() {
    prefs.edit().putString("history", history.toString()).apply();
    return history;
  }

  static String url(String input) {
    URI uri = URI.create(input);
    if (input.length() > 8192
        || uri.getHost() == null
        || uri.getUserInfo() != null
        || !("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme())))
      throw new IllegalArgumentException();
    return uri.toASCIIString();
  }

  private YoutubeDLRequest request(String link) {
    return new YoutubeDLRequest(url(link))
        .addOption("--ignore-config")
        .addOption("--no-plugin-dirs")
        .addOption("--socket-timeout", 25)
        .addCommands(Collections.singletonList("--"));
  }

  private JSONArray resolve(String link) throws Exception {
    YoutubeDLRequest request =
        request(link)
            .addOption("--flat-playlist")
            .addOption("--playlist-end", 501)
            .addOption("--dump-single-json");
    JSONObject info = new JSONObject(dl.execute(request).getOut());
    JSONArray entries = info.optJSONArray("entries"), result = new JSONArray();
    boolean single = entries == null;
    if (single) entries = new JSONArray().put(info);
    if (entries.length() > 500) throw new IOException("500 items");
    for (int i = 0; i < entries.length(); i++) {
      JSONObject entry = entries.optJSONObject(i);
      if (entry == null) continue;
      try {
        String address = single ? link : entry.optString("webpage_url", entry.optString("url"));

        result.put(Support.preview(info, entry, i, url(address)));
      } catch (IllegalArgumentException ignored) {
      }
    }
    if (result.length() == 0) throw new IOException();
    return result;
  }

  private Object download(String id, JSONObject args) throws Exception {
    if (!id.matches("[0-9a-f-]{36}")) throw new IllegalArgumentException();
    if (paused.remove(id)) return null;
    String format = args.getString("format");
    if (!format.matches("best|audio|[1-9][0-9]{1,3}p")) throw new IllegalArgumentException();
    if (args.optLong("bytes") * 1.2 > Support.free(screen)) throw new IOException("Out of space");
    File work = new File(screen.getCacheDir(), "task-" + id);
    work.mkdirs();
    jobs.put(id, work);
    File dir = jobs.get(id);
    YoutubeDLRequest r =
        request(args.getString("url"))
            .addOption("--no-playlist")
            .addOption("--newline")
            .addOption("--no-overwrites")
            .addOption("--windows-filenames")
            .addOption("--progress-delta", "0.5")
            .addOption("--progress")
            .addOption("--no-simulate")
            .addOption("--print", "after_move:FETCH_FILE:%(filepath)j")
            .addOption("--paths", dir.getAbsolutePath())
            .addOption("--output", "%(title).115B [%(id).32B] [" + format + "].%(ext)s");
    Support.options(r, format, args);
    running.add(id);
    active.compareAndSet(null, id);
    try {
      screen.foreground();
      YoutubeDLResponse response =
          dl.execute(
              r,
              id,
              (pct, eta, line) -> {
                if (line.startsWith("[download]")) {
                  try {
                    String speed =
                        line.contains(" at ")
                            ? line.split(" at ", 2)[1].split(" ETA ", 2)[0].trim()
                            : "";
                    JSONObject value =
                        new JSONObject()
                            .put("id", id)
                            .put("percent", Math.max(0, pct))
                            .put("speed", speed)
                            .put("eta", eta > 0 ? eta + "s" : "");
                    screen.post(0, "progress", value, null);
                    if (id.equals(active.get()))
                      screen
                          .getSystemService(NotificationManager.class)
                          .notify(
                              1,
                              TransferService.status(
                                  screen,
                                  (int) (float) pct + "% · " + speed,
                                  (int) (float) pct,
                                  false));
                  } catch (JSONException ignored) {
                  }
                }
                return Unit.INSTANCE;
              });
      if (paused.remove(id)) return null;
      File media = null;
      for (String line : response.getOut().split("\\r?\\n"))
        if (line.startsWith("FETCH_FILE:"))
          media = new File(new JSONTokener(line.substring(11)).nextValue().toString());
      if (media == null) throw new IOException();
      Uri uri = export(dir, media, args);
      String warning = "";
      for (File sub : Objects.requireNonNull(dir.listFiles())) {
        if (sub.getName().matches(".*\\.(srt|vtt|ttml|ass|webp|png|jpg)$")) {
          try {
            export(dir, sub, args);
          } catch (IOException e) {
            warning = "Media saved. Could not export subtitles.";
          }
        }
      }
      if (args.optBoolean("private")) {
        removeTemp(id);
        return new JSONObject().put("saved", true).put("warning", warning);
      }
      String sha = "";
      if (args.optBoolean("verify"))
        try {
          sha = hash(uri);
        } catch (Exception e) {
          warning = "Saved. Unable to verify this destination.";
        }
      JSONObject entry =
          new JSONObject()
              .put("sha256", sha)
              .put("key", args.optString("key"))
              .put(
                  "image",
                  args.optString("image").startsWith("https://i.ytimg.com/vi")
                      ? args.optString("image").split("\\?")[0]
                      : "")
              .put("id", id)
              .put("uri", uri.toString())
              .put("name", media.getName())
              .put("format", format)
              .put("title", args.getString("title"))
              .put("timestamp", System.currentTimeMillis());
      synchronized (history) {
        for (int i = Math.min(499, history.length()); i > 0; i--)
          history.put(i, history.get(i - 1));
        history.put(0, entry);
        save();
      }
      removeTemp(id);
      return new JSONObject().put("saved", true).put("warning", warning);
    } finally {
      running.remove(id);
      active.compareAndSet(id, running.stream().findFirst().orElse(null));
      if (running.isEmpty())
        new android.os.Handler(android.os.Looper.getMainLooper())
            .postDelayed(
                () -> {
                  if (running.isEmpty() && !screen.isDestroyed())
                    screen.stopService(new Intent(screen, TransferService.class));
                },
                4000);
    }
  }

  Uri uriFor(String id) throws Exception {
    Uri uri = Uri.parse(history.getJSONObject(indexOf(id)).getString("uri"));
    if (!"content".equals(uri.getScheme())) throw new IOException();
    return uri;
  }

  private String hash(Uri uri) throws Exception {
    java.security.MessageDigest sha = java.security.MessageDigest.getInstance("SHA-256");
    try (InputStream in = screen.getContentResolver().openInputStream(uri)) {
      byte[] b = new byte[65536];
      for (int n; (n = in.read(b)) != -1; ) sha.update(b, 0, n);
    }
    return Updates.hex(sha.digest());
  }

  private void clean(int days) {
    File[] list = screen.getCacheDir().listFiles();
    if (list == null) return;
    for (File f : list)
      if (f.isDirectory()
          && !jobs.containsValue(f)
          && f.getName().matches("(task|media)-[a-zA-Z0-9-]+")
          && f.lastModified() < System.currentTimeMillis() - days * 86400000L) {
        File[] children = f.listFiles();
        if (children != null) for (File x : children) x.delete();
        f.delete();
      }
  }

  Uri export(File dir, File file, JSONObject args) throws IOException {
    if (!dir.getCanonicalFile().equals(file.getCanonicalFile().getParentFile())
        || !Files.isRegularFile(file.toPath(), LinkOption.NOFOLLOW_LINKS)) throw new IOException();
    String name = file.getName();
    String group = args.optBoolean("group") ? Support.safe(args.optString("playlist")) : "";
    String custom = Support.safe(args.optString("filename"));
    if (!custom.isEmpty() && name.lastIndexOf('.') > 0)
      name = custom + name.substring(name.lastIndexOf('.'));
    if (args.optBoolean("number") && !args.optString("playlist").isEmpty())
      name = String.format(Locale.ROOT, "%03d - ", args.optInt("position", 1)) + name;
    String mime =
        MimeTypeMap.getSingleton()
            .getMimeTypeFromExtension(
                name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT));
    ContentResolver resolver = screen.getContentResolver();
    String tree = screen.getPreferences(0).getString("folder", null);
    if (tree != null) {
      Uri root = Uri.parse(tree);
      Uri parent =
          DocumentsContract.buildDocumentUriUsingTree(
              root, DocumentsContract.getTreeDocumentId(root));
      if (!group.isEmpty()) {
        String key = "group:" + tree + ":" + group;
        String cached = prefs.getString(key, null);
        if (cached == null) {
          parent =
              DocumentsContract.createDocument(
                  resolver, parent, DocumentsContract.Document.MIME_TYPE_DIR, group);
          if (parent == null) throw new IOException("folder");
          prefs.edit().putString(key, parent.toString()).apply();
        } else parent = Uri.parse(cached);
      }
      Uri dest =
          DocumentsContract.createDocument(
              resolver, parent, mime == null ? "application/octet-stream" : mime, name);
      if (dest == null) throw new IOException("folder");
      try (OutputStream out = resolver.openOutputStream(dest)) {
        if (out == null) throw new IOException("folder");
        Files.copy(file.toPath(), out);
      } catch (Exception e) {
        DocumentsContract.deleteDocument(resolver, dest);
        throw new IOException("folder", e);
      }
      return dest;
    }
    ContentValues values = new ContentValues();
    values.put(MediaStore.Downloads.DISPLAY_NAME, name);
    values.put(MediaStore.Downloads.MIME_TYPE, mime == null ? "application/octet-stream" : mime);
    values.put(
        MediaStore.Downloads.RELATIVE_PATH,
        Environment.DIRECTORY_DOWNLOADS + "/Fetch" + (group.isEmpty() ? "" : "/" + group));
    values.put(MediaStore.Downloads.IS_PENDING, 1);
    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
    if (uri == null) throw new IOException();
    try {
      try (OutputStream out = resolver.openOutputStream(uri)) {
        if (out == null) throw new IOException();
        Files.copy(file.toPath(), out);
      }
      values.clear();
      values.put(MediaStore.Downloads.IS_PENDING, 0);
      if (resolver.update(uri, values, null, null) != 1) throw new IOException();
      return uri;
    } catch (IOException | RuntimeException error) {
      resolver.delete(uri, null, null);
      throw new IOException(error);
    }
  }

  private void removeTemp(String id) {
    paused.remove(id);
    File dir = jobs.remove(id);
    if (dir == null && id.matches("[0-9a-f-]{36}"))
      dir = new File(screen.getCacheDir(), "task-" + id);
    if (dir == null) return;
    File[] files = dir.listFiles();
    if (files != null) for (File file : files) file.delete();
    dir.delete();
  }

  void close() {
    for (String id : running) interrupts.execute(() -> dl.destroyProcessById(id));
    workers.shutdownNow();
    interrupts.shutdown();
    queue.shutdownNow();
    screen.stopService(new Intent(screen, TransferService.class));
  }
}
