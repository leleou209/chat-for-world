package com.chatforworld.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import android.webkit.WebView;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import org.json.JSONArray;
import org.json.JSONObject;

final class NotificationBridgeHelper {
    static final String PREF_NOTIF_LOCKSCREEN_PRIVATE = "pref_notif_lockscreen_private";
    static final String PREF_PENDING_MARK_READ_IDS = "pending_mark_read_ids";
    static final String PREF_PENDING_QUICK_REPLIES = "pending_quick_replies_encrypted";
    static final String QUICK_REPLY_KEYSTORE_ALIAS = "cfw.quickreply.v1";
    static final String CHANNEL_MSG_LEGACY = "cfw_msg_v1";
    static final String CHANNEL_CALL_LEGACY = "cfw_call_v1";
    static final String CHANNEL_MSG = "cfw_msg_v2";
    static final String CHANNEL_CALL = "cfw_call_v2";
    static final String CHANNEL_BADGE = "cfw_badge_v1";
    static final String MSG_NOTIFY_GROUP = "cfw_msg_group";
    static final String PREF_UNREAD_BADGE_COUNT = "pref_unread_badge_count";
    static final String EXTRA_OPEN_CHAT_ID = "cfw_open_chat_id";
    static final int MSG_SUMMARY_NOTIFY_ID = 2998;
    static final int CALL_NOTIFY_ID = 2999;

    private static final AtomicInteger NOTIFY_ID = new AtomicInteger(2000);
    private static final Set<Integer> ACTIVE_MSG_NOTIFY_IDS = Collections.synchronizedSet(new HashSet<>());
    private static volatile int currentUnreadBadgeCount = 0;

    private NotificationBridgeHelper() {}

    static boolean initOnCreate(Activity activity, int notifyPermRequest) {
        currentUnreadBadgeCount = Math.max(0, activity.getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE)
                .getInt(PREF_UNREAD_BADGE_COUNT, 0));
        KeepAliveService.setUnreadCount(activity, currentUnreadBadgeCount);
        return ensureNotificationChannels(activity, notifyPermRequest);
    }

    static int getUnreadBadgeCount() {
        return currentUnreadBadgeCount;
    }

    static boolean setNotifyPrivacyMode(Context context, boolean enabled) {
        context.getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(PREF_NOTIF_LOCKSCREEN_PRIVATE, enabled).apply();
        return enabled;
    }

    static boolean isNotifyPrivacyModeEnabled(Context ctx) {
        if (ctx == null) return true;
        return ctx.getApplicationContext()
                .getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE)
                .getBoolean(PREF_NOTIF_LOCKSCREEN_PRIVATE, true);
    }

    static boolean notifyChat(Context context, String chatId, String title, String body, String kind, int unreadCount) {
        try {
            if (Build.VERSION.SDK_INT >= 33 &&
                    context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;
            boolean isCall = "call".equals(kind);
            String channelId = isCall ? CHANNEL_CALL : CHANNEL_MSG;
            String safeChatId = chatId == null ? "" : chatId.trim();
            int notifyId;
            if (isCall) {
                notifyId = CALL_NOTIFY_ID;
            } else if (!safeChatId.isEmpty()) {
                notifyId = chatNotifyId(safeChatId);
                ACTIVE_MSG_NOTIFY_IDS.add(notifyId);
            } else {
                notifyId = NOTIFY_ID.incrementAndGet();
                ACTIVE_MSG_NOTIFY_IDS.add(notifyId);
            }

            Intent launch = new Intent(context, MainActivity.class);
            launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
            if (!safeChatId.isEmpty()) {
                launch.putExtra(EXTRA_OPEN_CHAT_ID, safeChatId);
            }
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pi = PendingIntent.getActivity(context, notifyId, launch, piFlags);

            String safeTitle = (title == null || title.trim().isEmpty()) ? "Chat for World" : title.trim();
            String safeBody = body == null ? "" : body;

            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(context, channelId)
                    : new Notification.Builder(context);
            builder.setSmallIcon(R.drawable.ic_stat_cfw)
                    .setColor(0xFF11A8E8)
                    .setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setWhen(System.currentTimeMillis())
                    .setShowWhen(true)
                    .setAutoCancel(!isCall)
                    .setOngoing(isCall)
                    .setOnlyAlertOnce(false)
                    .setCategory(isCall ? Notification.CATEGORY_CALL : Notification.CATEGORY_MESSAGE)
                    .setContentIntent(pi);
            int effectiveBadge = Math.max(unreadCount, currentUnreadBadgeCount);
            if (effectiveBadge > 0) {
                builder.setNumber(effectiveBadge);
            }
            if (!isCall) {
                builder.setGroup(MSG_NOTIFY_GROUP);
            }
            if (safeBody.length() > 28) {
                builder.setStyle(new Notification.BigTextStyle().bigText(safeBody));
            }
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                builder.setPriority(Notification.PRIORITY_HIGH);
                builder.setDefaults(Notification.DEFAULT_ALL);
            }
            if (isCall) {
                try {
                    builder.setFullScreenIntent(pi, true);
                } catch (Exception ignored) {}
            } else {
                boolean lockscreenPrivate = isNotifyPrivacyModeEnabled(context);
                if (lockscreenPrivate) {
                    builder.setVisibility(Notification.VISIBILITY_PRIVATE);
                    Notification.Builder pubBuilder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                            ? new Notification.Builder(context, channelId)
                            : new Notification.Builder(context);
                    String publicText = unreadCount > 1
                            ? ("收到 " + unreadCount + " 条新加密消息")
                            : "收到 1 条新加密消息";
                    pubBuilder.setSmallIcon(R.drawable.ic_stat_cfw)
                            .setColor(0xFF11A8E8)
                            .setContentTitle("Chat for World")
                            .setContentText(publicText)
                            .setWhen(System.currentTimeMillis())
                            .setShowWhen(true)
                            .setAutoCancel(true)
                            .setCategory(Notification.CATEGORY_MESSAGE)
                            .setVisibility(Notification.VISIBILITY_PUBLIC);
                    if (effectiveBadge > 0) {
                        pubBuilder.setNumber(effectiveBadge);
                    }
                    builder.setPublicVersion(pubBuilder.build());
                } else {
                    builder.setVisibility(Notification.VISIBILITY_PUBLIC);
                }
                Intent markReadIntent = new Intent(context, NotificationActionReceiver.class);
                markReadIntent.setAction(NotificationActionReceiver.ACTION_MARK_READ);
                markReadIntent.putExtra(NotificationActionReceiver.EXTRA_CHAT_ID, safeChatId);
                markReadIntent.putExtra(NotificationActionReceiver.EXTRA_NOTIFY_ID, notifyId);
                PendingIntent markReadPi = PendingIntent.getBroadcast(
                        context,
                        notifyId,
                        markReadIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );
                Notification.Action markReadAction = new Notification.Action.Builder(
                        Icon.createWithResource(context, R.drawable.ic_stat_cfw),
                        "标记已读",
                        markReadPi
                ).build();
                builder.addAction(markReadAction);

                Intent replyIntent = new Intent(context, NotificationActionReceiver.class);
                replyIntent.setAction(NotificationActionReceiver.ACTION_QUICK_REPLY);
                replyIntent.putExtra(NotificationActionReceiver.EXTRA_CHAT_ID, safeChatId);
                replyIntent.putExtra(NotificationActionReceiver.EXTRA_NOTIFY_ID, notifyId);
                int replyFlags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    replyFlags |= PendingIntent.FLAG_MUTABLE;
                }
                PendingIntent replyPi = PendingIntent.getBroadcast(
                        context,
                        notifyId + 50000,
                        replyIntent,
                        replyFlags
                );
                RemoteInput remoteInput = new RemoteInput.Builder(NotificationActionReceiver.KEY_TEXT_REPLY)
                        .setLabel("回复加密消息…")
                        .build();
                Notification.Action replyAction = new Notification.Action.Builder(
                        Icon.createWithResource(context, R.drawable.ic_stat_cfw),
                        "回复",
                        replyPi
                ).addRemoteInput(remoteInput).build();
                builder.addAction(replyAction);
            }
            nm.notify(notifyId, builder.build());
            if (!isCall && effectiveBadge > 0) {
                syncUnreadBadgeNotifications(context, effectiveBadge, true);
            }
            return true;
        } catch (Exception error) {
            Log.w("CfwNative", "notifyChat failed: " + error.getMessage());
            return false;
        }
    }

    static void cancelNotification(Context context, String chatId) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if ("call".equals(chatId)) {
                nm.cancel(CALL_NOTIFY_ID);
                return;
            }
            if (chatId == null || chatId.trim().isEmpty()) {
                clearAllMessageNotifications(context);
                return;
            }
            int id = chatNotifyId(chatId.trim());
            nm.cancel(id);
            ACTIVE_MSG_NOTIFY_IDS.remove(id);
            if (ACTIVE_MSG_NOTIFY_IDS.isEmpty() && currentUnreadBadgeCount <= 0) {
                nm.cancel(MSG_SUMMARY_NOTIFY_ID);
            }
        } catch (Exception ignored) {}
    }

    static void clearAllMessageNotifications(Context context) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            synchronized (ACTIVE_MSG_NOTIFY_IDS) {
                for (Integer id : ACTIVE_MSG_NOTIFY_IDS) {
                    if (id != null) nm.cancel(id);
                }
                ACTIVE_MSG_NOTIFY_IDS.clear();
            }
            if (currentUnreadBadgeCount <= 0) {
                nm.cancel(MSG_SUMMARY_NOTIFY_ID);
            }
        } catch (Exception ignored) {}
    }

    static synchronized void syncUnreadBadgeCount(Context ctx, int count) {
        if (ctx == null) return;
        Context app = ctx.getApplicationContext();
        int safe = Math.max(0, Math.min(count, 99999));
        currentUnreadBadgeCount = safe;
        app.getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE)
                .edit().putInt(PREF_UNREAD_BADGE_COUNT, safe).apply();
        KeepAliveService.setUnreadCount(app, safe);
        syncUnreadBadgeNotifications(app, safe, false);
    }

    static synchronized void syncUnreadBadgeNotifications(Context ctx, int count, boolean fromNotifyChat) {
        if (ctx == null) return;
        Context app = ctx.getApplicationContext();
        if (Build.VERSION.SDK_INT >= 33 &&
                app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        NotificationManager nm = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        int safe = Math.max(0, Math.min(count, 99999));
        try {
            if (safe <= 0) {
                nm.cancel(MSG_SUMMARY_NOTIFY_ID);
                KeepAliveService.cancelPendingBgMessageNotification(app);
                synchronized (ACTIVE_MSG_NOTIFY_IDS) {
                    for (Integer id : ACTIVE_MSG_NOTIFY_IDS) {
                        if (id != null) nm.cancel(id);
                    }
                    ACTIVE_MSG_NOTIFY_IDS.clear();
                }
                return;
            }
            Intent launch = new Intent(app, MainActivity.class);
            launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pi = PendingIntent.getActivity(app, MSG_SUMMARY_NOTIFY_ID, launch, piFlags);

            boolean hasActiveMsgs;
            synchronized (ACTIVE_MSG_NOTIFY_IDS) {
                hasActiveMsgs = !ACTIVE_MSG_NOTIFY_IDS.isEmpty();
            }
            if (hasActiveMsgs) {
                Notification.Builder summary = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Notification.Builder(app, CHANNEL_MSG)
                        : new Notification.Builder(app);
                summary.setSmallIcon(R.drawable.ic_stat_cfw)
                        .setColor(0xFF11A8E8)
                        .setContentTitle("Chat for World")
                        .setContentText("有 " + safe + " 条未读加密消息")
                        .setNumber(safe)
                        .setGroup(MSG_NOTIFY_GROUP)
                        .setGroupSummary(true)
                        .setOnlyAlertOnce(true)
                        .setAutoCancel(true)
                        .setCategory(Notification.CATEGORY_MESSAGE)
                        .setVisibility(Notification.VISIBILITY_PRIVATE)
                        .setContentIntent(pi);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    summary.setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN);
                }
                Notification.Builder pub = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Notification.Builder(app, CHANNEL_MSG)
                        : new Notification.Builder(app);
                pub.setSmallIcon(R.drawable.ic_stat_cfw)
                        .setColor(0xFF11A8E8)
                        .setContentTitle("Chat for World")
                        .setContentText("收到 " + safe + " 条新加密消息")
                        .setNumber(safe)
                        .setAutoCancel(true)
                        .setCategory(Notification.CATEGORY_MESSAGE)
                        .setVisibility(Notification.VISIBILITY_PUBLIC);
                summary.setPublicVersion(pub.build());
                nm.notify(MSG_SUMMARY_NOTIFY_ID, summary.build());
            } else if (!fromNotifyChat) {
                Notification.Builder badgeNotif = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Notification.Builder(app, CHANNEL_BADGE)
                        : new Notification.Builder(app);
                badgeNotif.setSmallIcon(R.drawable.ic_stat_cfw)
                        .setColor(0xFF11A8E8)
                        .setContentTitle("Chat for World")
                        .setContentText("有 " + safe + " 条未读加密消息")
                        .setNumber(safe)
                        .setOnlyAlertOnce(true)
                        .setAutoCancel(true)
                        .setCategory(Notification.CATEGORY_MESSAGE)
                        .setVisibility(Notification.VISIBILITY_SECRET)
                        .setContentIntent(pi);
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                    badgeNotif.setPriority(Notification.PRIORITY_MIN);
                }
                nm.notify(MSG_SUMMARY_NOTIFY_ID, badgeNotif.build());
            }
        } catch (Exception ignored) {}
    }

    static int chatNotifyId(String chatId) {
        int h = chatId.hashCode();
        if (h == Integer.MIN_VALUE) h = 0;
        return 3000 + (Math.abs(h) % 50000);
    }

    static void removeActiveMsgNotifyId(int notifyId, String chatId) {
        if (notifyId > 0) {
            ACTIVE_MSG_NOTIFY_IDS.remove(notifyId);
        }
        if (chatId != null && !chatId.trim().isEmpty()) {
            ACTIVE_MSG_NOTIFY_IDS.remove(chatNotifyId(chatId.trim()));
        }
    }

    static synchronized void enqueuePendingMarkRead(Context ctx, String chatId) {
        if (ctx == null || chatId == null) return;
        String clean = chatId.trim();
        if (clean.isEmpty()) return;
        SharedPreferences prefs = ctx.getApplicationContext()
                .getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE);
        JSONArray arr = new JSONArray();
        try {
            String raw = prefs.getString(PREF_PENDING_MARK_READ_IDS, "[]");
            JSONArray existing = new JSONArray(raw == null ? "[]" : raw);
            boolean exists = false;
            for (int i = 0; i < existing.length(); i++) {
                String item = existing.optString(i, "");
                if (!item.isEmpty()) {
                    arr.put(item);
                    if (clean.equals(item)) exists = true;
                }
            }
            if (!exists && arr.length() < 128) {
                arr.put(clean);
            }
        } catch (Exception ignored) {
            arr = new JSONArray();
            arr.put(clean);
        }
        prefs.edit().putString(PREF_PENDING_MARK_READ_IDS, arr.toString()).commit();
    }

    static synchronized String consumePendingMarkReadQueueJson(Context ctx) {
        if (ctx == null) return "[]";
        SharedPreferences prefs = ctx.getApplicationContext()
                .getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(PREF_PENDING_MARK_READ_IDS, "[]");
        if (raw == null || raw.isEmpty() || "[]".equals(raw)) {
            return "[]";
        }
        prefs.edit().putString(PREF_PENDING_MARK_READ_IDS, "[]").commit();
        return raw;
    }

    static void handleMarkReadAction(MainActivity inst, Context appContext, String chatId) {
        if (appContext == null || chatId == null) return;
        final String clean = chatId.trim();
        if (clean.isEmpty()) return;
        if (inst == null || inst.isFinishing() || inst.isDestroyed() || inst.isWebViewRenderDead()) {
            enqueuePendingMarkRead(appContext, clean);
            return;
        }
        WebView wv = inst.getActiveWebView();
        if (wv == null) {
            enqueuePendingMarkRead(appContext, clean);
            return;
        }
        inst.acquireShortRxWakeLock();
        final String script = "window.__cfwNativeMarkRead ? !!window.__cfwNativeMarkRead("
                + JSONObject.quote(clean) + ") : false";
        wv.post(() -> {
            WebView activeWv = inst.getActiveWebView();
            if (activeWv == null || inst.isWebViewRenderDead() || inst.isFinishing() || inst.isDestroyed()) {
                enqueuePendingMarkRead(appContext, clean);
                return;
            }
            try {
                activeWv.resumeTimers();
                activeWv.evaluateJavascript(script, value -> {
                    if (!"true".equals(value)) {
                        enqueuePendingMarkRead(appContext, clean);
                    }
                });
            } catch (Exception ignored) {
                enqueuePendingMarkRead(appContext, clean);
            }
        });
    }

    static SecretKey getOrCreateKeystoreSecretKey(String alias) throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(alias)) {
            return ((KeyStore.SecretKeyEntry) keyStore.getEntry(alias, null)).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build());
        return generator.generateKey();
    }

    static String encryptStringWithKeystore(String clearText, String alias) {
        if (clearText == null || clearText.isEmpty()) return "";
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKeystoreSecretKey(alias));
            byte[] encrypted = cipher.doFinal(clearText.getBytes(StandardCharsets.UTF_8));
            byte[] packed = new byte[12 + encrypted.length];
            System.arraycopy(cipher.getIV(), 0, packed, 0, 12);
            System.arraycopy(encrypted, 0, packed, 12, encrypted.length);
            return Base64.encodeToString(packed, Base64.NO_WRAP);
        } catch (Exception err) {
            return "plain:" + Base64.encodeToString(clearText.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        }
    }

    static String decryptStringWithKeystore(String packedB64, String alias) {
        if (packedB64 == null || packedB64.isEmpty()) return "";
        if (packedB64.startsWith("plain:")) {
            try {
                return new String(Base64.decode(packedB64.substring(6), Base64.NO_WRAP), StandardCharsets.UTF_8);
            } catch (Exception ignored) {
                return "";
            }
        }
        try {
            byte[] value = Base64.decode(packedB64, Base64.NO_WRAP);
            if (value.length <= 12) return "";
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKeystoreSecretKey(alias),
                    new GCMParameterSpec(128, value, 0, 12));
            return new String(cipher.doFinal(value, 12, value.length - 12), StandardCharsets.UTF_8);
        } catch (Exception err) {
            return "";
        }
    }

    static synchronized void enqueuePendingQuickReplyEncrypted(Context ctx, String chatId, String clearText) {
        if (ctx == null || chatId == null || clearText == null) return;
        String cleanId = chatId.trim();
        String text = clearText.length() > 4000 ? clearText.substring(0, 4000) : clearText;
        if (cleanId.isEmpty() || text.isEmpty()) return;

        SharedPreferences prefs = ctx.getApplicationContext()
                .getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE);
        JSONArray arr = new JSONArray();
        try {
            String raw = prefs.getString(PREF_PENDING_QUICK_REPLIES, "[]");
            JSONArray existing = new JSONArray(raw == null ? "[]" : raw);
            for (int i = 0; i < existing.length() && i < 64; i++) {
                String item = existing.optString(i, "");
                if (!item.isEmpty()) arr.put(item);
            }

            JSONObject entry = new JSONObject();
            entry.put("chatId", cleanId);
            entry.put("textB64", Base64.encodeToString(text.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
            entry.put("ts", System.currentTimeMillis());

            String payloadStr = entry.toString();
            String packedB64 = encryptStringWithKeystore(payloadStr, QUICK_REPLY_KEYSTORE_ALIAS);
            if (packedB64 != null && !packedB64.isEmpty()) {
                arr.put(packedB64);
            }
        } catch (Exception ignored) {}
        prefs.edit().putString(PREF_PENDING_QUICK_REPLIES, arr.toString()).commit();
    }

    static synchronized String consumePendingQuickRepliesJson(Context ctx) {
        if (ctx == null) return "[]";
        SharedPreferences prefs = ctx.getApplicationContext()
                .getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(PREF_PENDING_QUICK_REPLIES, "[]");
        if (raw == null || raw.isEmpty() || "[]".equals(raw)) {
            return "[]";
        }
        prefs.edit().putString(PREF_PENDING_QUICK_REPLIES, "[]").commit();

        JSONArray out = new JSONArray();
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                String packedB64 = arr.optString(i, "");
                if (packedB64.isEmpty()) continue;
                String decrypted = decryptStringWithKeystore(packedB64, QUICK_REPLY_KEYSTORE_ALIAS);
                if (decrypted != null && !decrypted.isEmpty()) {
                    JSONObject obj = new JSONObject(decrypted);
                    out.put(obj);
                }
            }
        } catch (Exception ignored) {}
        return out.toString();
    }

    static void wakeMainActivityForPending(Context appContext) {
        if (appContext == null) return;
        try {
            Intent launch = new Intent(appContext, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            appContext.startActivity(launch);
        } catch (Exception ignored) {}
    }

    static void handleQuickReplyAction(MainActivity inst, Context appContext, String chatId, String replyText, int notifyId) {
        if (appContext == null || chatId == null || replyText == null) return;
        final String cleanChatId = chatId.trim();
        final String cleanText = replyText.length() > 4000 ? replyText.substring(0, 4000) : replyText;
        if (cleanChatId.isEmpty() || cleanText.isEmpty()) return;

        final String textB64 = Base64.encodeToString(cleanText.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        if (inst == null || inst.isFinishing() || inst.isDestroyed() || inst.isWebViewRenderDead()) {
            enqueuePendingQuickReplyEncrypted(appContext, cleanChatId, cleanText);
            wakeMainActivityForPending(appContext);
            return;
        }
        WebView wv = inst.getActiveWebView();
        if (wv == null) {
            enqueuePendingQuickReplyEncrypted(appContext, cleanChatId, cleanText);
            wakeMainActivityForPending(appContext);
            return;
        }
        inst.acquireShortRxWakeLock();
        final String script = "window.__cfwNativeQuickReply ? !!window.__cfwNativeQuickReply("
                + JSONObject.quote(cleanChatId) + ", "
                + JSONObject.quote(textB64) + ") : false";
        wv.post(() -> {
            WebView activeWv = inst.getActiveWebView();
            if (activeWv == null || inst.isWebViewRenderDead() || inst.isFinishing() || inst.isDestroyed()) {
                enqueuePendingQuickReplyEncrypted(appContext, cleanChatId, cleanText);
                wakeMainActivityForPending(appContext);
                return;
            }
            try {
                activeWv.resumeTimers();
                activeWv.evaluateJavascript(script, value -> {
                    if ("true".equals(value)) {
                        try {
                            NotificationManager nm = (NotificationManager) appContext.getSystemService(Context.NOTIFICATION_SERVICE);
                            if (nm != null) {
                                if (notifyId > 0) {
                                    nm.cancel(notifyId);
                                } else {
                                    nm.cancel(chatNotifyId(cleanChatId));
                                }
                            }
                            removeActiveMsgNotifyId(notifyId, cleanChatId);
                        } catch (Exception ignored) {}
                    } else {
                        enqueuePendingQuickReplyEncrypted(appContext, cleanChatId, cleanText);
                        wakeMainActivityForPending(appContext);
                    }
                });
            } catch (Exception ignored) {
                enqueuePendingQuickReplyEncrypted(appContext, cleanChatId, cleanText);
                wakeMainActivityForPending(appContext);
            }
        });
    }

    static boolean ensureNotificationChannels(Activity activity, int notifyPermRequest) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                try { nm.deleteNotificationChannel(CHANNEL_MSG_LEGACY); } catch (Exception ignored) {}
                try { nm.deleteNotificationChannel(CHANNEL_CALL_LEGACY); } catch (Exception ignored) {}

                NotificationChannel msgCh = new NotificationChannel(CHANNEL_MSG, "聊天消息", NotificationManager.IMPORTANCE_HIGH);
                msgCh.setDescription("新聊天消息横幅、提示音与震动提醒");
                msgCh.enableLights(true);
                msgCh.setLightColor(0xFF11A8E8);
                msgCh.enableVibration(true);
                msgCh.setVibrationPattern(new long[]{0, 110, 70, 110});
                msgCh.setShowBadge(true);
                msgCh.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                AudioAttributes msgAudio = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                msgCh.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), msgAudio);

                NotificationChannel callCh = new NotificationChannel(CHANNEL_CALL, "语音与视频通话", NotificationManager.IMPORTANCE_HIGH);
                callCh.setDescription("来电全屏与铃声提醒");
                callCh.enableLights(true);
                callCh.setLightColor(0xFF11A8E8);
                callCh.enableVibration(true);
                callCh.setVibrationPattern(new long[]{0, 450, 350, 450});
                callCh.setShowBadge(true);
                callCh.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                AudioAttributes callAudio = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                callCh.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), callAudio);

                nm.createNotificationChannel(msgCh);
                nm.createNotificationChannel(callCh);

                NotificationChannel badgeCh = new NotificationChannel(
                        CHANNEL_BADGE,
                        "未读角标同步",
                        NotificationManager.IMPORTANCE_MIN
                );
                badgeCh.setDescription("静默同步桌面应用图标未读消息角标数量");
                badgeCh.setShowBadge(true);
                badgeCh.enableLights(false);
                badgeCh.enableVibration(false);
                badgeCh.setSound(null, null);
                badgeCh.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
                nm.createNotificationChannel(badgeCh);
            }
        }
        if (Build.VERSION.SDK_INT >= 33 &&
                activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(new String[]{ Manifest.permission.POST_NOTIFICATIONS }, notifyPermRequest);
            return true;
        }
        return false;
    }
}
