package com.umer.fetch;

import android.content.Context;
import com.yausername.youtubedl_android.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import org.json.*;

final class Updates {
    private static final String ENGINE = "yt-dlp/yt-dlp";
    private final Context context;
    private final YoutubeDL dl = YoutubeDL.getInstance();
    Updates(Context context) { this.context = context; }

    static boolean newer(String tag, String installed) {
        if (!tag.matches("v?\\d{1,6}(\\.\\d{1,6}){2,3}") || !installed.matches("v?\\d{1,6}(\\.\\d{1,6}){2,3}"))
            throw new IllegalArgumentException();
        String[] a = tag.replace("v","").split("\\."), b = installed.replace("v","").split("\\.");
        for (int i=0; i<4; i++) {
            int diff = (i<a.length ? Integer.parseInt(a[i]):0) - (i<b.length ? Integer.parseInt(b[i]):0);
            if (diff != 0) return diff > 0;
        }
        return false;
    }
    String version() throws Exception {
        String version = dl.execute(new YoutubeDLRequest(Collections.emptyList()).addOption("--version")).getOut().trim();
        newer(version,version);
        return version;
    }
    private static void read(String url, OutputStream out, long limit, MessageDigest hash) throws Exception {
        HttpURLConnection conn = (HttpURLConnection)new URL(url).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        conn.setRequestProperty("User-Agent","Fetch-Android");
        try (InputStream stream = conn.getInputStream()) {
            if (!conn.getURL().getProtocol().equals("https") || conn.getResponseCode()!=200) throw new IOException();
            byte[] buf = new byte[32768];
            for (int n; (n=stream.read(buf))!=-1;) {
                if ((limit-=n)<0) throw new IOException();
                out.write(buf,0,n);
                if (hash!=null) hash.update(buf,0,n);
            }
        } finally { conn.disconnect(); }
    }
    static JSONObject latest(boolean engine) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        read("https://api.github.com/repos/"+(engine ? ENGINE : "SMPanther/Fetch-video-downloader")+"/releases/latest",buf,2000000,null);
        return new JSONObject(new String(buf.toByteArray(), StandardCharsets.UTF_8));
    }
    void install(JSONObject release) throws Exception {
        JSONArray assets = release.getJSONArray("assets");
        JSONObject asset = null;
        for (int i=0;i<assets.length();i++) {
            if ("yt-dlp".equals(assets.getJSONObject(i).getString("name"))) asset=assets.getJSONObject(i);
        }
        if (asset==null) throw new IOException();
        String url = asset.getString("browser_download_url");
        String tag = release.getString("tag_name");
        if (!url.equals("https://github.com/"+ENGINE+"/releases/download/"+tag+"/yt-dlp")) throw new IOException();
        File dir = new File(context.getNoBackupFilesDir(),YoutubeDL.baseName+"/"+YoutubeDL.ytdlpDirName);
        File current = new File(dir,YoutubeDL.ytdlpBin);
        Path file = current.toPath(), tmp = Files.createTempFile(dir.toPath(),"release-", ".tmp");
        Path backup = dir.toPath().resolve("previous");
        try {
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            try (OutputStream out = Files.newOutputStream(tmp)) { read(url,out,16000000,sha); }
            StringBuilder hex = new StringBuilder("sha256:");
            for (byte b : sha.digest()) hex.append(String.format(Locale.ROOT,"%02x",b & 255));
            if (!hex.toString().equals(asset.getString("digest")) || Files.size(tmp)!=asset.getLong("size")) throw new IOException();
            Files.copy(file,backup,StandardCopyOption.REPLACE_EXISTING);
            Files.move(tmp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
            try {
                if (!tag.equals(version())) throw new IOException();
            } catch (Exception error) {
                Files.move(backup,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
                throw error;
            }
            Files.deleteIfExists(backup);
        } finally { Files.deleteIfExists(tmp); }
    }
}
