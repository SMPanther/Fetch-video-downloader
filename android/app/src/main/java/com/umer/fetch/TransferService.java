package com.umer.fetch;

import android.app.*;
import android.content.Intent;
import android.os.IBinder;

public final class TransferService extends Service {
    @Override public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel("transfers","Downloads",NotificationManager.IMPORTANCE_LOW));
        Notification n = new Notification.Builder(this,"transfers")
            .setContentTitle("Fetch is downloading")
            .setContentText("Tap to see progress or pause the transfer.")
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setOngoing(true)
            .setContentIntent(PendingIntent.getActivity(this,0,
                new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP),
                PendingIntent.FLAG_IMMUTABLE)).build();
        startForeground(1,n);
    }
    @Override public int onStartCommand(Intent intent,int flags,int id) { return START_NOT_STICKY; }
    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onTimeout(int startId, int type) { stopSelf(); }
}
