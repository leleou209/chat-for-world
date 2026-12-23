package com.chatforworld.mobile;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.GradientDrawable;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.Locale;

final class AppLockHelper {
    interface Host {
        WebView getActiveWebView();
        boolean isWebViewRenderDead();
        void onAppLockUnlocked();
    }

    static final int DEVICE_CREDENTIAL_REQUEST = 1004;
    static final String PREF_PRIVACY_SCREEN = "privacy_screen";
    static final String PREF_APP_LOCK_MODE = "pref_app_lock_mode";
    static final String APP_LOCK_OFF = "off";
    static final String APP_LOCK_IMMEDIATE = "immediate";
    static final String APP_LOCK_1M = "1m";
    static final String APP_LOCK_5M = "5m";
    static final long APP_LOCK_1M_MS = 60_000L;
    static final long APP_LOCK_5M_MS = 300_000L;

    private static volatile boolean appLockSessionUnlocked = false;
    private static volatile long appLockLastBackgroundRealtimeMs = 0L;

    private View appLockOverlay;
    private TextView appLockStatusText;
    private Button appLockUnlockBtn;
    private volatile boolean appLocked = false;
    private volatile boolean showBackgroundShield = false;
    private volatile boolean appLockAuthInFlight = false;
    private volatile boolean appLockAuthUserCanceled = false;
    private CancellationSignal biometricCancelSignal = null;

    boolean isAppLocked() {
        return appLocked;
    }

    View buildAppLockOverlay(Activity activity, Host host) {
        LinearLayout overlay = new LinearLayout(activity);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER);
        overlay.setBackgroundColor(0xFF0F172A);
        overlay.setClickable(true);
        overlay.setFocusable(true);
        overlay.setVisibility(View.GONE);
        int pad = dp(activity, 32);
        overlay.setPadding(pad, pad, pad, pad);

        ImageView icon = new ImageView(activity);
        icon.setImageResource(R.mipmap.app_icon);
        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(dp(activity, 72), dp(activity, 72));
        iconLp.bottomMargin = dp(activity, 18);
        overlay.addView(icon, iconLp);

        TextView title = new TextView(activity);
        title.setText("Chat for World 已锁定");
        title.setTextColor(0xFFF8FAFC);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        titleLp.bottomMargin = dp(activity, 8);
        overlay.addView(title, titleLp);

        appLockStatusText = new TextView(activity);
        appLockStatusText.setText("请验证指纹、面容或设备锁屏密码以继续");
        appLockStatusText.setTextColor(0xFF94A3B8);
        appLockStatusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        appLockStatusText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        statusLp.bottomMargin = dp(activity, 24);
        overlay.addView(appLockStatusText, statusLp);

        appLockUnlockBtn = new Button(activity);
        appLockUnlockBtn.setText("验证解锁");
        appLockUnlockBtn.setTextColor(0xFFFFFFFF);
        appLockUnlockBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        appLockUnlockBtn.setAllCaps(false);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(0xFF11A8E8);
        btnBg.setCornerRadius(dp(activity, 24));
        appLockUnlockBtn.setBackground(btnBg);
        appLockUnlockBtn.setPadding(dp(activity, 28), dp(activity, 12), dp(activity, 28), dp(activity, 12));
        appLockUnlockBtn.setOnClickListener(v -> promptAppLockAuth(activity, host, true));
        overlay.addView(appLockUnlockBtn, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));
        appLockOverlay = overlay;
        return overlay;
    }

    private static int dp(Activity activity, int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, activity.getResources().getDisplayMetrics()));
    }

    static String normalizeAppLockMode(String raw) {
        if (raw == null) return APP_LOCK_OFF;
        String clean = raw.trim().toLowerCase(Locale.US);
        if (APP_LOCK_IMMEDIATE.equals(clean) || "0".equals(clean)) return APP_LOCK_IMMEDIATE;
        if (APP_LOCK_1M.equals(clean) || "60".equals(clean) || "60s".equals(clean)) return APP_LOCK_1M;
        if (APP_LOCK_5M.equals(clean) || "300".equals(clean) || "300s".equals(clean)) return APP_LOCK_5M;
        return APP_LOCK_OFF;
    }

    static long getAppLockTimeoutMs(String mode) {
        String clean = normalizeAppLockMode(mode);
        if (APP_LOCK_IMMEDIATE.equals(clean)) return 0L;
        if (APP_LOCK_1M.equals(clean)) return APP_LOCK_1M_MS;
        if (APP_LOCK_5M.equals(clean)) return APP_LOCK_5M_MS;
        return -1L;
    }

    static boolean shouldEngageAppLock(String rawMode, long lastBackgroundRealtimeMs, long nowRealtimeMs, boolean sessionUnlocked) {
        String mode = normalizeAppLockMode(rawMode);
        if (APP_LOCK_OFF.equals(mode)) return false;
        if (!sessionUnlocked) return true;
        if (APP_LOCK_IMMEDIATE.equals(mode)) return lastBackgroundRealtimeMs > 0L;
        long timeoutMs = getAppLockTimeoutMs(mode);
        if (timeoutMs < 0L) return false;
        if (lastBackgroundRealtimeMs <= 0L) return true;
        long elapsed = nowRealtimeMs - lastBackgroundRealtimeMs;
        return elapsed < 0L || elapsed >= timeoutMs;
    }

    static String getAppLockModePref(Context ctx) {
        if (ctx == null) return APP_LOCK_OFF;
        try {
            String raw = ctx.getApplicationContext()
                    .getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE)
                    .getString(PREF_APP_LOCK_MODE, APP_LOCK_OFF);
            return normalizeAppLockMode(raw);
        } catch (Exception ignored) {
            return APP_LOCK_OFF;
        }
    }

    static boolean canAuthenticateAppLock(Context ctx) {
        if (ctx == null) return false;
        try {
            KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
            if (km != null && km.isDeviceSecure()) {
                return true;
            }
            if (Build.VERSION.SDK_INT >= 30) {
                BiometricManager bm = (BiometricManager) ctx.getSystemService(Context.BIOMETRIC_SERVICE);
                if (bm != null) {
                    int res = bm.canAuthenticate(
                            BiometricManager.Authenticators.BIOMETRIC_WEAK
                                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                    return res == BiometricManager.BIOMETRIC_SUCCESS;
                }
            } else if (Build.VERSION.SDK_INT == 29) {
                BiometricManager bm = (BiometricManager) ctx.getSystemService(Context.BIOMETRIC_SERVICE);
                if (bm != null) {
                    return bm.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    static boolean isPrivacyScreenEnabled(Context ctx) {
        return ctx.getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE)
                .getBoolean(PREF_PRIVACY_SCREEN, false);
    }

    boolean setPrivacyScreen(Activity activity, boolean enabled) {
        activity.getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(PREF_PRIVACY_SCREEN, enabled).apply();
        activity.runOnUiThread(() -> applyWindowSecurityFlags(activity));
        return enabled;
    }

    void applyWindowSecurityFlags(Activity activity) {
        boolean prefSecure = isPrivacyScreenEnabled(activity);
        applyPrivacyScreenFlag(activity, prefSecure || appLocked);
    }

    private static void applyPrivacyScreenFlag(Activity activity, boolean enabled) {
        try {
            Window window = activity.getWindow();
            if (window == null) return;
            if (enabled) {
                window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            }
        } catch (Exception ignored) {}
    }

    void applyAppLockOverlayVisibility(Activity activity, WebView webView) {
        boolean showShield = appLocked || showBackgroundShield;
        if (appLockOverlay != null) {
            appLockOverlay.setVisibility(showShield ? View.VISIBLE : View.GONE);
            if (showShield) {
                appLockOverlay.bringToFront();
            }
        }
        if (appLockUnlockBtn != null) {
            appLockUnlockBtn.setVisibility(appLocked ? View.VISIBLE : View.GONE);
        }
        if (webView != null) {
            webView.setVisibility(showShield ? View.INVISIBLE : View.VISIBLE);
            webView.setImportantForAccessibility(showShield
                    ? View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                    : View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        }
        applyWindowSecurityFlags(activity);
    }

    void setAppLockedState(Activity activity, Host host, boolean locked, boolean triggerAuthPrompt) {
        appLocked = locked;
        if (!locked) {
            showBackgroundShield = false;
            appLockAuthInFlight = false;
            appLockAuthUserCanceled = false;
        } else if (appLockStatusText != null) {
            appLockStatusText.setText("请验证指纹、面容或设备锁屏密码以继续");
        }
        applyAppLockOverlayVisibility(activity, host.getActiveWebView());
        if (locked && triggerAuthPrompt && MainActivity.isCurrentlyInForeground()) {
            promptAppLockAuth(activity, host, false);
        }
    }

    boolean setAppLockMode(Activity activity, Host host, String mode) {
        String normalized = normalizeAppLockMode(mode);
        if (!APP_LOCK_OFF.equals(normalized) && !canAuthenticateAppLock(activity)) {
            return false;
        }
        activity.getSharedPreferences(MainActivity.APP_PREFS, Context.MODE_PRIVATE)
                .edit().putString(PREF_APP_LOCK_MODE, normalized).commit();
        if (APP_LOCK_OFF.equals(normalized)) {
            appLockSessionUnlocked = true;
            appLockLastBackgroundRealtimeMs = 0L;
            activity.runOnUiThread(() -> setAppLockedState(activity, host, false, false));
        } else {
            appLockSessionUnlocked = true;
            appLockLastBackgroundRealtimeMs = 0L;
            activity.runOnUiThread(() -> applyWindowSecurityFlags(activity));
        }
        return true;
    }

    void lockAppNow(Activity activity, Host host) {
        if (APP_LOCK_OFF.equals(getAppLockModePref(activity))) return;
        appLockSessionUnlocked = false;
        appLockLastBackgroundRealtimeMs = 0L;
        activity.runOnUiThread(() -> setAppLockedState(activity, host, true, true));
    }

    void handleCreate(Activity activity, Host host) {
        if (shouldEngageAppLock(getAppLockModePref(activity), appLockLastBackgroundRealtimeMs,
                SystemClock.elapsedRealtime(), appLockSessionUnlocked)) {
            setAppLockedState(activity, host, true, true);
        }
    }

    void handleResume(Activity activity, Host host, boolean fromSystemPicker) {
        String lockMode = getAppLockModePref(activity);
        if (APP_LOCK_OFF.equals(lockMode)) {
            appLockSessionUnlocked = true;
            appLockLastBackgroundRealtimeMs = 0L;
            if (appLocked || showBackgroundShield) {
                setAppLockedState(activity, host, false, false);
            }
        } else if (!fromSystemPicker && !appLockAuthInFlight
                && shouldEngageAppLock(lockMode, appLockLastBackgroundRealtimeMs,
                SystemClock.elapsedRealtime(), appLockSessionUnlocked)) {
            setAppLockedState(activity, host, true, true);
        } else if (appLocked) {
            applyAppLockOverlayVisibility(activity, host.getActiveWebView());
            if (!appLockAuthInFlight && !appLockAuthUserCanceled) {
                promptAppLockAuth(activity, host, false);
            }
        } else {
            showBackgroundShield = false;
            appLockLastBackgroundRealtimeMs = 0L;
            applyAppLockOverlayVisibility(activity, host.getActiveWebView());
        }
    }

    void handlePause(Activity activity, WebView webView, boolean suppressBgLockForSystemPicker) {
        if (!APP_LOCK_OFF.equals(getAppLockModePref(activity))
                && !appLockAuthInFlight
                && !suppressBgLockForSystemPicker) {
            if (appLockLastBackgroundRealtimeMs <= 0L) {
                appLockLastBackgroundRealtimeMs = SystemClock.elapsedRealtime();
            }
            showBackgroundShield = true;
            applyAppLockOverlayVisibility(activity, webView);
        }
    }

    void handleStop() {
        if (biometricCancelSignal != null) {
            try { biometricCancelSignal.cancel(); } catch (Exception ignored) {}
            biometricCancelSignal = null;
            appLockAuthInFlight = false;
        }
    }

    boolean handleActivityResult(Activity activity, Host host, int requestCode, int resultCode) {
        if (requestCode != DEVICE_CREDENTIAL_REQUEST) return false;
        appLockAuthInFlight = false;
        if (resultCode == Activity.RESULT_OK) {
            onAppLockAuthenticated(activity, host);
        } else {
            appLockAuthUserCanceled = true;
            if (appLockStatusText != null) {
                appLockStatusText.setText("已取消验证，点击下方按钮重试解锁");
            }
        }
        return true;
    }

    private void onAppLockAuthenticated(Activity activity, Host host) {
        appLockAuthInFlight = false;
        appLockAuthUserCanceled = false;
        appLockSessionUnlocked = true;
        appLockLastBackgroundRealtimeMs = 0L;
        if (biometricCancelSignal != null) {
            biometricCancelSignal = null;
        }
        setAppLockedState(activity, host, false, false);
        host.onAppLockUnlocked();
    }

    @SuppressWarnings("deprecation")
    private boolean launchDeviceCredentialFallback(Activity activity) {
        try {
            KeyguardManager km = (KeyguardManager) activity.getSystemService(Context.KEYGUARD_SERVICE);
            if (km == null || !km.isDeviceSecure()) return false;
            Intent intent = km.createConfirmDeviceCredentialIntent(
                    "解锁 Chat for World",
                    "请输入设备锁屏密码、图案或 PIN 以继续");
            if (intent == null) return false;
            appLockAuthInFlight = true;
            activity.startActivityForResult(intent, DEVICE_CREDENTIAL_REQUEST);
            return true;
        } catch (Exception ignored) {
            appLockAuthInFlight = false;
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    void promptAppLockAuth(Activity activity, Host host, boolean userInitiated) {
        if (!appLocked || activity.isFinishing() || activity.isDestroyed()) return;
        if (appLockAuthInFlight) return;
        if (!canAuthenticateAppLock(activity)) {
            onAppLockAuthenticated(activity, host);
            return;
        }
        if (!userInitiated && appLockAuthUserCanceled) return;

        appLockAuthUserCanceled = false;
        if (appLockStatusText != null) {
            appLockStatusText.setText("请验证指纹、面容或设备锁屏密码以继续");
        }

        if (Build.VERSION.SDK_INT >= 28) {
            try {
                if (Build.VERSION.SDK_INT >= 30) {
                    BiometricManager bm = (BiometricManager) activity.getSystemService(Context.BIOMETRIC_SERVICE);
                    int canAuth = bm == null ? BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE
                            : bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK
                                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                    if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
                        if (launchDeviceCredentialFallback(activity)) return;
                    }
                }
                BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
                        .setTitle("解锁 Chat for World")
                        .setSubtitle("验证生物识别或设备锁屏凭据");
                if (Build.VERSION.SDK_INT >= 30) {
                    builder.setAllowedAuthenticators(
                            BiometricManager.Authenticators.BIOMETRIC_WEAK
                                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                } else if (Build.VERSION.SDK_INT == 29) {
                    builder.setDeviceCredentialAllowed(true);
                } else {
                    builder.setNegativeButton("使用锁屏密码", activity.getMainExecutor(), (dialog, which) -> {
                        appLockAuthInFlight = false;
                        biometricCancelSignal = null;
                        if (!launchDeviceCredentialFallback(activity)) {
                            appLockAuthUserCanceled = true;
                        }
                    });
                }
                CancellationSignal signal = new CancellationSignal();
                biometricCancelSignal = signal;
                appLockAuthInFlight = true;
                builder.build().authenticate(signal, activity.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        activity.runOnUiThread(() -> onAppLockAuthenticated(activity, host));
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        activity.runOnUiThread(() -> {
                            if (appLockStatusText != null) {
                                appLockStatusText.setText("验证未通过，请重试");
                            }
                        });
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, CharSequence errString) {
                        activity.runOnUiThread(() -> {
                            appLockAuthInFlight = false;
                            biometricCancelSignal = null;
                            if (errorCode == BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS
                                    || errorCode == BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT
                                    || errorCode == BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE) {
                                if (launchDeviceCredentialFallback(activity)) return;
                            }
                            if (errorCode == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED
                                    || errorCode == BiometricPrompt.BIOMETRIC_ERROR_CANCELED) {
                                appLockAuthUserCanceled = true;
                            }
                            if (appLockStatusText != null) {
                                String msg = (errString != null && errString.length() > 0)
                                        ? String.valueOf(errString)
                                        : "已取消验证，点击下方按钮重试解锁";
                                appLockStatusText.setText(msg);
                            }
                        });
                    }
                });
                return;
            } catch (Exception ignored) {
                appLockAuthInFlight = false;
                biometricCancelSignal = null;
            }
        }
        launchDeviceCredentialFallback(activity);
    }
}
