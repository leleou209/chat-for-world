package com.chatforworld.mobile;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

/**
 * 轻量前台保活服务：
 * 1. 提升进程优先级，避免退到后台或息屏后被 Android Cached Apps Freezer 瞬间冻结。
 * 2. 通过原生主线程 Handler 每 22 秒触发一次 MainActivity.onKeepAliveTick()：
 *    优先直接驱动原生 Java TLS/WebSocket 通道发送心跳（即使息屏或 WebView 挂起也持续保活），
 *    随后辅助唤醒 WebView 进行上层状态检查，绕过 Chromium 后台定时器节流。
 * 3. 用户从最近任务主动划掉应用时在 onTaskRemoved 中体面退出，不流氓驻留。
 */
public final class KeepAliveService extends Service {
    public static final String CHANNEL_KEEPALIVE = "cfw_keepalive_v1";
    public static final int FOREGROUND_NOTIFY_ID = 1001;
    private static final String ACTION_START = "com.chatforworld.mobile.action.KEEPALIVE_START";
    private static final String ACTION_UPDATE = "com.chatforworld.mobile.action.KEEPALIVE_UPDATE";
    private static final String ACTION_STOP = "com.chatforworld.mobile.action.KEEPALIVE_STOP";
    private static final String EXTRA_TITLE = "title";
    private static final String EXTRA_SUBTITLE = "subtitle";
    private static final long TICK_INTERVAL_MS = 22_000L;
    private static final long BG_ALARM_INTERVAL_MS = 30_000L;
    private static final int ALARM_REQ_CODE = 1099;

    private static volatile boolean running = false;
    private static volatile String pendingTitle = null;
    private static volatile String pendingSubtitle = null;
    private Handler handler;
    private PowerManager.WakeLock tickWakeLock;
    private String currentTitle = "chat for world";
    private String currentSubtitle = "后台加密通道运行中 · 点击返回";

    private final Runnable heartbeatTask = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            try {
                if (!MainActivity.isCurrentlyInForeground()) {
                    acquireShortWakeLock();
                    MainActivity.onKeepAliveTick();
                }
            } catch (Exception error) {
                Log.w("CfwKeepAlive", "heartbeat tick failed: " + error.getMessage());
            }
            if (running && handler != null) {
                handler.postDelayed(this, TICK_INTERVAL_MS);
            }
        }
    };

    public static boolean isRunning() {
        return running;
    }

    public static void start(Context context, String title, String subtitle) {
        if (context == null) return;
        Context app = context.getApplicationContext();
        Intent intent = new Intent(app, KeepAliveService.class);
        intent.setAction(ACTION_START);
        if (title != null) intent.putExtra(EXTRA_TITLE, title);
        if (subtitle != null) intent.putExtra(EXTRA_SUBTITLE, subtitle);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                app.startForegroundService(intent);
            } else {
                app.startService(intent);
            }
        } catch (Exception error) {
            Log.w("CfwKeepAlive", "startForegroundService failed: " + error.getMessage());
        }
    }

    public static void update(Context context, String title, String subtitle) {
        if (title != null && !title.isEmpty()) pendingTitle = title;
        if (subtitle != null && !subtitle.isEmpty()) pendingSubtitle = subtitle;
        if (context == null || !running) return;
        Context app = context.getApplicationContext();
        Intent intent = new Intent(app, KeepAliveService.class);
        intent.setAction(ACTION_UPDATE);
        if (title != null) intent.putExtra(EXTRA_TITLE, title);
        if (subtitle != null) intent.putExtra(EXTRA_SUBTITLE, subtitle);
        try {
            app.startService(intent);
        } catch (Exception ignored) {}
    }

    public static void stop(Context context) {
        if (context == null) return;
        running = false;
        cancelBackgroundAlarm(context);
        Context app = context.getApplicationContext();
        try {
            app.stopService(new Intent(app, KeepAliveService.class));
        } catch (Exception ignored) {}
    }

    private static PendingIntent buildAlarmPendingIntent(Context context, boolean create) {
        Context app = context.getApplicationContext();
        Intent intent = new Intent(app, KeepAliveAlarmReceiver.class);
        intent.setAction(KeepAliveAlarmReceiver.ACTION_ALARM_TICK);
        int flags = (create ? PendingIntent.FLAG_UPDATE_CURRENT : PendingIntent.FLAG_NO_CREATE)
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getBroadcast(app, ALARM_REQ_CODE, intent, flags);
    }

    public static void scheduleBackgroundAlarm(Context context) {
        if (context == null || !running || MainActivity.isCurrentlyInForeground()) return;
        try {
            AlarmManager am = (AlarmManager) context.getApplicationContext().getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            PendingIntent pi = buildAlarmPendingIntent(context, true);
            long triggerAt = SystemClock.elapsedRealtime() + BG_ALARM_INTERVAL_MS;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (am.canScheduleExactAlarms()) {
                    am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                } else {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
            } else {
                am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
            }
        } catch (Exception error) {
            Log.w("CfwKeepAlive", "scheduleBackgroundAlarm failed: " + error.getMessage());
        }
    }

    public static void cancelBackgroundAlarm(Context context) {
        if (context == null) return;
        try {
            AlarmManager am = (AlarmManager) context.getApplicationContext().getSystemService(Context.ALARM_SERVICE);
            PendingIntent pi = buildAlarmPendingIntent(context, false);
            if (am != null && pi != null) {
                am.cancel(pi);
                pi.cancel();
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        handler = new Handler(Looper.getMainLooper());
        ensureChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopSelfClean();
            return START_NOT_STICKY;
        }
        if (intent != null) {
            String t = intent.getStringExtra(EXTRA_TITLE);
            String s = intent.getStringExtra(EXTRA_SUBTITLE);
            if (t != null && !t.isEmpty()) currentTitle = t;
            if (s != null && !s.isEmpty()) currentSubtitle = s;
        }
        if (ACTION_START.equals(action)) {
            if (pendingTitle != null && !pendingTitle.isEmpty()) currentTitle = pendingTitle;
            if (pendingSubtitle != null && !pendingSubtitle.isEmpty()) currentSubtitle = pendingSubtitle;
        }
        Notification notif = buildNotification(currentTitle, currentSubtitle);
        if (!running) {
            running = true;
            startForegroundCompat(notif);
            if (handler != null) {
                handler.removeCallbacks(heartbeatTask);
                handler.postDelayed(heartbeatTask, TICK_INTERVAL_MS);
            }
            if (!MainActivity.isCurrentlyInForeground()) {
                scheduleBackgroundAlarm(this);
            }
        } else {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                try { nm.notify(FOREGROUND_NOTIFY_ID, notif); } catch (Exception ignored) {}
            }
            if (ACTION_START.equals(action)) {
                if (handler != null) {
                    handler.removeCallbacks(heartbeatTask);
                    handler.postDelayed(heartbeatTask, TICK_INTERVAL_MS);
                }
                if (!MainActivity.isCurrentlyInForeground()) {
                    scheduleBackgroundAlarm(this);
                }
            }
        }
        return START_STICKY;
    }

    private void startForegroundCompat(Notification notif) {
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                try {
                    startForeground(FOREGROUND_NOTIFY_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
                    return;
                } catch (Exception fallbackErr) {
                    startForeground(FOREGROUND_NOTIFY_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                    return;
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(FOREGROUND_NOTIFY_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                return;
            }
            startForeground(FOREGROUND_NOTIFY_ID, notif);
        } catch (Exception error) {
            Log.w("CfwKeepAlive", "startForegroundCompat failed: " + error.getMessage());
            running = false;
            stopSelf();
        }
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_KEEPALIVE,
                        "后台连接保活",
                        NotificationManager.IMPORTANCE_LOW
                );
                ch.setDescription("保持端到端加密消息与通话实时在线");
                ch.setShowBadge(false);
                ch.enableVibration(false);
                ch.setSound(null, null);
                ch.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private Notification buildNotification(String title, String subtitle) {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(this, 1001, launch, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_KEEPALIVE)
                : new Notification.Builder(this);
        builder.setSmallIcon(R.drawable.ic_stat_cfw)
                .setColor(0xFF11A8E8)
                .setContentTitle(title)
                .setContentText(subtitle)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setCategory(Notification.CATEGORY_SERVICE)
                .setContentIntent(pi);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return builder.build();
    }

    private void acquireShortWakeLock() {
        try {
            if (tickWakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    tickWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cfw:heartbeat");
                    tickWakeLock.setReferenceCounted(false);
                }
            }
            if (tickWakeLock != null) {
                tickWakeLock.acquire(6000L);
            }
        } catch (Exception ignored) {}
    }

    private void releaseWakeLock() {
        try {
            if (tickWakeLock != null && tickWakeLock.isHeld()) {
                tickWakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    private void stopSelfClean() {
        running = false;
        if (handler != null) handler.removeCallbacks(heartbeatTask);
        cancelBackgroundAlarm(this);
        releaseWakeLock();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Exception ignored) {}
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // 用户在最近任务中主动划掉卡片时体面关闭保活服务
        stopSelfClean();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        if (handler != null) handler.removeCallbacks(heartbeatTask);
        releaseWakeLock();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
