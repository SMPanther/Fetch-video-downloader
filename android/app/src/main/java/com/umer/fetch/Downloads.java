package com.umer.fetch;

import android.content.*;
import android.net.Uri;
import android.os.Environment;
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
import kotlin.Unit;
import org.json.*;

final class Downloads {
    private final MainActivity screen;
    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    private final ExecutorService interrupts = Executors.newSingleThreadExecutor();
    private final YoutubeDL dl = YoutubeDL.getInstance();
    private final Updates updates;
    private final SharedPreferences prefs;
    private final Map<String, File> jobs = new HashMap<>();
    private final Set<String> paused = ConcurrentHashMap.newKeySet();
    private final AtomicReference<String> active = new AtomicReference<>();
    private final JSONObject engine = new JSONObject(), app = new JSONObject();
    private final JSONArray history;
    private boolean ready;

    Downloads(MainActivity screen) {
        this.screen = screen;
        updates = new Updates(screen);
        prefs = screen.getSharedPreferences("downloads",0);
        JSONArray stored;
        try { stored = new JSONArray(prefs.getString("history","[]")); }
        catch (JSONException e) { stored = new JSONArray(); }
        history = stored;
    }
    private JSONObject settings() throws Exception {
        return new JSONObject().put("autoApp",prefs.getBoolean("autoApp",true))
            .put("autoEngine",prefs.getBoolean("autoEngine",true))
            .put("subtitlesDefault",prefs.getBoolean("subtitlesDefault",false));
    }
    private JSONObject init() throws Exception {
        if (!ready) {
            // This app overrides the library's bundled script with the verified release used on Linux.
            try (InputStream bundled=screen.getResources().openRawResource(R.raw.ytdlp)) {
                if (bundled.read()==-1) throw new IOException("Missing bundled engine");
            }
            dl.init(screen);
            FFmpeg.getInstance().init(screen);
            engine.put("version",updates.version()).put("status","Ready");
            app.put("version",BuildConfig.VERSION_NAME).put("status","Ready to check");
            ready=true;
        }
        return new JSONObject().put("mobile",true).put("folder","Downloads/Fetch")
            .put("settings",settings()).put("history",history).put("engine",engine).put("app",app)
            .put("tools",new JSONObject().put("ready",true).put("status","Included"));
    }
    private void check(boolean isEngine, boolean install) throws Exception {
        String name = isEngine ? "engine" : "app";
        JSONObject state = isEngine ? engine : app;
        screen.post(0,name,state.put("busy",true).put("status","Checking…"),null);
        try {
            JSONObject latest = Updates.latest(isEngine);
            String tag = latest.getString("tag_name");
            state.remove("action");
            state.remove("available");
            if (!Updates.newer(tag,state.getString("version"))) state.put("status","Up to date");
            else if (isEngine && install) {
                screen.post(0,name,state.put("status","Updating…"),null);
                updates.install(latest);
                state.put("version",tag).put("status","Updated successfully");
            } else {
                state.put("status","Version "+tag+" available");
                if (isEngine) state.put("available",tag);
                else state.put("action","View release");
            }
        } catch (Exception e) { state.put("status","Check or update failed. Try again later."); }
        finally { screen.post(0,name,state.put("busy",false),null); }
    }
    void dispatch(int key, String op, JSONObject args) {
        String id = args.optString("id");
        if ("paste".equals(op) || "installApp".equals(op)) { screen.onScreen(key,op,null); return; }
        if (active.get()!=null && (op.equals("checkApp") || op.equals("checkEngine"))) {
            screen.post(key,null,null,"Finish the current download before checking for updates.");
            return;
        }
        if ("stop".equals(op)) {
            if (id.matches("[a-f0-9-]{36}")) {
                paused.add(id);
                interrupts.execute(() -> {
                    for (int n=0; n<20 && id.equals(active.get()) && paused.contains(id); n++) {
                        try {
                            if (dl.destroyProcessById(id)) break;
                            Thread.sleep(100);
                        } catch (Exception e) { break; }
                    }
                });
            }
            screen.post(key,null,null,null);
            return;
        }
        queue.execute(() -> {
            try {
                Object result = null;
                switch (op) {
                    case "init": result=init(); break;
                    case "settings":
                        SharedPreferences.Editor edit = prefs.edit();
                        for (String field:new String[]{"autoApp","autoEngine","subtitlesDefault"})
                            if (args.has(field)) edit.putBoolean(field,args.getBoolean(field));
                        edit.apply();
                        result=settings();
                        break;
                    case "checkApp": check(false,false); break;
                    case "checkEngine": check(true,args.optBoolean("install")); break;
                    case "resolve": result=resolve(args.getString("url")); break;
                    case "download": result=download(id,args); break;
                    case "discard": removeTemp(id); break;
                    case "open": case "delete": case "remove": {
                        int index = indexOf(id);
                        Uri uri = Uri.parse(history.getJSONObject(index).getString("uri"));
                        if (!uri.toString().startsWith(MediaStore.Downloads.EXTERNAL_CONTENT_URI+"/")
                            && !uri.toString().startsWith(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)+"/"))
                            throw new IOException();
                        if (op.equals("open")) { screen.onScreen(key,op,uri); return; }
                        if (op.equals("delete")) screen.getContentResolver().delete(uri,null,null);
                        history.remove(index);
                        result=save();
                        break;
                    }
                    case "clear": while (history.length()>0) history.remove(0); result=save(); break;
                    case "history": result=history; break;
                    default: throw new IllegalArgumentException();
                }
                screen.post(key,null,result,null);
            } catch (Exception error) {
                if ("download".equals(op) && paused.remove(id)) { screen.post(key,null,null,null); return; }
                String message = switch (op) {
                    case "init" -> "Engine startup failed. Check free storage and reopen Fetch.";
                    case "resolve" -> "Check the link and connection. Playlists can have up to 500 items.";
                    case "download" -> "Download failed. Check storage, quality and access, then retry.";
                    default -> "Could not complete this action.";
                };
                screen.post(key,null,null,message);
            }
        });
    }
    private int indexOf(String id) throws Exception {
        for (int i=0;i<history.length();i++) if (history.getJSONObject(i).getString("id").equals(id)) return i;
        throw new IOException();
    }
    private JSONArray save() {
        prefs.edit().putString("history",history.toString()).apply();
        return history;
    }
    static String url(String input) {
        URI uri = URI.create(input);
        if (input.length()>8192 || uri.getHost()==null || uri.getUserInfo()!=null ||
            !("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme()))) throw new IllegalArgumentException();
        return uri.toASCIIString();
    }
    private YoutubeDLRequest request(String link) {
        return new YoutubeDLRequest(url(link)).addOption("--ignore-config").addOption("--no-plugin-dirs")
            .addOption("--socket-timeout",25).addCommands(Collections.singletonList("--"));
    }
    private JSONArray resolve(String link) throws Exception {
        YoutubeDLRequest request = request(link).addOption("--flat-playlist").addOption("--playlist-end",501)
            .addOption("--dump-single-json");
        JSONObject info = new JSONObject(dl.execute(request).getOut());
        JSONArray entries = info.optJSONArray("entries"), result = new JSONArray();
        boolean single = entries==null;
        if (single) entries=new JSONArray().put(info);
        if (entries.length()>500) throw new IOException();
        for (int i=0;i<entries.length();i++) {
            JSONObject entry=entries.optJSONObject(i);
            if (entry==null) continue;
            try {
                String address = single ? link : entry.optString("webpage_url",entry.optString("url"));
                String title = entry.optString("title","Video");
                result.put(new JSONObject().put("url",url(address)).put("title",title.substring(0,Math.min(250,title.length()))));
            } catch (IllegalArgumentException ignored) {}
        }
        if (result.length()==0) throw new IOException();
        return result;
    }
    private Object download(String id, JSONObject args) throws Exception {
        if (!id.matches("[0-9a-f-]{36}")) throw new IllegalArgumentException();
        if (paused.remove(id)) return null;
        String format=args.getString("format");
        if (!Arrays.asList("best","1080p","720p","480p","audio").contains(format)) throw new IllegalArgumentException();
        if (!jobs.containsKey(id)) jobs.put(id,Files.createTempDirectory(screen.getCacheDir().toPath(),"task-").toFile());
        File dir=jobs.get(id);
        YoutubeDLRequest r=request(args.getString("url"))
            .addOption("--no-playlist").addOption("--newline").addOption("--no-overwrites")
            .addOption("--windows-filenames").addOption("--progress-delta","0.5")
            .addOption("--progress").addOption("--no-simulate")
            .addOption("--print","after_move:FETCH_FILE:%(filepath)j")
            .addOption("--paths",dir.getAbsolutePath())
            .addOption("--output","%(title).115B [%(id).32B] ["+format+"].%(ext)s");
        if ("audio".equals(format)) r.addOption("-x").addOption("--audio-format","mp3");
        else {
            String cap = "best".equals(format) ? "" : "[height<="+format.replace("p","")+"]";
            r.addOption("-f","bv"+cap+"+ba/b"+cap);
        }
        if (args.optBoolean("subtitles")) r.addOption("--write-subs").addOption("--write-auto-subs")
            .addOption("--sub-langs","en.*,en").addOption("--convert-subs","srt");
        active.set(id);
        try {
            screen.foreground();
            YoutubeDLResponse response = dl.execute(r,id,(pct,eta,line) -> {
                if (line.startsWith("[download]")) {
                    try {
                        String speed=line.contains(" at ") ? line.split(" at ",2)[1].split(" ETA ",2)[0].trim() : "";
                        JSONObject value=new JSONObject().put("id",id).put("percent",Math.max(0,pct))
                            .put("speed",speed).put("eta",eta>0 ? eta+"s" : "");
                        screen.post(0,"progress",value,null);
                    } catch (JSONException ignored) {}
                }
                return Unit.INSTANCE;
            });
            if (paused.remove(id)) return null;
            File media=null;
            for (String line:response.getOut().split("\\r?\\n"))
                if (line.startsWith("FETCH_FILE:")) media=new File(new JSONTokener(line.substring(11)).nextValue().toString());
            if (media==null) throw new IOException();
            Uri uri=export(dir,media);
            String warning="";
            for (File sub:Objects.requireNonNull(dir.listFiles())) {
                if (sub.getName().matches(".*\\.(srt|vtt|ttml|ass)$")) {
                    try { export(dir,sub); } catch (IOException e) { warning="Media saved. Could not export subtitles."; }
                }
            }
            JSONObject entry=new JSONObject().put("id",id).put("uri",uri.toString()).put("name",media.getName())
                .put("format",format).put("title",args.getString("title")).put("timestamp",System.currentTimeMillis());
            for (int i=Math.min(499,history.length());i>0;i--) history.put(i,history.get(i-1));
            history.put(0,entry);
            save();
            removeTemp(id);
            return new JSONObject().put("saved",true).put("warning",warning);
        } finally {
            active.set(null);
            screen.stopService(new Intent(screen,TransferService.class));
        }
    }
    private Uri export(File dir, File file) throws IOException {
        if (!dir.getCanonicalFile().equals(file.getCanonicalFile().getParentFile()) ||
            !Files.isRegularFile(file.toPath(),LinkOption.NOFOLLOW_LINKS)) throw new IOException();
        String name=file.getName();
        String mime=MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substring(name.lastIndexOf('.')+1).toLowerCase(Locale.ROOT));
        ContentResolver resolver=screen.getContentResolver();
        ContentValues values=new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME,name);
        values.put(MediaStore.Downloads.MIME_TYPE,mime==null?"application/octet-stream":mime);
        values.put(MediaStore.Downloads.RELATIVE_PATH,Environment.DIRECTORY_DOWNLOADS+"/Fetch");
        values.put(MediaStore.Downloads.IS_PENDING,1);
        Uri uri=resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,values);
        if (uri==null) throw new IOException();
        try {
            try (OutputStream out=resolver.openOutputStream(uri)) {
                if (out==null) throw new IOException();
                Files.copy(file.toPath(),out);
            }
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING,0);
            if (resolver.update(uri,values,null,null)!=1) throw new IOException();
            return uri;
        } catch (IOException | RuntimeException error) {
            resolver.delete(uri,null,null);
            throw new IOException(error);
        }
    }
    private void removeTemp(String id) {
        paused.remove(id);
        File dir=jobs.remove(id);
        if (dir==null) return;
        File[] files=dir.listFiles();
        if (files!=null) for (File file:files) file.delete();
        dir.delete();
    }
    void close() {
        String id=active.get();
        if (id!=null) interrupts.execute(() -> dl.destroyProcessById(id));
        interrupts.shutdown();
        queue.shutdownNow();
        screen.stopService(new Intent(screen,TransferService.class));
    }
}
