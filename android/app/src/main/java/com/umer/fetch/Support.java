package com.umer.fetch;

import android.content.*;
import android.net.*;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import java.io.*;
import java.util.*;
import org.json.*;

final class Support {
  static String safe(String input) {
    String s = input.trim().replaceAll("[^\\p{L}\\p{N} _-]", "_");
    return s.substring(0, Math.min(70, s.length()));
  }

  static JSONObject preview(JSONObject info, JSONObject item, int i, String link) throws Exception {
    String title = item.optString("title", "Video");
    JSONObject row =
        new JSONObject()
            .put("title", title.substring(0, Math.min(250, title.length())))
            .put("url", link)
            .put(
                "key",
                item.optString("extractor_key", item.optString("ie_key", "video"))
                    + ":"
                    + item.optString("id"))
            .put("duration", item.optDouble("duration", 0))
            .put("by", item.optString("uploader", item.optString("channel")))
            .put("image", item.optString("thumbnail"))
            .put("bytes", item.optLong("filesize", item.optLong("filesize_approx")))
            .put("position", item.optInt("playlist_index", i + 1))
            .put("playlist", info.has("entries") ? info.optString("title", "Playlist") : "");
    JSONArray pictures = item.optJSONArray("thumbnails");
    if (row.optString("image").isEmpty() && pictures != null && pictures.length() > 0)
      row.put("image", pictures.optJSONObject(pictures.length() - 1).optString("url"));
    JSONArray formats = item.optJSONArray("formats");
    JSONObject sizes = new JSONObject();
    Set<String> audio = new LinkedHashSet<>(), subs = new LinkedHashSet<>();
    long track = 0;
    if (formats != null)
      for (int k = 0; k < formats.length(); k++) {
        JSONObject f = formats.getJSONObject(k);
        String lang = f.optString("language");
        long bytes =
            f.optLong(
                "filesize",
                f.optLong(
                    "filesize_approx",
                    (long) (f.optDouble("tbr", 0) * 125 * row.optDouble("duration", 0))));
        if (lang.matches("[a-zA-Z-]{2,20}") && !lang.equals("null")) audio.add(lang);
        if (f.optString("vcodec").equals("none")) track = Math.max(track, bytes);
        else if (f.optInt("height") > 0) {
          String h = String.valueOf(f.optInt("height"));
          sizes.put(h, Math.max(bytes, sizes.optLong(h)));
        }
      }
    if (track > 0) {
      for (Iterator<String> it = sizes.keys(); it.hasNext(); ) {
        String h = it.next();
        if (sizes.optLong(h) > 0) sizes.put(h, sizes.optLong(h) + track);
      }
      sizes.put("audio", track);
    }
    for (String key : new String[] {"subtitles", "automatic_captions"}) {
      JSONObject s = item.optJSONObject(key);
      if (s != null) for (Iterator<String> it = s.keys(); it.hasNext(); ) subs.add(it.next());
    }
    JSONArray chapters = item.optJSONArray("chapters"), out = new JSONArray();
    if (chapters != null)
      for (int k = 0; k < Math.min(500, chapters.length()); k++) {
        JSONObject c = chapters.getJSONObject(k);
        out.put(
            new JSONArray()
                .put(c.optString("title"))
                .put(c.optInt("start_time"))
                .put(c.optInt("end_time")));
      }
    return row.put("sizes", sizes)
        .put("audio", new JSONArray(audio))
        .put("subs", new JSONArray(subs))
        .put("chapters", out);
  }

  static void options(YoutubeDLRequest r, String format, JSONObject a) {
    String lang = a.optString("language"),
        sub = a.optString("subLang"),
        container = a.optString("container");
    String filter = lang.matches("[\\w-]{2,30}") ? "[language=" + lang + "]" : "";
    String v =
        switch (a.optString("codec")) {
          case "h264" -> "[vcodec^=avc1]";
          case "h265" -> "[vcodec^=hev1]";
          case "vp9" -> "[vcodec^=vp]";
          case "av1" -> "[vcodec^=av01]";
          default -> "";
        };
    if (format.equals("audio")) {
      r.addOption("-f", "ba" + filter + "/b" + filter)
          .addOption("-x")
          .addOption(
              "--audio-format", container.matches("mp3|m4a|flac|opus|wav") ? container : "mp3");
    } else {
      String h = format.equals("best") ? "" : "[height<=" + format.replace("p", "") + "]";
      r.addOption("-f", "bv" + h + v + "+ba" + filter + "/b" + h + v + filter);
      if (container.matches("mp4|mkv|webm"))
        r.addOption("--merge-output-format", container).addOption("--remux-video", container);
    }
    if (a.optBoolean("subtitles")) {
      if (!sub.matches("[\\w-]{2,30}")) sub = "en";
      r.addOption("--write-subs")
          .addOption("--write-auto-subs")
          .addOption("--sub-langs", sub + ".*," + sub)
          .addOption("--convert-subs", "srt");
      if (a.optBoolean("embed") && !format.equals("audio")) r.addOption("--embed-subs");
    }
    if (a.optString("thumbnail").matches("jpg|png"))
      r.addOption("--write-thumbnail").addOption("--convert-thumbnails", a.optString("thumbnail"));
    if (a.optInt("start") > 0 || a.optInt("end") > 0)
      r.addOption(
          "--download-sections",
          "*"
              + Math.max(0, a.optInt("start"))
              + "-"
              + (a.optInt("end") > 0 ? a.optInt("end") : "inf"));
    if (a.optInt("speed") > 0)
      r.addOption("--limit-rate", Math.min(1000000, a.optInt("speed")) + "K");
    r.addOption("--continue").addOption("--retries", 3);
  }

  static String failure(Throwable err) {
    String s = String.valueOf(err.getMessage()).toLowerCase(Locale.ROOT);
    if (s.contains("space") || s.contains("enospc")) return "Insufficient storage.";
    if (s.contains("private video") || s.contains("sign in"))
      return "Sign-in required or private video.";
    if (s.contains("requested format")) return "Requested quality is unavailable.";
    if (s.contains("429")) return "Rate limited. Try again later.";
    if (s.contains("network") || s.contains("timed out") || s.contains("resolve host"))
      return "Network interrupted.";
    if (s.contains("unsupported url")) return "Unsupported link.";
    if (s.contains("video unavailable")) return "Video removed or unavailable.";
    if (s.contains("folder")) return "Folder unavailable. Select another folder.";
    if (s.contains("500 items")) return "Playlist exceeds 500 items.";
    if (s.contains("ffmpeg")) return "FFmpeg could not process these tracks.";
    return "Download failed. Check access, the link and yt-dlp in Settings.";
  }

  static long free(MainActivity screen) {
    File dir = screen.getCacheDir();
    android.os.storage.StorageManager storage =
        screen.getSystemService(android.os.storage.StorageManager.class);
    try {
      return storage.getAllocatableBytes(storage.getUuidForPath(dir));
    } catch (Exception ignored) {
      return new android.os.StatFs(dir.getPath()).getAvailableBytes();
    }
  }

  static JSONObject policy(MainActivity screen) throws JSONException {
    ConnectivityManager cm = screen.getSystemService(ConnectivityManager.class);
    NetworkCapabilities nc = cm.getNetworkCapabilities(cm.getActiveNetwork());
    boolean wifi = nc != null && nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
    long used = android.net.TrafficStats.getUidRxBytes(android.os.Process.myUid());
    SharedPreferences prefs = screen.getPreferences(0);
    long last = prefs.getLong("lastBytes", used), date = System.currentTimeMillis() / 86400000L;
    long spent = prefs.getLong("date", 0) == date ? prefs.getLong("spent", 0) : 0;
    if (!wifi) spent += Math.max(0, used - last);
    prefs.edit().putLong("date", date).putLong("spent", spent).putLong("lastBytes", used).apply();
    return new JSONObject()
        .put("wifi", wifi)
        .put("used", spent)
        .put("online", nc != null)
        .put("free", new android.os.StatFs(screen.getCacheDir().getPath()).getAvailableBytes());
  }
}
