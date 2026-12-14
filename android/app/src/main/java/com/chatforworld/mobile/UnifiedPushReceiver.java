package com.chatforworld.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * 阶段二可选零明文开源唤醒协议（UnifiedPush）原生接收器：
 * 1. 纯标准 Android Intent BroadcastReceiver（org.unifiedpush.android.*），零闭源第三方 SDK。
 * 2. 默认严格关闭；仅当用户安装开源分发器（如 ntfy / Sunup）并在设置中主动开启时生效。
 * 3. 收到唤醒信号后绝不依赖推送载荷传消息，立即拉起 KeepAliveService 与 NativeTransportManager
 *    从用户自己的服务器拉取并本地解密消息（零明文外泄）。
 */
public final class UnifiedPushReceiver extends BroadcastReceiver {
    public static final String ACTION_MESSAGE = "org.unifiedpush.android.connector.MESSAGE";
    public static final String ACTION_NEW_ENDPOINT = "org.unifiedpush.android.connector.NEW_ENDPOINT";
    public static final String ACTION_REGISTRATION_FAILED = "org.unifiedpush.android.connector.REGISTRATION_FAILED";
    public static final String ACTION_UNREGISTERED = "org.unifiedpush.android.connector.UNREGISTERED";

    public static final String ACTION_DISTRIBUTOR_REGISTER = "org.unifiedpush.android.distributor.REGISTER";
    public static final String ACTION_DISTRIBUTOR_UNREGISTER = "org.unifiedpush.android.distributor.UNREGISTER";

    public static final String EXTRA_TOKEN = "token";
    public static final String EXTRA_APPLICATION = "application";
    public static final String EXTRA_ENDPOINT = "endpoint";
    public static final String EXTRA_MESSAGE = "message";

    public static final String PREF_ENABLED = "pref_unified_push_enabled";
    public static final String PREF_DISTRIBUTOR = "pref_unified_push_distributor";
    public static final String PREF_TOKEN = "pref_unified_push_token";
    public static final String PREF_ENDPOINT = "pref_unified_push_endpoint";
    public static final String PREF_ERROR = "pref_unified_push_error";

    private static final String TAG = "CfwUnifiedPush";
    private static final long WAKE_LOCK_TIMEOUT_MS = 8_000L;

    public static final class DistributorInfo {
        public final String packageName;
        public final String label;

        public DistributorInfo(String packageName, String label) {
            this.packageName = packageName;
            this.label = label;
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE);
    }

    public static boolean isEnabled(Context context) {
        if (context == null) return false;
        return prefs(context).getBoolean(PREF_ENABLED, false);
    }

    public static String getEndpoint(Context context) {
        if (context == null || !isEnabled(context)) return "";
        return prefs(context).getString(PREF_ENDPOINT, "");
    }

    public static String getSelectedDistributor(Context context) {
        if (context == null) return "";
        return prefs(context).getString(PREF_DISTRIBUTOR, "");
    }

    public static boolean isValidHttpsEndpoint(String raw) {
        if (raw == null) return false;
        String trimmed = raw.trim();
        if (trimmed.length() < 10 || trimmed.length() > 1024) return false;
        if (!trimmed.toLowerCase(Locale.US).startsWith("https://")) return false;
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (ch <= 0x20 || ch == 0x7f) return false;
        }
        try {
            URI uri = URI.create(trimmed);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getUserInfo() != null) return false;
            String host = uri.getHost();
            if (host == null || host.trim().isEmpty()) return false;
            String lower = host.trim().toLowerCase(Locale.US);
            if (lower.endsWith(".")) lower = lower.substring(0, lower.length() - 1);
            if ("localhost".equals(lower)
                    || lower.endsWith(".localhost")
                    || lower.endsWith(".local")
                    || lower.endsWith(".internal")
                    || lower.endsWith(".localdomain")
                    || lower.endsWith(".arpa")) {
                return false;
            }
            if (!lower.contains(".") && !lower.contains(":")) return false;
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static List<DistributorInfo> listDistributors(Context context) {
        List<DistributorInfo> out = new ArrayList<>();
        if (context == null) return out;
        try {
            PackageManager pm = context.getPackageManager();
            if (pm == null) return out;
            Intent query = new Intent(ACTION_DISTRIBUTOR_REGISTER);
            List<ResolveInfo> resolved = pm.queryBroadcastReceivers(query, 0);
            if (resolved == null) return out;
            String selfPkg = context.getPackageName();
            for (ResolveInfo ri : resolved) {
                if (ri == null || ri.activityInfo == null || ri.activityInfo.packageName == null) continue;
                String pkg = ri.activityInfo.packageName.trim();
                if (pkg.isEmpty() || pkg.equals(selfPkg)) continue;
                boolean duplicate = false;
                for (DistributorInfo item : out) {
                    if (item.packageName.equals(pkg)) {
                        duplicate = true;
                        break;
                    }
                }
                if (duplicate) continue;
                String label = pkg;
                try {
                    ApplicationInfo ai = ri.activityInfo.applicationInfo;
                    CharSequence cs = ai != null ? pm.getApplicationLabel(ai) : ri.loadLabel(pm);
                    if (cs != null && cs.length() > 0) {
                        label = cs.toString().trim();
                    }
                } catch (Exception ignored) {}
                out.add(new DistributorInfo(pkg, label));
            }
        } catch (Exception err) {
            Log.w(TAG, "listDistributors failed: " + err.getMessage());
        }
        return out;
    }

    public static boolean setEnabled(Context context, boolean enabled, String requestedDistributor) {
        if (context == null) return false;
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        if (!enabled) {
            String prevPkg = sp.getString(PREF_DISTRIBUTOR, "");
            String prevToken = sp.getString(PREF_TOKEN, "");
            sp.edit()
                    .putBoolean(PREF_ENABLED, false)
                    .putString(PREF_ENDPOINT, "")
                    .putString(PREF_ERROR, "")
                    .commit();
            if (!prevPkg.isEmpty() && !prevToken.isEmpty()) {
                try {
                    Intent unreg = new Intent(ACTION_DISTRIBUTOR_UNREGISTER);
                    unreg.setPackage(prevPkg);
                    unreg.putExtra(EXTRA_TOKEN, prevToken);
                    unreg.putExtra(EXTRA_APPLICATION, app.getPackageName());
                    app.sendBroadcast(unreg);
                } catch (Exception ignored) {}
            }
            MainActivity.onUnifiedPushEndpointUpdated("");
            MainActivity.onUnifiedPushStateChanged();
            return true;
        }

        List<DistributorInfo> available = listDistributors(app);
        if (available.isEmpty()) {
            sp.edit()
                    .putBoolean(PREF_ENABLED, false)
                    .putString(PREF_ERROR, "no_distributor")
                    .commit();
            MainActivity.onUnifiedPushStateChanged();
            return false;
        }
        String chosen = requestedDistributor == null ? "" : requestedDistributor.trim();
        boolean foundChosen = false;
        if (!chosen.isEmpty()) {
            for (DistributorInfo info : available) {
                if (info.packageName.equals(chosen)) {
                    foundChosen = true;
                    break;
                }
            }
        }
        if (!foundChosen) {
            chosen = available.get(0).packageName;
        }

        String token = sp.getString(PREF_TOKEN, "");
        if (token.isEmpty()) {
            token = "cfw-up-" + UUID.randomUUID().toString().replace("-", "");
        }
        String prevPkg = sp.getString(PREF_DISTRIBUTOR, "");
        boolean pkgChanged = !prevPkg.isEmpty() && !prevPkg.equals(chosen);

        sp.edit()
                .putBoolean(PREF_ENABLED, true)
                .putString(PREF_DISTRIBUTOR, chosen)
                .putString(PREF_TOKEN, token)
                .putString(PREF_ERROR, "")
                .putString(PREF_ENDPOINT, pkgChanged ? "" : sp.getString(PREF_ENDPOINT, ""))
                .commit();

        if (pkgChanged) {
            try {
                Intent unreg = new Intent(ACTION_DISTRIBUTOR_UNREGISTER);
                unreg.setPackage(prevPkg);
                unreg.putExtra(EXTRA_TOKEN, token);
                unreg.putExtra(EXTRA_APPLICATION, app.getPackageName());
                app.sendBroadcast(unreg);
            } catch (Exception ignored) {}
        }

        try {
            Intent reg = new Intent(ACTION_DISTRIBUTOR_REGISTER);
            reg.setPackage(chosen);
            reg.putExtra(EXTRA_TOKEN, token);
            reg.putExtra(EXTRA_APPLICATION, app.getPackageName());
            app.sendBroadcast(reg);
        } catch (Exception err) {
            sp.edit().putString(PREF_ERROR, "register_broadcast_failed").commit();
            MainActivity.onUnifiedPushStateChanged();
            return false;
        }
        MainActivity.onUnifiedPushStateChanged();
        return true;
    }

    public static String getStatusJson(Context context) {
        JSONObject obj = new JSONObject();
        try {
            boolean enabled = isEnabled(context);
            SharedPreferences sp = context != null ? prefs(context) : null;
            String distributor = sp != null ? sp.getString(PREF_DISTRIBUTOR, "") : "";
            String endpoint = (enabled && sp != null) ? sp.getString(PREF_ENDPOINT, "") : "";
            String error = sp != null ? sp.getString(PREF_ERROR, "") : "";
            String token = sp != null ? sp.getString(PREF_TOKEN, "") : "";
            JSONArray distArr = new JSONArray();
            for (DistributorInfo info : listDistributors(context)) {
                JSONObject item = new JSONObject();
                item.put("pkg", info.packageName);
                item.put("label", info.label);
                distArr.put(item);
            }
            obj.put("supported", true);
            obj.put("enabled", enabled);
            obj.put("distributor", distributor);
            obj.put("distributors", distArr);
            obj.put("endpoint", endpoint);
            obj.put("hasEndpoint", !endpoint.isEmpty());
            obj.put("error", error);
            obj.put("hasToken", !token.isEmpty());
        } catch (Exception ignored) {}
        return obj.toString();
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (action == null) return;
        Context app = context.getApplicationContext();
        SharedPreferences sp = prefs(app);
        String expectedToken = sp.getString(PREF_TOKEN, "");
        String incomingToken = intent.getStringExtra(EXTRA_TOKEN);

        if (ACTION_UNREGISTERED.equals(action)) {
            if (!expectedToken.isEmpty() && incomingToken != null && !expectedToken.equals(incomingToken)) {
                return;
            }
            sp.edit()
                    .putString(PREF_ENDPOINT, "")
                    .putString(PREF_ERROR, "")
                    .commit();
            MainActivity.onUnifiedPushEndpointUpdated("");
            MainActivity.onUnifiedPushStateChanged();
            return;
        }

        if (!sp.getBoolean(PREF_ENABLED, false)) {
            return;
        }
        if (expectedToken.isEmpty() || !expectedToken.equals(incomingToken)) {
            return;
        }

        if (ACTION_NEW_ENDPOINT.equals(action)) {
            String rawEndpoint = intent.getStringExtra(EXTRA_ENDPOINT);
            if (!isValidHttpsEndpoint(rawEndpoint)) {
                sp.edit().putString(PREF_ERROR, "invalid_https_endpoint").commit();
                MainActivity.onUnifiedPushStateChanged();
                return;
            }
            String cleanEndpoint = rawEndpoint.trim();
            sp.edit()
                    .putString(PREF_ENDPOINT, cleanEndpoint)
                    .putString(PREF_ERROR, "")
                    .commit();
            MainActivity.onUnifiedPushEndpointUpdated(cleanEndpoint);
            MainActivity.onUnifiedPushStateChanged();
            return;
        }

        if (ACTION_REGISTRATION_FAILED.equals(action)) {
            String reason = intent.getStringExtra(EXTRA_MESSAGE);
            String cleanReason = reason == null ? "registration_failed" : reason.trim();
            if (cleanReason.length() > 120) cleanReason = cleanReason.substring(0, 120);
            if (cleanReason.isEmpty()) cleanReason = "registration_failed";
            sp.edit().putString(PREF_ERROR, cleanReason).commit();
            MainActivity.onUnifiedPushStateChanged();
            return;
        }

        if (ACTION_MESSAGE.equals(action)) {
            // 仅触发静默唤醒拉取：严禁解析或打印任何推送载荷内容
            acquireShortWakeLock(app);
            boolean keepAlivePref = sp.getBoolean("keepalive_enabled", true);
            if (KeepAliveService.isRunning() || keepAlivePref) {
                KeepAliveService.start(app, "Chat for World", "收到唤醒信号 · 正在拉取加密消息");
            }
            MainActivity.getTransportManager().ensureConnectedOrHeartbeat(true);
            MainActivity.onUnifiedPushWake();
        }
    }

    private static void acquireShortWakeLock(Context app) {
        try {
            PowerManager pm = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cfw:up-wake");
                wl.setReferenceCounted(false);
                wl.acquire(WAKE_LOCK_TIMEOUT_MS);
            }
        } catch (Exception ignored) {}
    }
}
