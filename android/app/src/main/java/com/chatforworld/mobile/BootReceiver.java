package com.chatforworld.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

/**
 * 可选开机/更新后恢复后台保活服务（默认关闭，仅在用户主动开启后生效）。
 */
public final class BootReceiver extends BroadcastReceiver {
    private static final String APP_PREFS = "cfw-native-prefs";
    private static final String PREF_KEEPALIVE_ENABLED = "keepalive_enabled";
    private static final String PREF_BOOT_AUTOSTART = "boot_autostart_enabled";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }
        try {
            SharedPreferences prefs = context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE);
            boolean keepAlive = prefs.getBoolean(PREF_KEEPALIVE_ENABLED, true);
            boolean bootAuto = prefs.getBoolean(PREF_BOOT_AUTOSTART, false);
            if (keepAlive && bootAuto) {
                KeepAliveService.start(context, "chat for world", "后台保活已就绪 · 点击打开连接");
            }
        } catch (Exception error) {
            Log.w("CfwBoot", "boot receiver failed: " + error.getMessage());
        }
    }
}
