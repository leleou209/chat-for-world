package com.chatforworld.mobile;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * 通知栏快捷动作广播接收器（阶段一：标记已读）。
 * 显式组件 Intent 投递，点击后立即消隐对应通知，并回调 WebView 或写入待同步队列。
 */
public final class NotificationActionReceiver extends BroadcastReceiver {
    public static final String ACTION_MARK_READ = "com.chatforworld.mobile.action.MARK_READ";
    public static final String EXTRA_CHAT_ID = "cfw_mark_read_chat_id";
    public static final String EXTRA_NOTIFY_ID = "cfw_mark_read_notify_id";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!ACTION_MARK_READ.equals(intent.getAction())) return;

        int notifyId = intent.getIntExtra(EXTRA_NOTIFY_ID, -1);
        String rawChatId = intent.getStringExtra(EXTRA_CHAT_ID);
        String chatId = rawChatId == null ? "" : rawChatId.trim();

        try {
            NotificationManager nm = (NotificationManager) context.getApplicationContext()
                    .getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                if (notifyId > 0) {
                    nm.cancel(notifyId);
                } else if (!chatId.isEmpty()) {
                    nm.cancel(MainActivity.chatNotifyId(chatId));
                }
            }
            MainActivity.removeActiveMsgNotifyId(notifyId, chatId);
        } catch (Exception err) {
            Log.w("CfwNotifyAction", "cancel notification failed: " + err.getMessage());
        }

        if (chatId.isEmpty()) return;
        MainActivity.handleMarkReadAction(context.getApplicationContext(), chatId);
    }
}
