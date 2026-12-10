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
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import java.util.Locale;

/**
 * 类 QQ :MSF 风格的轻量前台保活宿主服务：
 * 1. 脱离 Activity 独立监听系统网络变化（ConnectivityManager.NetworkCallback），
 *    即使 MainActivity 被系统内存回收，断网/切网依然由原生层自动重连。
 * 2. 驱动 Mars 风格自适应智慧心跳（NativeTransportManager.ensureConnectedOrHeartbeat），
 *    断线时直接在原生 Java 线程拉起重连，绝不空转。
 * 3. 实时订阅原生通道状态快照，通知栏如实显示「在线 / 后台重连中 / 等待网络」，彻底消除假保活。
 * 4. WebView 冻结或渲染进程崩溃期间，收到真实加密消息时直接由原生层弹出高优先级消息通知。
 */
public final class KeepAliveService extends Service {
    public static final String CHANNEL_KEEPALIVE = "cfw_keepalive_v1";
    public static final int FOREGROUND_NOTIFY_ID = 1001;
    private static final int BG_PENDING_MSG_NOTIFY_ID = 1998;
    private static final String ACTION_START = "com.chatforworld.mobile.action.KEEPALIVE_START";
    private static final String ACTION_UPDATE = "com.chatforworld.mobile.action.KEEPALIVE_UPDATE";
    private static final String ACTION_STOP = "com.chatforworld.mobile.action.KEEPALIVE_STOP";
    private static final String EXTRA_TITLE = "title";
    private static final String EXTRA_SUBTITLE = "subtitle";
    public static final String PREFS_NAME = "cfw-native-prefs";
    public static final String PREF_KEEP_ALIVE_MODE = "keep_alive_mode";
    public static final String MODE_BALANCED = "balanced";
    public static final String MODE_AGGRESSIVE = "aggressive";

    private static final long AGGRESSIVE_TICK_INTERVAL_MS = 22_000L;
    private static final long BG_ALARM_INTERVAL_MS = 30_000L;
    private static final long BALANCED_ALARM_MIN_MS = 65_000L;
    private static final long BALANCED_ALARM_MAX_MS = 135_000L;
    private static final int ALARM_REQ_CODE = 1099;

    private static volatile boolean running = false;
    private static volatile KeepAliveService runningInstance = null;
    private static volatile String pendingTitle = null;
    private static volatile String pendingSubtitle = null;
    private static volatile long lastBgMsgNotifyAtMs = 0L;
    private static volatile int currentUnreadCount = 0;

    private Handler handler;
    private PowerManager.WakeLock tickWakeLock;
    private ConnectivityManager serviceCm;
    private ConnectivityManager.NetworkCallback serviceNetCallback;
    private String currentTitle = "Chat for World";
    private String currentSubtitle = "后台就绪 · 点击返回";
    private String lastPostedSubtitle = "";

    private final NativeTransportManager.StatusListener transportStatusListener = snapshot -> {
        if (!running || handler == null) return;
        handler.post(() -> refreshTruthfulNotification(snapshot));
    };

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
                handler.postDelayed(this, heartbeatIntervalMs());
            }
        }
    };

    public static boolean isRunning() {
        return running;
    }

    public static void setUnreadCount(Context context, int count) {
        int safe = Math.max(0, Math.min(count, 99999));
        if (currentUnreadCount == safe) return;
        currentUnreadCount = safe;
        if (!running || context == null) return;
        KeepAliveService inst = runningInstance;
        if (inst != null && inst.handler != null) {
            inst.handler.post(() -> {
                inst.lastPostedSubtitle = "";
                inst.refreshTruthfulNotification(MainActivity.getTransportManager().getStatusSnapshot());
            });
        }
    }

    public static String normalizeKeepAliveMode(String mode) {
        String raw = String.valueOf(mode == null ? "" : mode).trim().toLowerCase(Locale.US);
        return (MODE_AGGRESSIVE.equals(raw) || "high".equals(raw)) ? MODE_AGGRESSIVE : MODE_BALANCED;
    }

    public static String getKeepAliveMode(Context context) {
        if (context == null) return MODE_BALANCED;
        String mode = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(PREF_KEEP_ALIVE_MODE, MODE_BALANCED);
        return normalizeKeepAliveMode(mode);
    }

    public static boolean setKeepAliveMode(Context context, String mode) {
        if (context == null) return false;
        String raw = String.valueOf(mode == null ? "" : mode).trim().toLowerCase(Locale.US);
        if (!MODE_BALANCED.equals(raw) && !MODE_AGGRESSIVE.equals(raw) && !"high".equals(raw)) return false;
        raw = normalizeKeepAliveMode(raw);
        Context app = context.getApplicationContext();
        app.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit().putString(PREF_KEEP_ALIVE_MODE, raw).apply();
        MainActivity.getTransportManager().setAggressiveMode(MODE_AGGRESSIVE.equals(raw));
        KeepAliveService instance = runningInstance;
        if (instance != null) instance.rescheduleHeartbeat();
        if (running && !MainActivity.isCurrentlyInForeground()) {
            scheduleBackgroundAlarm(app);
        }
        return true;
    }

    private long heartbeatIntervalMs() {
        if (MODE_AGGRESSIVE.equals(getKeepAliveMode(this))) return AGGRESSIVE_TICK_INTERVAL_MS;
        long smartMs = MainActivity.getTransportManager().getRecommendedHeartbeatMs();
        return Math.max(25_000L, Math.min(120_000L, smartMs));
    }

    private void rescheduleHeartbeat() {
        if (!running || handler == null) return;
        handler.removeCallbacks(heartbeatTask);
        handler.postDelayed(heartbeatTask, heartbeatIntervalMs());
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
        KeepAliveService inst = runningInstance;
        if (inst != null && inst.handler != null) {
            inst.handler.post(() -> {
                if (title != null && !title.isEmpty()) inst.currentTitle = title;
                if (subtitle != null && !subtitle.isEmpty()) inst.currentSubtitle = subtitle;
                inst.refreshTruthfulNotification(MainActivity.getTransportManager().getStatusSnapshot());
            });
            return;
        }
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

    /** WebView 冻结/重建期间原生层收到真实加密消息时，直接通过系统通知提醒用户点击查看。 */
    public static void notifyEncryptedMessagePending(Context context, int bufferedCount) {
        if (context == null || MainActivity.isCurrentlyInForeground()) return;
        long now = SystemClock.elapsedRealtime();
        if (now - lastBgMsgNotifyAtMs < 3500L) return;
        lastBgMsgNotifyAtMs = now;
        try {
            Context app = context.getApplicationContext();
            NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            Intent launch = new Intent(app, MainActivity.class);
            launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pi = PendingIntent.getActivity(app, BG_PENDING_MSG_NOTIFY_ID, launch, piFlags);
            String body = bufferedCount > 1
                    ? ("收到 " + bufferedCount + " 条新加密消息 · 点击打开查看")
                    : "收到新的端到端加密消息 · 点击打开查看";
            Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(app, "cfw_messages_v2")
                    : new Notification.Builder(app);
            b.setSmallIcon(R.drawable.ic_stat_cfw)
                    .setColor(0xFF11A8E8)
                    .setContentTitle("Chat for World")
                    .setContentText(body)
                    .setAutoCancel(true)
                    .setCategory(Notification.CATEGORY_MESSAGE)
                    .setPriority(Notification.PRIORITY_HIGH)
                    .setContentIntent(pi);
            nm.notify(BG_PENDING_MSG_NOTIFY_ID, b.build());
        } catch (Exception ignored) {}
    }

    public static void cancelPendingBgMessageNotification(Context context) {
        if (context == null) return;
        try {
            NotificationManager nm = (NotificationManager) context.getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(BG_PENDING_MSG_NOTIFY_ID);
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
            boolean aggressive = MODE_AGGRESSIVE.equals(getKeepAliveMode(context));
            long smartMs = MainActivity.getTransportManager().getRecommendedHeartbeatMs();
            long intervalMs = aggressive
                    ? BG_ALARM_INTERVAL_MS
                    : Math.max(BALANCED_ALARM_MIN_MS, Math.min(BALANCED_ALARM_MAX_MS, smartMs + 15_000L));
            long triggerAt = SystemClock.elapsedRealtime() + intervalMs;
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

    private String formatTruthfulSubtitle(NativeTransportManager.StatusSnapshot snap) {
        if (snap == null || snap.managedCount == 0) {
            return currentSubtitle != null && !currentSubtitle.isEmpty()
                    ? currentSubtitle
                    : "本地模式运行中 · 点击返回";
        }
        String extra = snap.bufferedCount > 0 ? (" · " + snap.bufferedCount + " 条待查看") : "";
        if ("online".equals(snap.state)) {
            long sec = Math.max(15L, snap.smartHeartbeatMs / 1000L);
            return "后台加密通道在线（智慧心跳 " + sec + "s）" + extra;
        }
        if ("reconnecting".equals(snap.state)) {
            return "后台正在自动重连加密通道…" + extra;
        }
        return "等待网络恢复后自动重连" + extra;
    }

    private void refreshTruthfulNotification(NativeTransportManager.StatusSnapshot snap) {
        if (!running) return;
        String text = formatTruthfulSubtitle(snap);
        if (text.equals(lastPostedSubtitle)) return;
        lastPostedSubtitle = text;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            try {
                nm.notify(FOREGROUND_NOTIFY_ID, buildNotification(currentTitle, text));
            } catch (Exception ignored) {}
        }
    }

    private void registerServiceNetworkCallback() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        try {
            serviceCm = (ConnectivityManager) getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (serviceCm == null || serviceNetCallback != null) return;
            serviceNetCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    syncServiceNetworkState();
                }

                @Override
                public void onLost(Network network) {
                    syncServiceNetworkState();
                }

                @Override
                public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                    syncServiceNetworkState();
                }
            };
            serviceCm.registerDefaultNetworkCallback(serviceNetCallback);
            syncServiceNetworkState();
        } catch (Exception error) {
            Log.w("CfwKeepAlive", "registerServiceNetworkCallback failed: " + error.getMessage());
        }
    }

    private void unregisterServiceNetworkCallback() {
        if (serviceCm != null && serviceNetCallback != null) {
            try { serviceCm.unregisterNetworkCallback(serviceNetCallback); } catch (Exception ignored) {}
        }
        serviceNetCallback = null;
    }

    private void syncServiceNetworkState() {
        if (serviceCm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        try {
            Network active = serviceCm.getActiveNetwork();
            NetworkCapabilities caps = active == null ? null : serviceCm.getNetworkCapabilities(active);
            boolean online = caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            String transport = "unknown";
            if (online) {
                if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) transport = "wifi";
                else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) transport = "cellular";
                else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) transport = "ethernet";
                else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) transport = "vpn";
            }
            MainActivity.getTransportManager().onNetworkStateChanged(online, transport);
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        runningInstance = this;
        handler = new Handler(Looper.getMainLooper());
        ensureChannel();
        MainActivity.getTransportManager().setAggressiveMode(MODE_AGGRESSIVE.equals(getKeepAliveMode(this)));
        MainActivity.getTransportManager().setStatusListener(transportStatusListener);
        registerServiceNetworkCallback();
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
        MainActivity.getTransportManager().setAggressiveMode(MODE_AGGRESSIVE.equals(getKeepAliveMode(this)));
        String truthfulSub = formatTruthfulSubtitle(MainActivity.getTransportManager().getStatusSnapshot());
        lastPostedSubtitle = truthfulSub;
        Notification notif = buildNotification(currentTitle, truthfulSub);
        if (!running) {
            running = true;
            startForegroundCompat(notif);
            if (handler != null) {
                handler.removeCallbacks(heartbeatTask);
                handler.postDelayed(heartbeatTask, heartbeatIntervalMs());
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
                    handler.postDelayed(heartbeatTask, heartbeatIntervalMs());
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
                ch.setDescription("真实显示端到端加密通道的后台在线与自动重连状态");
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
        if (currentUnreadCount > 0) {
            builder.setNumber(currentUnreadCount);
        }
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
        if (runningInstance == this) runningInstance = null;
        if (handler != null) handler.removeCallbacks(heartbeatTask);
        cancelBackgroundAlarm(this);
        unregisterServiceNetworkCallback();
        MainActivity.getTransportManager().setStatusListener(null);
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
        // 用户在最近任务中主动划掉卡片时体面关闭保活服务与连接
        MainActivity.getTransportManager().closeAll();
        stopSelfClean();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        if (runningInstance == this) runningInstance = null;
        if (handler != null) handler.removeCallbacks(heartbeatTask);
        unregisterServiceNetworkCallback();
        MainActivity.getTransportManager().setStatusListener(null);
        releaseWakeLock();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
