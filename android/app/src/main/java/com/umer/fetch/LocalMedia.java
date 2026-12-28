package com.umer.fetch;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.widget.*;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

final class LocalMedia {
  private final MainActivity screen;
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  private final ArrayList<Uri> input = new ArrayList<>();
  private JSONObject args;
  private int ticket;
  private Process process;

  LocalMedia(MainActivity screen) {
    this.screen = screen;
  }

  void pick(int key, JSONObject job) {
    if (ticket != 0) {
      screen.post(key, null, null, "A media job is already running.");
      return;
    }
    ticket = key;
    args = job;
    input.clear();
    String op = args.optString("op");
    if (!job.optString("id").isEmpty()) {
      try {
        play(screen.downloads.uriFor(job.getString("id")));
      } catch (Exception e) {
        finish(null, "Cannot open this file.");
      }
      return;
    }
    select(op.equals("merge"), false);
  }

  private void select(boolean multi, boolean sub) {
    Intent intent =
        new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multi);
    if (!sub) intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"audio/*", "video/*"});
    try {
      screen.startActivityForResult(intent, 91);
    } catch (Exception err) {
      finish(null, "No file picker available.");
    }
  }

  private void finish(Object value, String error) {
    screen.post(ticket, null, value, error);
    ticket = 0;
  }

  private void play(Uri uri) {
    VideoView player = new VideoView(screen);
    MediaController ctl = new MediaController(screen);
    player.setMediaController(ctl);
    ctl.setAnchorView(player);
    player.setVideoURI(uri);
    Dialog d = new Dialog(screen, android.R.style.Theme_Material_NoActionBar);
    d.setContentView(player);
    d.setOnDismissListener(x -> player.stopPlayback());
    d.show();
    player.start();
    finish(null, null);
  }

  void selected(int result, Intent data) {
    if (ticket == 0) return;
    if (result != Activity.RESULT_OK || data == null) {
      finish(null, null);
      return;
    }
    ClipData clip = data.getClipData();
    if (clip != null)
      for (int i = 0; i < clip.getItemCount(); i++) input.add(clip.getItemAt(i).getUri());
    else if (data.getData() != null) input.add(data.getData());
    if (input.isEmpty()) {
      finish(null, null);
      return;
    }
    if (args.optString("op").equals("play")) {
      play(input.get(0));
      return;
    }
    if (args.optString("op").equals("subtitle") && input.size() == 1) {
      select(false, true);
      return;
    }
    worker.execute(
        () -> {
          try {
            finish(new JSONObject().put("message", run()), null);
          } catch (Exception e) {
            finish(null, "Check the file types, target size and available storage.");
          }
        });
  }

  static Process start(MainActivity screen, String binary, List<String> args, File dir)
      throws IOException {
    List<String> cmd = new ArrayList<>();
    cmd.add(new File(screen.getApplicationInfo().nativeLibraryDir, binary).getAbsolutePath());
    cmd.addAll(args);
    ProcessBuilder b = new ProcessBuilder(cmd).directory(dir).redirectErrorStream(true);
    b.environment()
        .put(
            "LD_LIBRARY_PATH",
            new File(screen.getNoBackupFilesDir(), "youtubedl-android/packages/ffmpeg/usr/lib")
                .getAbsolutePath());
    return b.start();
  }

  private String execute(File dir, List<String> args, boolean probe) throws Exception {
    process = start(screen, probe ? "libffprobe.so" : "libffmpeg.so", args, dir);
    StringBuilder output = new StringBuilder();
    try (BufferedReader reader =
        new BufferedReader(new InputStreamReader(process.getInputStream()))) {
      for (String line; (line = reader.readLine()) != null; )
        if (output.length() < 16384) output.append(line).append("\n");
    }
    if (process.waitFor() != 0) throw new IOException();
    return output.toString();
  }

  private String run() throws Exception {
    File dir = Files.createTempDirectory(screen.getCacheDir().toPath(), "media-").toFile();
    try {
      StringBuilder list = new StringBuilder();
      int i = 0;
      for (Uri src : input) {
        if (!"content".equals(src.getScheme())) throw new IOException();
        String name = "input" + i++;
        try (InputStream in = screen.getContentResolver().openInputStream(src)) {
          Files.copy(in, new File(dir, name).toPath());
        }
        list.append("file ").append(name).append('\n');
      }
      String op = args.getString("op");
      String ext = args.optString("ext");
      if (!Arrays.asList("mp4", "mkv", "webm").contains(ext)) ext = "mp4";
      String probe = "";
      if (op.equals("info") || op.equals("compress")) {
        probe =
            execute(
                dir,
                Arrays.asList(
                    "-v",
                    "error",
                    "-protocol_whitelist",
                    "file,pipe",
                    "-show_entries",
                    "stream=codec_name,width,height,bit_rate,r_frame_rate:format=duration,size,bit_rate",
                    "-of",
                    "json",
                    "input0"),
                true);
        if (op.equals("info")) return probe;
      }
      List<String> c =
          new ArrayList<>(
              Arrays.asList("-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe"));
      int begin = args.optInt("start"), end = args.optInt("end");
      if (begin > 0) Collections.addAll(c, "-ss", String.valueOf(begin));
      if (op.equals("merge")) {
        if (input.size() < 2) throw new IOException();
        try (FileWriter out = new FileWriter(new File(dir, "list"))) {
          out.write(list.toString());
        }
        Collections.addAll(c, "-f", "concat", "-safe", "1", "-i", "list");
      } else Collections.addAll(c, "-i", "input0");
      if (end > begin) Collections.addAll(c, "-t", String.valueOf(end - begin));
      switch (op) {
        case "convert":
          if (ext.equals("webm")) Collections.addAll(c, "-c:v", "libvpx-vp9", "-c:a", "libopus");
          else Collections.addAll(c, "-c:v", "libx264", "-c:a", "aac");
          break;
        case "compress":
          double duration = new JSONObject(probe).getJSONObject("format").getDouble("duration");
          int rate = (int) (args.optDouble("mb", 20) * 8192 * .96 / duration - 96);
          if (rate < 50) throw new IOException();
          Collections.addAll(
              c, "-c:v", "libx264", "-b:v", rate + "k", "-c:a", "aac", "-b:a", "96k");
          ext = "mp4";
          break;
        case "frame":
          Collections.addAll(c, "-frames:v", "1");
          ext = "png";
          break;
        case "strip":
          Collections.addAll(c, "-sn", "-c", "copy");
          ext = "mkv";
          break;
        case "subtitle":
          Collections.addAll(
              c, "-i", "input1", "-map", "0:v", "-map", "0:a?", "-map", "1:0", "-c", "copy", "-c:s",
              "srt");
          ext = "mkv";
          break;
        case "repair":
          Collections.addAll(c, "-fflags", "+genpts", "-c", "copy");
          ext = "mkv";
          break;
        case "trim":
        case "merge":
          Collections.addAll(c, "-c", "copy");
          ext = "mkv";
          break;
        default:
          throw new IOException();
      }
      File output = new File(dir, "Fetch-" + op + "-" + System.currentTimeMillis() + "." + ext);
      c.add(output.getAbsolutePath());
      execute(dir, c, false);
      screen.downloads.export(dir, output, new JSONObject());
      return "Saved " + output.getName() + " in " + screen.folder();
    } finally {
      File[] files = dir.listFiles();
      if (files != null) for (File f : files) f.delete();
      dir.delete();
    }
  }

  void close() {
    if (process != null) process.destroy();
    worker.shutdownNow();
  }
}
