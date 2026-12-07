package com.chatforworld.mobile;

import android.app.NotificationManager;
import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;

/**
 * 通知栏快捷动作广播接收器（阶段一：标记已读与快捷回复）。
 * 显式组件 Intent 投递，点击后立即消隐对应通知或经 RemoteInput 提交快速回复，并回调 WebView 或写入待同步队列。
 */
public final class NotificationActionReceiver extends BroadcastReceiver {
    public static final String ACTION_MARK_READ = "com.chatforworld.mobile.action.MARK_READ";
    public static final String ACTION_QUICK_REPLY = "com.chatforworld.mobile.action.QUICK_REPLY";
    public static final String EXTRA_CHAT_ID = "cfw_mark_read_chat_id";
    public static final String EXTRA_NOTIFY_ID = "cfw_mark_read_notify_id";
    public static final String KEY_TEXT_REPLY = "cfw_quick_reply_text";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (action == null) return;

        if (ACTION_QUICK_REPLY.equals(action)) {
            int notifyId = intent.getIntExtra(EXTRA_NOTIFY_ID, -1);
            String rawChatId = intent.getStringExtra(EXTRA_CHAT_ID);
            String chatId = rawChatId == null ? "" : rawChatId.trim();
            if (chatId.isEmpty()) return;

            Bundle remoteInput = RemoteInput.getResultsFromIntent(intent);
            CharSequence replyText = null;
            if (remoteInput != null) {
                replyText = remoteInput.getCharSequence(KEY_TEXT_REPLY);
            }
            if (replyText == null) return;
            String replyStr = replyText.toString().trim();
            if (replyStr.isEmpty()) return;
            if (replyStr.length() > 4000) {
                replyStr = replyStr.substring(0, 4000);
            }
            // 严禁打印明文回复内容，保护用户聊天隐私
            MainActivity.handleQuickReplyAction(context.getApplicationContext(), chatId, replyStr, notifyId);
            return;
        }

        if (!ACTION_MARK_READ.equals(action)) return;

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
