package com.chatforworld.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;
import android.util.Log;

/**
 * 由系统 AlarmManager 触发的轻量后台唤醒接收器：
 * 当厂商墓碑冻结器（如 OriginOS fast_freezer / HarmonyOS PowerGenie）在未加入电池白名单时冻结应用进程，
 * 进程内 Handler.postDelayed 会一并停摆；system_server 派发本广播时会短时解冻进程，
 * 驱动 NativeWsClient 发送心跳、读出内核缓冲区中已到达的加密消息并弹出系统通知，然后重新排程。
 */
public final class KeepAliveAlarmReceiver extends BroadcastReceiver {
    public static final String ACTION_ALARM_TICK = "com.chatforworld.mobile.action.KEEPALIVE_ALARM_TICK";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || !KeepAliveService.isRunning()) return;
        if (MainActivity.isCurrentlyInForeground()) {
            KeepAliveService.cancelBackgroundAlarm(context);
            return;
        }
        PowerManager.WakeLock wl = null;
        try {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cfw:alarm-wake");
                wl.setReferenceCounted(false);
                wl.acquire(5000L);
            }
        } catch (Exception ignored) {}
        try {
            Log.i("CfwKeepAlive", "alarm wakeup tick (bg)");
            MainActivity.onKeepAliveTick();
        } catch (Exception error) {
            Log.w("CfwKeepAlive", "alarm tick failed: " + error.getMessage());
        } finally {
            KeepAliveService.scheduleBackgroundAlarm(context);
            // 留给异步 WebView/Socket 读线程短时完成处理，WakeLock 最多 5s 自动超时释放
            if (wl != null && !KeepAliveService.isRunning()) {
                try { if (wl.isHeld()) wl.release(); } catch (Exception ignored) {}
            }
        }
    }
}
