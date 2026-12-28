package com.umer.fetch;

import android.app.*;
import android.content.*;
import android.os.*;

public final class TransferService extends Service {
  static volatile boolean live;
  PowerManager.WakeLock wake;

  static PendingIntent button(Context ctx, String action) {
    return PendingIntent.getBroadcast(
        ctx,
        action.hashCode(),
        new Intent("com.umer.fetch.CONTROL")
            .setPackage(ctx.getPackageName())
            .putExtra("action", action),
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  static Notification status(Context ctx, String detail, int pct, boolean paused) {
    Notification.Builder b =
        new Notification.Builder(ctx, "transfers")
            .setContentTitle(paused ? "Download paused" : "Fetch is downloading")
            .setContentText(detail)
            .setOnlyAlertOnce(true)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setOngoing(!paused)
            .setContentIntent(
                PendingIntent.getActivity(
                    ctx,
                    0,
                    new Intent(ctx, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP),
                    PendingIntent.FLAG_IMMUTABLE))
            .addAction(
                new Notification.Action.Builder(
                        null, paused ? "Resume" : "Pause", button(ctx, paused ? "resume" : "pause"))
                    .build())
            .addAction(
                new Notification.Action.Builder(null, "Cancel", button(ctx, "cancel")).build());
    if (!paused) b.setProgress(100, pct, pct <= 0);
    return b.build();
  }

  @Override
  public void onCreate() {
    super.onCreate();
    getSystemService(NotificationManager.class)
        .createNotificationChannel(
            new NotificationChannel("transfers", "Downloads", NotificationManager.IMPORTANCE_LOW));
    startForeground(1, status(this, "Preparing…", 0, false));
    live = true;
    wake =
        getSystemService(PowerManager.class)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "fetch:transfer");
    wake.acquire(2 * 60 * 60 * 1000L);
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int id) {
    return START_NOT_STICKY;
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }

  @Override
  public void onDestroy() {
    live = false;
    if (wake != null && wake.isHeld()) wake.release();
    super.onDestroy();
  }

  @Override
  public void onTimeout(int startId, int type) {
    sendBroadcast(
        new Intent("com.umer.fetch.CONTROL")
            .setPackage(getPackageName())
            .putExtra("action", "pause"));
    stopSelf();
  }
}
