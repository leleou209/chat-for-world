package com.chatforworld.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.Icon;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.RingtoneManager;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsAnimation;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int MEDIA_PERMISSION_REQUEST = 1002;
    private static final int NOTIFY_PERMISSION_REQUEST = 1003;
    private static final int DEVICE_CREDENTIAL_REQUEST = 1004;
    private static final String APP_ASSET_HOST = "appassets.androidplatform.net";
    private static final String KEYSTORE_ALIAS = "cfw.identity.v1";
    private static final String VAULT_KEYSTORE_ALIAS = "cfw.vault.v1";
    private static final String SECRET_PREFS = "cfw-native-secrets";
    static final String APP_PREFS = "cfw-native-prefs";
    private static final String PREF_KEEPALIVE_ENABLED = "keepalive_enabled";
    private static final String PREF_BOOT_AUTOSTART = "boot_autostart_enabled";
    private static final String PREF_PRIVACY_SCREEN = "privacy_screen";
    private static final String PREF_NOTIF_LOCKSCREEN_PRIVATE = "pref_notif_lockscreen_private";
    private static final String PREF_APP_LOCK_MODE = "pref_app_lock_mode";
    private static final String APP_LOCK_OFF = "off";
    private static final String APP_LOCK_IMMEDIATE = "immediate";
    private static final String APP_LOCK_1M = "1m";
    private static final String APP_LOCK_5M = "5m";
    private static final long APP_LOCK_1M_MS = 60_000L;
    private static final long APP_LOCK_5M_MS = 300_000L;
    private static final String PREF_PENDING_MARK_READ_IDS = "pending_mark_read_ids";
    private static final String PREF_PENDING_QUICK_REPLIES = "pending_quick_replies_encrypted";
    private static final String QUICK_REPLY_KEYSTORE_ALIAS = "cfw.quickreply.v1";
    private static final int MAX_DEEP_LINK_LENGTH = 8192;
    private static final int MAX_SHARED_FILES = 9;
    private static final int MAX_SHARED_TEXT_LENGTH = 16000;
    private static final long MAX_SHARED_FILE_BYTES = 16L * 1024L * 1024L;
    private static final long MAX_SHARED_BATCH_BYTES = 32L * 1024L * 1024L;
    private static final long SHARED_IN_STALE_MS = 30L * 60L * 1000L;
    private static final String SHARED_IN_DIR_NAME = "shared_in";
    private static final String CHANNEL_MSG_LEGACY = "cfw_msg_v1";
    private static final String CHANNEL_CALL_LEGACY = "cfw_call_v1";
    private static final String CHANNEL_MSG = "cfw_msg_v2";
    private static final String CHANNEL_CALL = "cfw_call_v2";
    private static final String CHANNEL_BADGE = "cfw_badge_v1";
    private static final String MSG_NOTIFY_GROUP = "cfw_msg_group";
    private static final String PREF_UNREAD_BADGE_COUNT = "pref_unread_badge_count";
    private static final String EXTRA_OPEN_CHAT_ID = "cfw_open_chat_id";
    private static final int MSG_SUMMARY_NOTIFY_ID = 2998;
    private static final int CALL_NOTIFY_ID = 2999;
    private static final long MAX_UPDATE_APK_BYTES = 256L * 1024L * 1024L;
    private static final AtomicInteger NOTIFY_ID = new AtomicInteger(2000);
    private static final AtomicBoolean UPDATE_DOWNLOAD_IN_FLIGHT = new AtomicBoolean(false);
    private static final Set<Integer> ACTIVE_MSG_NOTIFY_IDS = Collections.synchronizedSet(new HashSet<>());
    private static volatile int currentUnreadBadgeCount = 0;
    private static final NativeTransportManager TRANSPORT_MANAGER = new NativeTransportManager();
    private static volatile WeakReference<MainActivity> activeInstance = new WeakReference<>(null);
    private static volatile boolean currentlyInForeground = false;
    private static volatile boolean appLockSessionUnlocked = false;
    private static volatile long appLockLastBackgroundRealtimeMs = 0L;

    private FrameLayout rootLayout;
    private View appLockOverlay;
    private TextView appLockStatusText;
    private Button appLockUnlockBtn;
    private volatile boolean appLocked = false;
    private volatile boolean appLockAuthInFlight = false;
    private volatile boolean appLockAuthUserCanceled = false;
    private volatile boolean suppressBgLockForSystemPicker = false;
    private CancellationSignal biometricCancelSignal = null;
    private WebView webView;
    private volatile boolean webViewRenderDead = false;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingWebPermission;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private final Handler networkHandler = new Handler(Looper.getMainLooper());
    private final Object networkNotifyLock = new Object();
    private Runnable pendingNetworkNotify = null;
    private volatile Boolean lastReportedOnline = null;
    private volatile String lastReportedTransport = null;
    private volatile String pendingOpenChatId = null;
    private volatile String pendingDeepLinkUrl = null;
    private final Object pendingShareLock = new Object();
    private volatile String pendingSharePayloadJson = null;
    private volatile WindowInsets latestDecorInsets = null;
    private volatile int lastDispatchedImeHeightPx = -1;
    private volatile int lastDispatchedImeOffsetPx = -1;
    private volatile boolean lastDispatchedImeVisible = false;
    private volatile boolean lastDispatchedImeAnimating = false;
    private PowerManager.WakeLock rxWakeLock;

    public static boolean isCurrentlyInForeground() {
        return currentlyInForeground;
    }

    public static NativeTransportManager getTransportManager() {
        return TRANSPORT_MANAGER;
    }

    public static void onKeepAliveTick() {
        // 类 :MSF 原生直驱：先推进原生智慧心跳或直接拉起已断通道重连（不依赖 WebView 存活）
        TRANSPORT_MANAGER.ensureConnectedOrHeartbeat(false);
        MainActivity inst = activeInstance.get();
        if (inst == null || inst.isFinishing() || inst.isDestroyed() || inst.webViewRenderDead) return;
        WebView wv = inst.webView;
        if (wv == null) return;
        wv.post(() -> {
            try {
                if (inst.webViewRenderDead || inst.webView == null) return;
                wv.resumeTimers();
                wv.evaluateJavascript(
                        "window.MobileNet && window.MobileNet.backgroundTick && window.MobileNet.backgroundTick()",
                        null);
            } catch (Exception ignored) {}
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
        initRootContainer();
        installImeInsetsObserver();
        applyWindowSecurityFlags();

        currentUnreadBadgeCount = Math.max(0, getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                .getInt(PREF_UNREAD_BADGE_COUNT, 0));
        KeepAliveService.setUnreadCount(this, currentUnreadBadgeCount);
        ensureNotificationChannels();
        activeInstance = new WeakReference<>(this);
        handleLaunchIntent(getIntent(), false);
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        registerNetworkCallback();
        initWebView(true);
        if (shouldEngageAppLock(getAppLockModePref(this), appLockLastBackgroundRealtimeMs, SystemClock.elapsedRealtime(), appLockSessionUnlocked)) {
            setAppLockedState(true, true);
        }
    }

    private void initRootContainer() {
        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(0xFF0F172A);
        appLockOverlay = buildAppLockOverlay();
        rootLayout.addView(appLockOverlay, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(rootLayout);
    }

    private void installImeInsetsObserver() {
        Window win = getWindow();
        final View decor = win != null ? win.getDecorView() : null;
        if (decor == null) return;
        decor.setOnApplyWindowInsetsListener((v, insets) -> {
            latestDecorInsets = insets;
            dispatchImeInsetsFromDecor(insets, false);
            return v.onApplyWindowInsets(insets);
        });
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            decor.setWindowInsetsAnimationCallback(new WindowInsetsAnimation.Callback(
                    WindowInsetsAnimation.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
                @Override
                public WindowInsetsAnimation.Bounds onStart(
                        WindowInsetsAnimation animation,
                        WindowInsetsAnimation.Bounds bounds) {
                    if (animation != null && (animation.getTypeMask() & WindowInsets.Type.ime()) != 0) {
                        WindowInsets cur = decor.getRootWindowInsets();
                        if (cur != null) {
                            latestDecorInsets = cur;
                            dispatchImeInsetsFromDecor(cur, true);
                        }
                    }
                    return super.onStart(animation, bounds);
                }

                @Override
                public WindowInsets onProgress(
                        WindowInsets insets,
                        List<WindowInsetsAnimation> runningAnimations) {
                    latestDecorInsets = insets;
                    boolean imeAnim = false;
                    if (runningAnimations != null) {
                        for (WindowInsetsAnimation anim : runningAnimations) {
                            if (anim != null && (anim.getTypeMask() & WindowInsets.Type.ime()) != 0) {
                                imeAnim = true;
                                break;
                            }
                        }
                    }
                    if (imeAnim) {
                        dispatchImeInsetsFromDecor(insets, true);
                    }
                    return insets;
                }

                @Override
                public void onEnd(WindowInsetsAnimation animation) {
                    super.onEnd(animation);
                    if (animation != null && (animation.getTypeMask() & WindowInsets.Type.ime()) != 0) {
                        WindowInsets cur = decor.getRootWindowInsets();
                        if (cur != null) {
                            latestDecorInsets = cur;
                            dispatchImeInsetsFromDecor(cur, false);
                        }
                    }
                }
            });
        }
        if (rootLayout != null) {
            rootLayout.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
                if ((bottom - top) != (oldBottom - oldTop) && latestDecorInsets != null) {
                    v.post(() -> {
                        if (latestDecorInsets != null) {
                            dispatchImeInsetsFromDecor(latestDecorInsets, lastDispatchedImeAnimating);
                        }
                    });
                }
            });
        }
    }

    private void dispatchImeInsetsFromDecor(WindowInsets insets, boolean animating) {
        if (insets == null || isFinishing() || isDestroyed()) return;
        Window win = getWindow();
        View decor = win != null ? win.getDecorView() : null;
        if (decor == null) return;
        int imeBottomPx;
        int navBottomPx;
        int sysTopPx;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            imeBottomPx = insets.getInsets(WindowInsets.Type.ime()).bottom;
            navBottomPx = insets.getInsets(WindowInsets.Type.navigationBars()).bottom;
            sysTopPx = insets.getInsets(WindowInsets.Type.statusBars() | WindowInsets.Type.displayCutout()).top;
        } else {
            int sysBottom = insets.getSystemWindowInsetBottom();
            int stableBottom = insets.getStableInsetBottom();
            navBottomPx = stableBottom;
            sysTopPx = insets.getSystemWindowInsetTop();
            int diff = Math.max(0, sysBottom - stableBottom);
            imeBottomPx = diff > dp(80) ? sysBottom : 0;
        }
        int effectiveImePx = Math.max(0, imeBottomPx - navBottomPx);
        int decorH = decor.getHeight();
        int rootH = rootLayout != null ? rootLayout.getHeight() : 0;
        int consumedByResizePx = (decorH > 0 && rootH > 0)
                ? Math.max(0, (decorH - sysTopPx - navBottomPx) - rootH)
                : 0;
        int residualImePx = Math.max(0, effectiveImePx - consumedByResizePx);

        float density = Math.max(0.5f, getResources().getDisplayMetrics().density);
        int imeHeightCss = Math.max(0, Math.round(effectiveImePx / density));
        int imeOffsetCss = Math.max(0, Math.round(residualImePx / density));
        boolean imeVisible = imeHeightCss > 0;

        if (imeHeightCss == lastDispatchedImeHeightPx
                && imeOffsetCss == lastDispatchedImeOffsetPx
                && imeVisible == lastDispatchedImeVisible
                && animating == lastDispatchedImeAnimating) {
            return;
        }
        lastDispatchedImeHeightPx = imeHeightCss;
        lastDispatchedImeOffsetPx = imeOffsetCss;
        lastDispatchedImeVisible = imeVisible;
        lastDispatchedImeAnimating = animating;

        final WebView wv = this.webView;
        if (wv == null || webViewRenderDead) return;
        final String script = "if(window.__cfwNativeImeInsets){window.__cfwNativeImeInsets("
                + imeHeightCss + "," + imeOffsetCss + "," + (imeVisible ? "true" : "false")
                + "," + (animating ? "true" : "false") + ");}"
                + "else{var r=document.documentElement;if(r){"
                + "r.style.setProperty('--cfw-ime-height','" + imeHeightCss + "px');"
                + "r.style.setProperty('--cfw-ime-offset','" + imeOffsetCss + "px');"
                + "r.classList.toggle('cfw-ime-open'," + (imeVisible ? "true" : "false") + ");"
                + "r.classList.toggle('cfw-ime-animating'," + (animating ? "true" : "false") + ");"
                + "}}";
        wv.post(() -> {
            WebView activeWv = this.webView;
            if (activeWv != null && !webViewRenderDead && !isFinishing() && !isDestroyed()) {
                try {
                    activeWv.evaluateJavascript(script, null);
                } catch (Exception ignored) {}
            }
        });
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private View buildAppLockOverlay() {
        LinearLayout overlay = new LinearLayout(this);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER);
        overlay.setBackgroundColor(0xFF0F172A);
        overlay.setClickable(true);
        overlay.setFocusable(true);
        overlay.setVisibility(View.GONE);
        int pad = dp(32);
        overlay.setPadding(pad, pad, pad, pad);

        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.app_icon);
        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(dp(72), dp(72));
        iconLp.bottomMargin = dp(18);
        overlay.addView(icon, iconLp);

        TextView title = new TextView(this);
        title.setText("Chat for World 已锁定");
        title.setTextColor(0xFFF8FAFC);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        titleLp.bottomMargin = dp(8);
        overlay.addView(title, titleLp);

        appLockStatusText = new TextView(this);
        appLockStatusText.setText("请验证指纹、面容或设备锁屏密码以继续");
        appLockStatusText.setTextColor(0xFF94A3B8);
        appLockStatusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        appLockStatusText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams statusLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        statusLp.bottomMargin = dp(24);
        overlay.addView(appLockStatusText, statusLp);

        appLockUnlockBtn = new Button(this);
        appLockUnlockBtn.setText("验证解锁");
        appLockUnlockBtn.setTextColor(0xFFFFFFFF);
        appLockUnlockBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        appLockUnlockBtn.setAllCaps(false);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(0xFF11A8E8);
        btnBg.setCornerRadius(dp(24));
        appLockUnlockBtn.setBackground(btnBg);
        appLockUnlockBtn.setPadding(dp(28), dp(12), dp(28), dp(12));
        appLockUnlockBtn.setOnClickListener(v -> promptAppLockAuth(true));
        overlay.addView(appLockUnlockBtn, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT));
        return overlay;
    }

    private void initWebView(boolean clearHttpCache) {
        if (webView != null) {
            try {
                if (rootLayout != null) rootLayout.removeView(webView);
                webView.destroy();
            } catch (Exception ignored) {}
            webView = null;
        }
        webViewRenderDead = false;
        webView = new WebView(this);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        final boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        NativeWsClient.setAllowEmulatorLoopback(debuggable);
        NativeHttpClient.setAllowLocalDebugHttp(debuggable);
        if (debuggable) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        // 页面固定为 https://appassets.androidplatform.net；联调本地 http 后端（10.0.2.2 / adb reverse）
        // 属跨协议混合内容，默认被 WebView 拦截。仅在 debug 构建放行，release 维持默认禁 mixed content。
        if (debuggable) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        // The system picker returns content:// URIs. Keep content access enabled so
        // WebView can stream the selected file; the picker still grants one URI only.
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        CookieManager.getInstance().setAcceptCookie(true);
        webView.addJavascriptInterface(new NativeSecretBridge(this), "CfwNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // 冷启动：页面 JS 就绪后再派发一次缓存的 cfw:// Deep Link 与系统分享（consume 接口仍是原子兜底）
                if (pendingDeepLinkUrl != null) dispatchPendingDeepLink();
                if (pendingSharePayloadJson != null) dispatchPendingShare();
                if (latestDecorInsets != null) {
                    lastDispatchedImeHeightPx = -1;
                    dispatchImeInsetsFromDecor(latestDecorInsets, false);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request == null ? null : request.getUrl();
                if (uri != null && APP_ASSET_HOST.equals(uri.getHost())) {
                    return false;
                }
                // 阻止 WebView 顶层跳转到外部未知站点（防止外部页面访问 CfwNative JSBridge）
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                WebResourceResponse asset = loadBundledAsset(uri);
                if (asset != null) return asset;
                return null;
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                boolean didCrash = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && detail != null && detail.didCrash();
                Log.w("CfwNative", "WebView render process gone (didCrash=" + didCrash
                        + ", fg=" + currentlyInForeground + ") — keeping native transport alive & scheduling recovery");
                webViewRenderDead = true;
                if (view == webView) {
                    webView = null;
                }
                try { view.destroy(); } catch (Exception ignored) {}
                // 前台立即重建避免白屏卡死；后台暂不抢占内存，由 KeepAliveService + NativeTransportManager 缓冲消息，
                // 用户点回 App 时在 onResume() 瞬间重建并无缝接管已存活的原生 WebSocket！
                if (currentlyInForeground && !isFinishing() && !isDestroyed()) {
                    runOnUiThread(() -> {
                        if (!isFinishing() && !isDestroyed() && webView == null) {
                            initWebView(false);
                        }
                    });
                }
                return true;
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams params) {
                if (filePathCallback != null) {
                    try { filePathCallback.onReceiveValue(null); } catch (Exception ignored) {}
                    filePathCallback = null;
                }
                filePathCallback = callback;

                boolean allowMultiple = params != null
                        && params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE;
                String[] rawAcceptTypes = params != null ? params.getAcceptTypes() : null;
                List<String> tokens = new ArrayList<>();
                if (rawAcceptTypes != null) {
                    for (String entry : rawAcceptTypes) {
                        if (entry == null) continue;
                        for (String part : entry.split(",")) {
                            String clean = part.trim().toLowerCase(Locale.US);
                            if (!clean.isEmpty()) {
                                tokens.add(clean);
                            }
                        }
                    }
                }

                boolean imageOnly = !tokens.isEmpty();
                boolean hasWildcardOrExtension = false;
                List<String> validMimeTypes = new ArrayList<>();
                for (String token : tokens) {
                    boolean isImageToken = token.startsWith("image/")
                            || ".png".equals(token)
                            || ".jpg".equals(token)
                            || ".jpeg".equals(token)
                            || ".webp".equals(token)
                            || ".gif".equals(token)
                            || ".bmp".equals(token)
                            || ".heic".equals(token)
                            || ".heif".equals(token)
                            || ".avif".equals(token);
                    if (!isImageToken) {
                        imageOnly = false;
                    }
                    if ("*/*".equals(token) || token.startsWith(".")) {
                        hasWildcardOrExtension = true;
                    } else if (token.indexOf('/') > 0 && !validMimeTypes.contains(token)) {
                        validMimeTypes.add(token);
                    }
                }

                Intent primary;
                if (imageOnly) {
                    Intent imgIntent = new Intent(Intent.ACTION_GET_CONTENT);
                    imgIntent.addCategory(Intent.CATEGORY_OPENABLE);
                    imgIntent.setType("image/*");
                    if (allowMultiple) {
                        imgIntent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    imgIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    primary = Intent.createChooser(imgIntent, "选择图片");
                    primary.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } else {
                    primary = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    primary.addCategory(Intent.CATEGORY_OPENABLE);
                    primary.setType("*/*");
                    if (!hasWildcardOrExtension && !validMimeTypes.isEmpty()) {
                        primary.putExtra(Intent.EXTRA_MIME_TYPES, validMimeTypes.toArray(new String[0]));
                    }
                    if (allowMultiple) {
                        primary.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    primary.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                }

                try {
                    suppressBgLockForSystemPicker = true;
                    startActivityForResult(primary, FILE_CHOOSER_REQUEST);
                    return true;
                } catch (Exception primaryErr) {
                    suppressBgLockForSystemPicker = false;
                    Log.w("CfwNative", "primary file chooser failed: " + primaryErr.getMessage());
                }

                try {
                    Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                    fallback.addCategory(Intent.CATEGORY_OPENABLE);
                    fallback.setType(imageOnly ? "image/*" : "*/*");
                    if (allowMultiple) {
                        fallback.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    fallback.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    suppressBgLockForSystemPicker = true;
                    startActivityForResult(fallback, FILE_CHOOSER_REQUEST);
                    return true;
                } catch (Exception fallbackErr) {
                    suppressBgLockForSystemPicker = false;
                    Log.w("CfwNative", "fallback file chooser failed: " + fallbackErr.getMessage());
                }

                if (imageOnly) {
                    try {
                        Intent universal = new Intent(Intent.ACTION_GET_CONTENT);
                        universal.addCategory(Intent.CATEGORY_OPENABLE);
                        universal.setType("*/*");
                        if (allowMultiple) {
                            universal.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                        }
                        universal.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        suppressBgLockForSystemPicker = true;
                        startActivityForResult(universal, FILE_CHOOSER_REQUEST);
                        return true;
                    } catch (Exception universalErr) {
                        suppressBgLockForSystemPicker = false;
                        Log.w("CfwNative", "universal file chooser failed: " + universalErr.getMessage());
                    }
                }

                filePathCallback = null;
                if (callback != null) {
                    try { callback.onReceiveValue(null); } catch (Exception ignored) {}
                }
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> handleWebPermissionRequest(request));
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                String msg = message == null ? "" : String.valueOf(message.message());
                if (msg.contains("[CFW-WS]")) {
                    Log.i("CfwWeb", msg + " @" + message.lineNumber());
                } else {
                    Log.d("CfwWeb", msg + " @" + message.lineNumber());
                }
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("Chat for World")
                        .setMessage(message)
                        .setPositiveButton("确定", (d, w) -> result.confirm())
                        .setNegativeButton("取消", (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, final JsPromptResult result) {
                final EditText input = new EditText(MainActivity.this);
                input.setText(defaultValue != null ? defaultValue : "");
                input.setSingleLine(true);
                int pad = (int) (18 * getResources().getDisplayMetrics().density);
                input.setPadding(pad, pad / 2, pad, pad / 2);
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("Chat for World")
                        .setMessage(message)
                        .setView(input)
                        .setPositiveButton("确定", (d, w) -> result.confirm(String.valueOf(input.getText())))
                        .setNegativeButton("取消", (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }
        });
        // Use a secure virtual origin so the page can call the HTTPS Worker normally.
        // 清理 WebView HTTP 缓存（不影响 localStorage/IndexedDB/Keystore 保险库），确保每次覆盖安装后立刻加载最新 APK 资产
        if (clearHttpCache) {
            try { webView.clearCache(true); } catch (Exception ignored) {}
        }
        webView.loadUrl("https://" + APP_ASSET_HOST + "/assets/index.html");
        if (rootLayout == null) {
            initRootContainer();
        }
        rootLayout.addView(webView, 0, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        if (appLockOverlay != null) {
            appLockOverlay.bringToFront();
        }
        applyAppLockOverlayVisibility();
    }

    /**
     * Small synchronous bridge used only for encrypting the WebView identity at rest.
     * The WebView still owns the protocol objects; Android Keystore only protects the
     * serialized private JWK so a normal localStorage dump does not reveal it.
     */
    private static final class NativeSecretBridge {
        private final MainActivity activity;
        private final Context context;

        NativeSecretBridge(MainActivity activity) {
            this.activity = activity;
            this.context = activity.getApplicationContext();
        }

        @JavascriptInterface
        public String loadSecret(String name) {
            if (!validName(name)) return "";
            String packed = context.getSharedPreferences(SECRET_PREFS, Context.MODE_PRIVATE)
                    .getString(name, null);
            if (packed == null || packed.isEmpty()) return "";
            try {
                byte[] value = Base64.decode(packed, Base64.NO_WRAP);
                if (value.length <= 12) return "";
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(),
                        new GCMParameterSpec(128, value, 0, 12));
                return new String(cipher.doFinal(value, 12, value.length - 12), StandardCharsets.UTF_8);
            } catch (Exception error) {
                Log.w("CfwNative", "native secret could not be decrypted");
                return "";
            }
        }

        @JavascriptInterface
        public boolean saveSecret(String name, String clearValue) {
            if (!validName(name) || clearValue == null || clearValue.length() > 1024 * 1024) return false;
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
                byte[] encrypted = cipher.doFinal(clearValue.getBytes(StandardCharsets.UTF_8));
                byte[] packed = new byte[12 + encrypted.length];
                System.arraycopy(cipher.getIV(), 0, packed, 0, 12);
                System.arraycopy(encrypted, 0, packed, 12, encrypted.length);
                return context.getSharedPreferences(SECRET_PREFS, Context.MODE_PRIVATE)
                        .edit().putString(name, Base64.encodeToString(packed, Base64.NO_WRAP)).commit();
            } catch (Exception error) {
                Log.w("CfwNative", "native secret could not be saved");
                return false;
            }
        }

        @JavascriptInterface
        public boolean saveImage(String dataUrl, String fileName) {
            try {
                if (dataUrl == null || !dataUrl.startsWith("data:image/")) return false;
                int comma = dataUrl.indexOf(',');
                if (comma <= 0) return false;
                byte[] bytes = Base64.decode(dataUrl.substring(comma + 1), Base64.NO_WRAP);
                if (bytes.length == 0 || bytes.length > 64 * 1024 * 1024) return false;
                String mime = dataUrl.substring(5, comma);
                int semi = mime.indexOf(';');
                if (semi > 0) mime = mime.substring(0, semi);
                if (!mime.contains("/")) mime = "image/jpeg";
                String safeName = (fileName == null || fileName.trim().isEmpty())
                        ? "cfw-image." + (mime.endsWith("png") ? "png" : "jpg")
                        : fileName.trim().replaceAll("[\\\\/:*?\"<>|]", "_");
                ContentResolver resolver = context.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, safeName);
                values.put(MediaStore.Images.Media.MIME_TYPE, mime);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    values.put(MediaStore.Images.Media.RELATIVE_PATH,
                            Environment.DIRECTORY_PICTURES + "/Chat for World");
                }
                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) return false;
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) return false;
                    out.write(bytes);
                    out.flush();
                }
                return true;
            } catch (Exception error) {
                Log.w("CfwNative", "image could not be saved");
                return false;
            }
        }

        @JavascriptInterface
        public boolean removeSecret(String name) {
            if (!validName(name)) return false;
            SharedPreferences preferences = context.getSharedPreferences(SECRET_PREFS, Context.MODE_PRIVATE);
            boolean removed = preferences.edit().remove(name).commit();
            if (removed && preferences.getAll().isEmpty()) {
                try {
                    KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
                    keyStore.load(null);
                    if (keyStore.containsAlias(KEYSTORE_ALIAS)) keyStore.deleteEntry(KEYSTORE_ALIAS);
                } catch (Exception error) {
                    Log.w("CfwNative", "native identity key could not be removed");
                }
            }
            return removed;
        }

        @JavascriptInterface
        public String saveDownload(String filename, String mimeType, String base64Payload) {
            if (filename == null || base64Payload == null || base64Payload.isEmpty()) return "";
            String safeName = filename.replaceAll("[^A-Za-z0-9._\\u4e00-\\u9fa5-]", "_");
            if (safeName.isEmpty()) safeName = "cfw-file.bin";
            String safeMime = (mimeType == null || mimeType.trim().isEmpty()) ? "application/octet-stream" : mimeType.trim();
            try {
                byte[] bytes = Base64.decode(base64Payload, Base64.DEFAULT);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(android.provider.MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(android.provider.MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(android.provider.MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/chat-for-world");
                    ContentResolver resolver = context.getContentResolver();
                    Uri uri = resolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return "";
                    try (OutputStream out = resolver.openOutputStream(uri)) {
                        if (out == null) return "";
                        out.write(bytes);
                        out.flush();
                    }
                    return "Downloads/chat-for-world/" + safeName;
                }
                java.io.File dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) dir = context.getFilesDir();
                java.io.File outFile = new java.io.File(dir, safeName);
                try (java.io.FileOutputStream fos = new java.io.FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                return outFile.getAbsolutePath();
            } catch (Exception error) {
                Log.w("CfwNative", "saveDownload failed: " + error.getMessage());
                return "";
            }
        }

        private static boolean validName(String name) {
            return name != null && name.matches("[A-Za-z0-9._-]{1,64}");
        }

        private File vaultDir() {
            File dir = new File(context.getFilesDir(), "cfw-vault");
            if (!dir.exists()) dir.mkdirs();
            return dir;
        }

        /**
         * 原生 Keystore AES-256-GCM 加密持久化底座（独立于 WebView localStorage/IndexedDB）。
         * 避免 Android 存储紧张或 WebView 升级时驱逐账号、凭证、好友和消息账本。
         */
        @JavascriptInterface
        public boolean vaultSet(String key, String clearJson) {
            if (!validName(key) || clearJson == null || clearJson.length() > 16 * 1024 * 1024) return false;
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey(VAULT_KEYSTORE_ALIAS));
                byte[] encrypted = cipher.doFinal(clearJson.getBytes(StandardCharsets.UTF_8));
                byte[] packed = new byte[12 + encrypted.length];
                System.arraycopy(cipher.getIV(), 0, packed, 0, 12);
                System.arraycopy(encrypted, 0, packed, 12, encrypted.length);
                File dir = vaultDir();
                File target = new File(dir, key + ".enc");
                File tmp = new File(dir, key + ".enc.tmp");
                File bak = new File(dir, key + ".enc.bak");
                try (FileOutputStream fos = new FileOutputStream(tmp)) {
                    fos.write(packed);
                    fos.flush();
                    fos.getFD().sync();
                }
                if (bak.exists()) bak.delete();
                if (target.exists() && !target.renameTo(bak)) {
                    // fallback if renameTo bak failed
                    target.delete();
                }
                if (!tmp.renameTo(target)) {
                    if (bak.exists()) bak.renameTo(target);
                    return false;
                }
                if (bak.exists()) bak.delete();
                return true;
            } catch (Exception error) {
                Log.w("CfwNative", "vaultSet failed: " + error.getMessage());
                return false;
            }
        }

        private String decryptVaultFile(File file, String alias) {
            if (!file.exists() || !file.isFile()) return "";
            try (FileInputStream fis = new FileInputStream(file);
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
                byte[] value = bos.toByteArray();
                if (value.length <= 12) return "";
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(alias),
                        new GCMParameterSpec(128, value, 0, 12));
                return new String(cipher.doFinal(value, 12, value.length - 12), StandardCharsets.UTF_8);
            } catch (Exception ignored) {
                return "";
            }
        }

        @JavascriptInterface
        public String vaultGet(String key) {
            if (!validName(key)) return "";
            File dir = vaultDir();
            File target = new File(dir, key + ".enc");
            File bak = new File(dir, key + ".enc.bak");
            String res = decryptVaultFile(target, VAULT_KEYSTORE_ALIAS);
            if (!res.isEmpty()) return res;
            // 兼容旧版共享 alias 加密过的 vault 文件（首次读取后下次保存自动迁到 VAULT_KEYSTORE_ALIAS）
            res = decryptVaultFile(target, KEYSTORE_ALIAS);
            if (!res.isEmpty()) return res;
            res = decryptVaultFile(bak, VAULT_KEYSTORE_ALIAS);
            return res;
        }

        @JavascriptInterface
        public boolean vaultDelete(String key) {
            if (!validName(key)) return false;
            File dir = vaultDir();
            File target = new File(dir, key + ".enc");
            File bak = new File(dir, key + ".enc.bak");
            if (bak.exists()) bak.delete();
            return !target.exists() || target.delete();
        }

        @JavascriptInterface
        public boolean notify(String title, String body, String kind) {
            return notifyChat("", title, body, kind, 1);
        }

        @JavascriptInterface
        public boolean notifyChat(String chatId, String title, String body, String kind, int unreadCount) {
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

        @JavascriptInterface
        public void cancelNotification(String chatId) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return;
                if ("call".equals(chatId)) {
                    nm.cancel(CALL_NOTIFY_ID);
                    return;
                }
                if (chatId == null || chatId.trim().isEmpty()) {
                    clearAllMessageNotifications();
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

        @JavascriptInterface
        public void clearAllMessageNotifications() {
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

        @JavascriptInterface
        public boolean setUnreadBadgeCount(int count) {
            syncUnreadBadgeCount(context, count);
            return true;
        }

        @JavascriptInterface
        public int getUnreadBadgeCount() {
            return currentUnreadBadgeCount;
        }

        @JavascriptInterface
        public boolean isForeground() {
            return currentlyInForeground;
        }

        @JavascriptInterface
        public String consumePendingChatId() {
            String id = activity.pendingOpenChatId;
            activity.pendingOpenChatId = null;
            return id == null ? "" : id;
        }

        @JavascriptInterface
        public String consumePendingDeepLink() {
            String url = activity.pendingDeepLinkUrl;
            activity.pendingDeepLinkUrl = null;
            return url == null ? "" : url;
        }

        @JavascriptInterface
        public String consumePendingMarkReadIds() {
            return consumePendingMarkReadQueueJson(context);
        }

        @JavascriptInterface
        public String consumePendingQuickReplies() {
            return consumePendingQuickRepliesJson(context);
        }

        @JavascriptInterface
        public String consumePendingShare() {
            synchronized (activity.pendingShareLock) {
                String json = activity.pendingSharePayloadJson;
                activity.pendingSharePayloadJson = null;
                return json == null ? "" : json;
            }
        }

        @JavascriptInterface
        public String readSharedFileBase64(String fileRef) {
            if (!isValidShareRef(fileRef)) return "";
            File sharedDir = getSharedInDir(context);
            File target = new File(sharedDir, fileRef);
            try {
                String dirCanon = sharedDir.getCanonicalPath() + File.separator;
                String targetCanon = target.getCanonicalPath();
                if (!targetCanon.startsWith(dirCanon) || !target.exists() || !target.isFile()) {
                    return "";
                }
                long len = target.length();
                if (len <= 0L || len > MAX_SHARED_FILE_BYTES) {
                    return "";
                }
                byte[] buf = new byte[16 * 1024];
                ByteArrayOutputStream bos = new ByteArrayOutputStream((int) Math.min(len, 1024L * 1024L));
                try (FileInputStream fis = new FileInputStream(target)) {
                    int n;
                    long total = 0L;
                    while ((n = fis.read(buf)) > 0) {
                        total += n;
                        if (total > MAX_SHARED_FILE_BYTES) {
                            return "";
                        }
                        bos.write(buf, 0, n);
                    }
                }
                return Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
            } catch (Exception err) {
                Log.w("CfwNative", "readSharedFileBase64 failed");
                return "";
            } finally {
                try {
                    if (target.exists()) target.delete();
                } catch (Exception ignored) {}
            }
        }

        @JavascriptInterface
        public void clearPendingShareFiles() {
            synchronized (activity.pendingShareLock) {
                activity.pendingSharePayloadJson = null;
            }
            wipeSharedInDir(context, null, true);
        }

        @JavascriptInterface
        public boolean setNotifyPrivacyMode(boolean enabled) {
            context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .edit().putBoolean(PREF_NOTIF_LOCKSCREEN_PRIVATE, enabled).apply();
            return enabled;
        }

        @JavascriptInterface
        public boolean getNotifyPrivacyMode() {
            return isNotifyPrivacyModeEnabled(context);
        }

        @JavascriptInterface
        public boolean setPrivacyScreen(boolean enabled) {
            context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .edit().putBoolean(PREF_PRIVACY_SCREEN, enabled).apply();
            activity.runOnUiThread(activity::applyWindowSecurityFlags);
            return enabled;
        }

        @JavascriptInterface
        public boolean isPrivacyScreenEnabled() {
            return context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .getBoolean(PREF_PRIVACY_SCREEN, false);
        }

        @JavascriptInterface
        public String getAppLockMode() {
            return getAppLockModePref(context);
        }

        @JavascriptInterface
        public boolean isAppLockAvailable() {
            return activity.canAuthenticateAppLock();
        }

        @JavascriptInterface
        public boolean setAppLockMode(String mode) {
            String normalized = normalizeAppLockMode(mode);
            if (!APP_LOCK_OFF.equals(normalized) && !activity.canAuthenticateAppLock()) {
                return false;
            }
            context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .edit().putString(PREF_APP_LOCK_MODE, normalized).commit();
            if (APP_LOCK_OFF.equals(normalized)) {
                appLockSessionUnlocked = true;
                appLockLastBackgroundRealtimeMs = 0L;
                activity.runOnUiThread(() -> activity.setAppLockedState(false, false));
            } else {
                appLockSessionUnlocked = true;
                appLockLastBackgroundRealtimeMs = 0L;
                activity.runOnUiThread(activity::applyWindowSecurityFlags);
            }
            return true;
        }

        @JavascriptInterface
        public void lockAppNow() {
            if (APP_LOCK_OFF.equals(getAppLockModePref(context))) return;
            appLockSessionUnlocked = false;
            appLockLastBackgroundRealtimeMs = 0L;
            activity.runOnUiThread(() -> activity.setAppLockedState(true, true));
        }

        @JavascriptInterface
        public boolean setKeepAliveMode(String mode) {
            return KeepAliveService.setKeepAliveMode(context, mode);
        }

        @JavascriptInterface
        public String getKeepAliveMode() {
            return KeepAliveService.getKeepAliveMode(context);
        }

        @JavascriptInterface
        public boolean setKeepAliveEnabled(boolean enabled) {
            context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .edit().putBoolean(PREF_KEEPALIVE_ENABLED, enabled).apply();
            if (enabled) {
                KeepAliveService.start(context, "Chat for World", "后台加密通道运行中 · 点击返回");
                return true;
            } else {
                KeepAliveService.stop(context);
                return false;
            }
        }

        @JavascriptInterface
        public boolean isKeepAliveRunning() {
            return KeepAliveService.isRunning();
        }

        @JavascriptInterface
        public void updateKeepAliveStatus(String title, String subtitle) {
            KeepAliveService.update(context, title, subtitle);
        }

        @JavascriptInterface
        public String getUnifiedPushStatusJson() {
            return UnifiedPushReceiver.getStatusJson(context);
        }

        @JavascriptInterface
        public boolean setUnifiedPushEnabled(boolean enabled, String distributorPkg) {
            return UnifiedPushReceiver.setEnabled(context, enabled, distributorPkg);
        }

        @JavascriptInterface
        public String getUnifiedPushEndpoint() {
            return UnifiedPushReceiver.getEndpoint(context);
        }

        @JavascriptInterface
        public String getSystemStatusJson() {
            boolean notifGranted = Build.VERSION.SDK_INT < 33
                    || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            boolean batteryIgnored = false;
            try {
                PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
                if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    batteryIgnored = pm.isIgnoringBatteryOptimizations(context.getPackageName());
                }
            } catch (Exception ignored) {}
            boolean keepAlivePref = context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .getBoolean(PREF_KEEPALIVE_ENABLED, true);
            boolean bootAutoPref = context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .getBoolean(PREF_BOOT_AUTOSTART, false);
            String mfg = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.replace("\"", "").replace("\\", "");
            boolean privacyScreen = context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .getBoolean(PREF_PRIVACY_SCREEN, false);
            boolean notifyLockscreenPrivate = isNotifyPrivacyModeEnabled(context);
            String appLockMode = getAppLockModePref(context);
            boolean appLockAvailable = activity.canAuthenticateAppLock();
            String keepAliveMode = KeepAliveService.getKeepAliveMode(context);
            boolean unifiedPushEnabled = UnifiedPushReceiver.isEnabled(context);
            return "{\"notifGranted\":" + notifGranted
                    + ",\"batteryIgnored\":" + batteryIgnored
                    + ",\"keepAliveEnabled\":" + keepAlivePref
                    + ",\"keepAliveRunning\":" + KeepAliveService.isRunning()
                    + ",\"keepAliveMode\":\"" + keepAliveMode + "\""
                    + ",\"privacyScreen\":" + privacyScreen
                    + ",\"notifyLockscreenPrivate\":" + notifyLockscreenPrivate
                    + ",\"unreadBadgeCount\":" + currentUnreadBadgeCount
                    + ",\"appLockMode\":\"" + appLockMode + "\""
                    + ",\"appLockAvailable\":" + appLockAvailable
                    + ",\"unifiedPushEnabled\":" + unifiedPushEnabled
                    + ",\"bootAutoStart\":" + bootAutoPref
                    + ",\"sdkInt\":" + Build.VERSION.SDK_INT
                    + ",\"manufacturer\":\"" + mfg + "\"}";
        }

        @JavascriptInterface
        public boolean setBootAutoStartEnabled(boolean enabled) {
            context.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .edit().putBoolean(PREF_BOOT_AUTOSTART, enabled).apply();
            return enabled;
        }

        @JavascriptInterface
        public void openOemBackgroundSettings() {
            activity.runOnUiThread(() -> {
                String[][] candidates = new String[][]{
                        // 小米 / 澎湃 OS / MIUI 自启动与省电管理
                        {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
                        {"com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"},
                        // OPPO / 一加 / 真我 ColorOS
                        {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
                        {"com.oplus.battery", "com.oplus.powermanager.fuelgaue.PowerUsageModelActivity"},
                        {"com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"},
                        // vivo / iQOO OriginOS / FuntouchOS（优先后台耗电管理 / 应用电池优化，彻底解除 fast_freezer 冻结）
                        {"com.iqoo.powersaving", "com.iqoo.powersaving.activity.ExcessivePowerManagerActivity"},
                        {"com.iqoo.powersaving", "com.iqoo.powersaving.activity.AppOptimizationActivity"},
                        {"com.iqoo.powersaving", "com.iqoo.powersaving.PowerSavingManagerActivity"},
                        {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"},
                        {"com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"},
                        // 华为 / 荣耀 HarmonyOS / MagicOS
                        {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
                        {"com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"},
                        {"com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
                        // 三星 One UI 电池与设备维护
                        {"com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"},
                        {"com.samsung.android.sm", "com.samsung.android.sm.battery.ui.BatteryActivity"}
                };
                PackageManager pm = context.getPackageManager();
                for (String[] pair : candidates) {
                    try {
                        Intent intent = new Intent();
                        intent.setComponent(new ComponentName(pair[0], pair[1]));
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        if (pm != null && pm.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY) != null) {
                            activity.startActivity(intent);
                            return;
                        }
                    } catch (Exception ignored) {}
                }
                openAppBatterySettings();
            });
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            activity.runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33) {
                    if (activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                        activity.suppressBgLockForSystemPicker = true;
                        if (activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                            activity.requestPermissions(new String[]{ Manifest.permission.POST_NOTIFICATIONS }, NOTIFY_PERMISSION_REQUEST);
                        } else {
                            // 首次或曾勾选“不再询问”：先请求，如果已被系统永久拒绝则可由 openNotificationSettings 兜底
                            activity.requestPermissions(new String[]{ Manifest.permission.POST_NOTIFICATIONS }, NOTIFY_PERMISSION_REQUEST);
                        }
                        return;
                    }
                }
                openNotificationSettings();
            });
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            activity.runOnUiThread(() -> {
                try {
                    Intent intent = new Intent();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                        intent.putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
                    } else {
                        intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        intent.setData(Uri.parse("package:" + context.getPackageName()));
                    }
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(intent);
                } catch (Exception error) {
                    Log.w("CfwNative", "openNotificationSettings failed: " + error.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void requestIgnoreBatteryOptimizations() {
            activity.runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
                        if (pm != null && !pm.isIgnoringBatteryOptimizations(context.getPackageName())) {
                            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                            intent.setData(Uri.parse("package:" + context.getPackageName()));
                            activity.startActivity(intent);
                            return;
                        }
                    }
                    openAppBatterySettings();
                } catch (Exception error) {
                    openAppBatterySettings();
                }
            });
        }

        @JavascriptInterface
        public void openAppBatterySettings() {
            activity.runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    intent.setData(Uri.parse("package:" + context.getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(intent);
                } catch (Exception error) {
                    Log.w("CfwNative", "openAppBatterySettings failed: " + error.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            int dur = Math.max(8, Math.min(ms, 400));
            try {
                Vibrator v = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    v.vibrate(VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    v.vibrate(dur);
                }
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void haptic(String kind) {
            try {
                Vibrator v = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    if ("msg".equals(kind)) {
                        v.vibrate(VibrationEffect.createWaveform(new long[]{0, 28, 60, 28}, new int[]{0, 120, 0, 150}, -1));
                    } else if ("send".equals(kind)) {
                        v.vibrate(VibrationEffect.createOneShot(10, 70));
                    } else if ("longpress".equals(kind)) {
                        v.vibrate(VibrationEffect.createOneShot(22, 140));
                    } else if ("error".equals(kind)) {
                        v.vibrate(VibrationEffect.createWaveform(new long[]{0, 35, 45, 35}, -1));
                    } else {
                        v.vibrate(VibrationEffect.createOneShot(12, 85));
                    }
                } else {
                    v.vibrate("msg".equals(kind) ? 45 : ("send".equals(kind) ? 10 : 15));
                }
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void setSystemBars(boolean darkIcons, String statusHex, String navHex) {
            activity.runOnUiThread(() -> {
                try {
                    Window win = activity.getWindow();
                    if (win == null) return;
                    win.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                    if (statusHex != null && !statusHex.isEmpty()) {
                        win.setStatusBarColor(Color.parseColor(statusHex));
                    }
                    if (navHex != null && !navHex.isEmpty()) {
                        win.setNavigationBarColor(Color.parseColor(navHex));
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        WindowInsetsController ctrl = win.getInsetsController();
                        if (ctrl != null) {
                            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                            ctrl.setSystemBarsAppearance(darkIcons ? mask : 0, mask);
                        }
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        View decor = win.getDecorView();
                        int flags = decor.getSystemUiVisibility();
                        if (darkIcons) {
                            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                            }
                        } else {
                            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                            }
                        }
                        decor.setSystemUiVisibility(flags);
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void setCallActive(boolean active) {
            try {
                activity.runOnUiThread(() -> {
                    try {
                        if (active) {
                            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                        } else {
                            activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                        }
                    } catch (Exception ignored) {}
                });
                AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
                if (am != null) {
                    if (active) {
                        am.setMode(AudioManager.MODE_IN_COMMUNICATION);
                        am.setSpeakerphoneOn(true);
                    } else {
                        am.setSpeakerphoneOn(false);
                        am.setMode(AudioManager.MODE_NORMAL);
                    }
                }
            } catch (Exception error) {
                Log.w("CfwNative", "setCallActive failed: " + error.getMessage());
            }
        }

        @JavascriptInterface
        public void setSpeakerphone(boolean on) {
            try {
                AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
                if (am != null) {
                    am.setSpeakerphoneOn(on);
                }
            } catch (Exception error) {
                Log.w("CfwNative", "setSpeakerphone failed: " + error.getMessage());
            }
        }

        @JavascriptInterface
        public boolean wsSupported() {
            return true;
        }

        @JavascriptInterface
        public boolean wsOpen(String connId, String url) {
            if (!NativeTransportManager.isValidConnId(connId) || !NativeWsClient.isValidUrl(url)) {
                Log.i("CfwNative", "wsOpen rejected validId=" + NativeTransportManager.isValidConnId(connId)
                        + " url=" + NativeWsClient.redactUrl(url));
                return false;
            }
            Log.i("CfwNative", "wsOpen id=" + connId + " url=" + NativeWsClient.redactUrl(url));
            return TRANSPORT_MANAGER.open(connId, url, new NativeTransportManager.Listener() {
                @Override
                public void onOpen(String id) {
                    Log.i("CfwNative", "ws open id=" + id);
                    activity.dispatchNativeWsEvent(id, "open", "");
                }

                @Override
                public void onMessage(String id, String text) {
                    activity.dispatchNativeWsEvent(id, "message", text == null ? "" : text);
                }

                @Override
                public void onClose(String id, int code, String reason) {
                    String safeReason = reason == null ? "" : reason;
                    Log.i("CfwNative", "ws close id=" + id + " code=" + code + " reason=" + NativeWsClient.redactUrl(safeReason));
                    String closeJson = "{\"code\":" + code + ",\"reason\":" + JSONObject.quote(safeReason) + "}";
                    activity.dispatchNativeWsEvent(id, "close", closeJson);
                }

                @Override
                public void onError(String id, String errorMsg) {
                    String safeErr = errorMsg == null ? "" : errorMsg;
                    Log.i("CfwNative", "ws error id=" + id + " err=" + NativeWsClient.redactUrl(safeErr));
                    activity.dispatchNativeWsEvent(id, "error", safeErr);
                }

                @Override
                public void onReconnecting(String id, int attempt, long delayMs, String reason) {
                    String safeReason = reason == null ? "" : reason;
                    String rcJson = "{\"attempt\":" + attempt
                            + ",\"delayMs\":" + delayMs
                            + ",\"reason\":" + JSONObject.quote(safeReason) + "}";
                    activity.dispatchNativeWsEvent(id, "reconnecting", rcJson);
                }
            });
        }

        @JavascriptInterface
        public String wsGetStatus() {
            return TRANSPORT_MANAGER.getStatusSnapshot().toJson();
        }

        @JavascriptInterface
        public boolean wsSend(String connId, String text) {
            return TRANSPORT_MANAGER.send(connId, text);
        }

        @JavascriptInterface
        public void wsClose(String connId, int code, String reason) {
            Log.i("CfwNative", "wsClose id=" + connId + " code=" + code);
            TRANSPORT_MANAGER.close(connId, code, reason);
        }

        @JavascriptInterface
        public boolean hasNativeHttpBridge() {
            return true;
        }

        @JavascriptInterface
        public void httpRequest(
                String reqId,
                String method,
                String url,
                String headersJson,
                String body,
                int timeoutMs) {
            NativeHttpClient.execute(method, url, headersJson, body, timeoutMs,
                    resultJson -> activity.dispatchNativeHttpResult(reqId, resultJson));
        }

        @JavascriptInterface
        public String getAppVersionInfo() {
            JSONObject obj = new JSONObject();
            String versionName = "";
            long versionCode = 0L;
            try {
                PackageManager pm = context.getPackageManager();
                if (pm != null) {
                    PackageInfo pi = pm.getPackageInfo(context.getPackageName(), 0);
                    if (pi != null) {
                        versionName = pi.versionName == null ? "" : pi.versionName;
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                            versionCode = pi.getLongVersionCode();
                        } else {
                            versionCode = pi.versionCode;
                        }
                    }
                }
            } catch (Exception ignored) {}
            try {
                obj.put("versionName", versionName);
                obj.put("versionCode", versionCode);
                obj.put("sdkInt", Build.VERSION.SDK_INT);
                obj.put("canInstallPackages", canInstallPackages());
            } catch (Exception ignored) {}
            return obj.toString();
        }

        @JavascriptInterface
        public boolean canInstallPackages() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                return true;
            }
            try {
                PackageManager pm = context.getPackageManager();
                return pm != null && pm.canRequestPackageInstalls();
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public void openInstallPermissionSettings() {
            activity.runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        Intent intent = new Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + context.getPackageName()));
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(intent);
                        return;
                    }
                } catch (Exception err) {
                    Log.w("CfwNative", "openInstallPermissionSettings failed: " + err.getMessage());
                }
                openAppBatterySettings();
            });
        }

        @JavascriptInterface
        public boolean openExternalUrl(String urlStr) {
            if (urlStr == null) return false;
            final String trimmed = urlStr.trim();
            if (!trimmed.startsWith("https://")) return false;
            try {
                URI parsed = URI.create(trimmed);
                if (!"https".equalsIgnoreCase(parsed.getScheme()) || parsed.getHost() == null || parsed.getHost().isEmpty()) {
                    return false;
                }
            } catch (Exception err) {
                return false;
            }
            activity.runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(trimmed));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(intent);
                } catch (Exception err) {
                    Log.w("CfwNative", "openExternalUrl failed: " + err.getMessage());
                }
            });
            return true;
        }

        @JavascriptInterface
        public void downloadAndInstallApk(String urlStr, String expectedSha256, String fileName) {
            final String cleanUrl = urlStr == null ? "" : urlStr.trim();
            final String cleanSha = expectedSha256 == null ? "" : expectedSha256.trim().toLowerCase(Locale.US);
            if (!isAllowedUpdateUrl(cleanUrl)) {
                activity.dispatchUpdateProgress("error", 0, 0L, 0L, "invalid_url");
                return;
            }
            if (!cleanSha.matches("[0-9a-f]{64}")) {
                activity.dispatchUpdateProgress("error", 0, 0L, 0L, "invalid_sha256");
                return;
            }
            if (!UPDATE_DOWNLOAD_IN_FLIGHT.compareAndSet(false, true)) {
                return;
            }
            final String safeName = sanitizeApkFileName(fileName);
            Thread worker = new Thread(() -> {
                File updatesDir = new File(context.getCacheDir(), "updates");
                File destFile = new File(updatesDir, safeName);
                File tmpFile = new File(updatesDir, safeName + ".tmp");
                try {
                    if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                        activity.dispatchUpdateProgress("error", 0, 0L, 0L, "cache_dir_failed");
                        return;
                    }

                    // If an already-downloaded APK matches the expected SHA-256 (e.g. after returning
                    // from unknown-app install permission settings), skip re-downloading.
                    if (destFile.exists() && destFile.isFile()) {
                        String existingSha = computeFileSha256Hex(destFile);
                        if (cleanSha.equalsIgnoreCase(existingSha)) {
                            long sz = destFile.length();
                            finishVerifiedApkInstall(destFile, safeName, sz);
                            return;
                        }
                        try { destFile.delete(); } catch (Exception ignored) {}
                    }

                    // Prune stale files in updates cache before downloading
                    File[] stale = updatesDir.listFiles();
                    if (stale != null) {
                        for (File f : stale) {
                            if (f != null && f.isFile()) {
                                try { f.delete(); } catch (Exception ignored) {}
                            }
                        }
                    }

                    activity.dispatchUpdateProgress("downloading", 0, 0L, 0L, "");
                    HttpURLConnection conn = openUpdateConnectionFollowingRedirects(cleanUrl);
                    long totalBytes = 0L;
                    long receivedBytes = 0L;
                    try {
                        totalBytes = conn.getContentLengthLong();
                        if (totalBytes > MAX_UPDATE_APK_BYTES) {
                            throw new IllegalStateException("apk_too_large");
                        }
                        MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
                        byte[] buf = new byte[16 * 1024];
                        long lastEmitAt = 0L;
                        int lastPct = -1;
                        try (InputStream in = conn.getInputStream();
                             FileOutputStream fos = new FileOutputStream(tmpFile)) {
                            int n;
                            while ((n = in.read(buf)) > 0) {
                                receivedBytes += n;
                                if (receivedBytes > MAX_UPDATE_APK_BYTES) {
                                    throw new IllegalStateException("apk_too_large");
                                }
                                fos.write(buf, 0, n);
                                sha256.update(buf, 0, n);
                                int pct = totalBytes > 0
                                        ? (int) Math.min(99L, (receivedBytes * 100L) / totalBytes)
                                        : 0;
                                long now = System.currentTimeMillis();
                                if (pct != lastPct && (now - lastEmitAt >= 180L || pct == 99)) {
                                    lastEmitAt = now;
                                    lastPct = pct;
                                    activity.dispatchUpdateProgress("downloading", pct, receivedBytes, Math.max(0L, totalBytes), "");
                                }
                            }
                            fos.flush();
                        }

                        activity.dispatchUpdateProgress("verifying", 100, receivedBytes, Math.max(totalBytes, receivedBytes), "");
                        String actualSha = bytesToHexLower(sha256.digest());
                        if (!cleanSha.equalsIgnoreCase(actualSha)) {
                            try { tmpFile.delete(); } catch (Exception ignored) {}
                            try { destFile.delete(); } catch (Exception ignored) {}
                            activity.dispatchUpdateProgress("error", 0, receivedBytes, Math.max(0L, totalBytes), "sha256_mismatch");
                            return;
                        }

                        if (destFile.exists()) {
                            destFile.delete();
                        }
                        if (!tmpFile.renameTo(destFile)) {
                            try { tmpFile.delete(); } catch (Exception ignored) {}
                            activity.dispatchUpdateProgress("error", 0, receivedBytes, Math.max(0L, totalBytes), "rename_failed");
                            return;
                        }
                        finishVerifiedApkInstall(destFile, safeName, receivedBytes);
                    } finally {
                        try { conn.disconnect(); } catch (Exception ignored) {}
                    }
                } catch (Exception err) {
                    try { tmpFile.delete(); } catch (Exception ignored) {}
                    String msg = err.getMessage();
                    if (msg == null || msg.trim().isEmpty()) msg = "download_failed";
                    Log.w("CfwNative", "downloadAndInstallApk failed: " + msg);
                    activity.dispatchUpdateProgress("error", 0, 0L, 0L, msg);
                } finally {
                    UPDATE_DOWNLOAD_IN_FLIGHT.set(false);
                }
            }, "cfw-apk-updater");
            worker.setDaemon(true);
            worker.start();
        }

        private void finishVerifiedApkInstall(File verifiedApk, String safeFileName, long sizeBytes) {
            if (!canInstallPackages()) {
                activity.dispatchUpdateProgress("need_permission", 100, sizeBytes, sizeBytes, "need_install_permission");
                openInstallPermissionSettings();
                return;
            }
            activity.runOnUiThread(() -> {
                try {
                    Uri apkUri = new Uri.Builder()
                            .scheme("content")
                            .authority(context.getPackageName() + ".updateprovider")
                            .appendPath(safeFileName)
                            .build();
                    Intent install = new Intent(Intent.ACTION_VIEW);
                    install.setDataAndType(apkUri, "application/vnd.android.package-archive");
                    install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    activity.startActivity(install);
                    activity.dispatchUpdateProgress("installing", 100, sizeBytes, sizeBytes, "");
                } catch (Exception err) {
                    Log.w("CfwNative", "launch APK installer failed: " + err.getMessage());
                    activity.dispatchUpdateProgress("error", 0, sizeBytes, sizeBytes, "installer_launch_failed");
                }
            });
        }

        private static boolean isAllowedUpdateUrl(String raw) {
            if (raw == null) return false;
            String s = raw.trim();
            if (s.isEmpty() || s.length() > 4096) return false;
            try {
                URI uri = URI.create(s);
                String scheme = uri.getScheme();
                String host = uri.getHost();
                if (scheme == null || host == null || host.isEmpty()) return false;
                if ("https".equalsIgnoreCase(scheme)) return true;
                if ("http".equalsIgnoreCase(scheme)
                        && ("127.0.0.1".equals(host) || "localhost".equalsIgnoreCase(host))) {
                    return true;
                }
                return false;
            } catch (Exception err) {
                return false;
            }
        }

        private static String sanitizeApkFileName(String raw) {
            String base = raw == null ? "" : raw.trim();
            int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
            if (slash >= 0) base = base.substring(slash + 1);
            base = base.replaceAll("[^A-Za-z0-9._-]", "_");
            while (base.startsWith(".")) base = base.substring(1);
            if (base.isEmpty()) base = "chat-for-world-update.apk";
            if (!base.toLowerCase(Locale.US).endsWith(".apk")) {
                base = base + ".apk";
            }
            if (base.length() > 110) {
                base = base.substring(base.length() - 110);
                if (!base.toLowerCase(Locale.US).endsWith(".apk")) {
                    base = "chat-for-world-update.apk";
                }
            }
            return base;
        }

        private static HttpURLConnection openUpdateConnectionFollowingRedirects(String startUrl) throws Exception {
            String currentUrl = startUrl;
            for (int hop = 0; hop < 6; hop++) {
                if (!isAllowedUpdateUrl(currentUrl)) {
                    throw new SecurityException("redirect_blocked");
                }
                HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(20_000);
                conn.setReadTimeout(60_000);
                conn.setUseCaches(false);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", "ChatForWorld-Android-Updater/0.35");
                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_SEE_OTHER
                        || code == 307
                        || code == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (location == null || location.trim().isEmpty()) {
                        throw new IllegalStateException("empty_redirect");
                    }
                    URI resolved = URI.create(currentUrl).resolve(location.trim());
                    currentUrl = resolved.toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    conn.disconnect();
                    throw new IllegalStateException("HTTP " + code);
                }
                return conn;
            }
            throw new IllegalStateException("too_many_redirects");
        }

        private static String computeFileSha256Hex(File file) {
            try {
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                byte[] buf = new byte[16 * 1024];
                try (FileInputStream fis = new FileInputStream(file)) {
                    int n;
                    while ((n = fis.read(buf)) > 0) {
                        md.update(buf, 0, n);
                    }
                }
                return bytesToHexLower(md.digest());
            } catch (Exception ignored) {
                return "";
            }
        }

        private static String bytesToHexLower(byte[] bytes) {
            char[] hex = "0123456789abcdef".toCharArray();
            char[] out = new char[bytes.length * 2];
            for (int i = 0; i < bytes.length; i++) {
                int v = bytes[i] & 0xFF;
                out[i * 2] = hex[v >>> 4];
                out[i * 2 + 1] = hex[v & 0x0F];
            }
            return new String(out);
        }

        private SecretKey getOrCreateKey() throws Exception {
            return getOrCreateKey(KEYSTORE_ALIAS);
        }

        private SecretKey getOrCreateKey(String alias) throws Exception {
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
    }

    private void acquireShortRxWakeLock() {
        try {
            if (rxWakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    rxWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cfw:rx-msg");
                    rxWakeLock.setReferenceCounted(false);
                }
            }
            if (rxWakeLock != null) {
                rxWakeLock.acquire(6000L);
            }
        } catch (Exception ignored) {}
    }

    private void dispatchNativeWsEvent(String connId, String eventType, String payloadUtf8) {
        if (!NativeTransportManager.isValidConnId(connId)) return;
        final boolean isBgDataMessage = !currentlyInForeground
                && "message".equals(eventType)
                && NativeTransportManager.isUserPayloadFrame(payloadUtf8);
        WebView wv = this.webView;
        if (isFinishing() || isDestroyed() || webViewRenderDead || wv == null) {
            // Activity 已被内存回收或 WebView 渲染进程已死：仅对真实业务消息帧缓冲并由原生层直接发系统通知提醒！
            if ("message".equals(eventType) && NativeTransportManager.isUserPayloadFrame(payloadUtf8)) {
                TRANSPORT_MANAGER.bufferFrame(connId, payloadUtf8);
                KeepAliveService.notifyEncryptedMessagePending(
                        getApplicationContext(),
                        TRANSPORT_MANAGER.getStatusSnapshot().bufferedCount
                );
            }
            return;
        }
        final boolean isBgDisconnect = !currentlyInForeground
                && ("close".equals(eventType) || "error".equals(eventType));
        final boolean isBgWakeEvent = isBgDataMessage || isBgDisconnect;
        if (isBgWakeEvent) {
            // 后台收到真实业务消息或断链事件时短暂持锁并唤醒 WebView 定时器，确保解密/通知与自动重连不被休眠打断
            acquireShortRxWakeLock();
        }
        final String payloadB64 = (payloadUtf8 == null || payloadUtf8.isEmpty())
                ? ""
                : Base64.encodeToString(payloadUtf8.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        final String script = "window.__cfwNativeWsEvent && window.__cfwNativeWsEvent('"
                + connId + "', '" + eventType + "', '" + payloadB64 + "')";
        wv.post(() -> {
            WebView activeWv = this.webView;
            if (activeWv != null && !webViewRenderDead && !isFinishing() && !isDestroyed()) {
                try {
                    if (isBgWakeEvent) {
                        activeWv.resumeTimers();
                    }
                    activeWv.evaluateJavascript(script, null);
                } catch (Exception ignored) {}
            } else if ("message".equals(eventType) && NativeTransportManager.isUserPayloadFrame(payloadUtf8)) {
                TRANSPORT_MANAGER.bufferFrame(connId, payloadUtf8);
                KeepAliveService.notifyEncryptedMessagePending(
                        getApplicationContext(),
                        TRANSPORT_MANAGER.getStatusSnapshot().bufferedCount
                );
            }
        });
    }

    private void dispatchNativeHttpResult(String reqId, String resultJson) {
        if (isFinishing() || isDestroyed()) return;
        WebView wv = this.webView;
        if (wv == null) return;
        final String safeReqId = reqId == null ? "" : reqId;
        final String safeResult = resultJson == null
                ? "{\"ok\":false,\"status\":0,\"statusText\":\"\",\"headers\":{},\"body\":\"\",\"error\":\"empty result\"}"
                : resultJson;
        final String script = "window.__cfwNativeHttpDone && window.__cfwNativeHttpDone("
                + JSONObject.quote(safeReqId) + "," + JSONObject.quote(safeResult) + ")";
        wv.post(() -> {
            WebView activeWv = this.webView;
            if (activeWv != null && !isFinishing() && !isDestroyed()) {
                try {
                    activeWv.evaluateJavascript(script, null);
                } catch (Exception ignored) {}
            }
        });
    }

    private void dispatchUpdateProgress(String stage, int pct, long received, long total, String message) {
        if (isFinishing() || isDestroyed()) return;
        WebView wv = this.webView;
        if (wv == null) return;
        try {
            JSONObject obj = new JSONObject();
            obj.put("stage", stage == null ? "" : stage);
            obj.put("pct", pct);
            obj.put("received", received);
            obj.put("total", total);
            obj.put("message", message == null ? "" : message);
            final String script = "window.__cfwUpdateProgress && window.__cfwUpdateProgress(" + obj.toString() + ")";
            wv.post(() -> {
                WebView activeWv = this.webView;
                if (activeWv != null && !isFinishing() && !isDestroyed()) {
                    try {
                        activeWv.evaluateJavascript(script, null);
                    } catch (Exception ignored) {}
                }
            });
        } catch (Exception ignored) {}
    }

    static boolean isNotifyPrivacyModeEnabled(Context ctx) {
        if (ctx == null) return true;
        return ctx.getApplicationContext()
                .getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                .getBoolean(PREF_NOTIF_LOCKSCREEN_PRIVATE, true);
    }

    static void onUnifiedPushEndpointUpdated(String endpoint) {
        MainActivity inst = activeInstance.get();
        if (inst == null || inst.isFinishing() || inst.isDestroyed() || inst.webViewRenderDead) return;
        WebView wv = inst.webView;
        if (wv == null) return;
        final String safeEndpoint = endpoint == null ? "" : endpoint;
        final String script = "window.__cfwNativeUnifiedPushEndpoint && window.__cfwNativeUnifiedPushEndpoint("
                + JSONObject.quote(safeEndpoint) + ")";
        wv.post(() -> {
            try {
                if (!inst.webViewRenderDead && inst.webView != null && !inst.isFinishing() && !inst.isDestroyed()) {
                    inst.webView.evaluateJavascript(script, null);
                }
            } catch (Exception ignored) {}
        });
    }

    static void onUnifiedPushStateChanged() {
        MainActivity inst = activeInstance.get();
        if (inst == null || inst.isFinishing() || inst.isDestroyed() || inst.webViewRenderDead) return;
        WebView wv = inst.webView;
        if (wv == null) return;
        final String script = "window.__cfwNativeUnifiedPushStateChanged && window.__cfwNativeUnifiedPushStateChanged()";
        wv.post(() -> {
            try {
                if (!inst.webViewRenderDead && inst.webView != null && !inst.isFinishing() && !inst.isDestroyed()) {
                    inst.webView.evaluateJavascript(script, null);
                }
            } catch (Exception ignored) {}
        });
    }

    static void onUnifiedPushWake() {
        MainActivity inst = activeInstance.get();
        if (inst == null || inst.isFinishing() || inst.isDestroyed() || inst.webViewRenderDead) return;
        WebView wv = inst.webView;
        if (wv == null) return;
        final String script = "window.__cfwNativeUnifiedPushWake && window.__cfwNativeUnifiedPushWake()";
        wv.post(() -> {
            try {
                if (!inst.webViewRenderDead && inst.webView != null && !inst.isFinishing() && !inst.isDestroyed()) {
                    inst.webView.resumeTimers();
                    inst.webView.evaluateJavascript(script, null);
                }
            } catch (Exception ignored) {}
        });
    }

    static synchronized void syncUnreadBadgeCount(Context ctx, int count) {
        if (ctx == null) return;
        Context app = ctx.getApplicationContext();
        int safe = Math.max(0, Math.min(count, 99999));
        currentUnreadBadgeCount = safe;
        app.getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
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
                .getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE);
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
                .getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE);
        String raw = prefs.getString(PREF_PENDING_MARK_READ_IDS, "[]");
        if (raw == null || raw.isEmpty() || "[]".equals(raw)) {
            return "[]";
        }
        prefs.edit().putString(PREF_PENDING_MARK_READ_IDS, "[]").commit();
        return raw;
    }

    static void handleMarkReadAction(Context appContext, String chatId) {
        if (appContext == null || chatId == null) return;
        final String clean = chatId.trim();
        if (clean.isEmpty()) return;
        MainActivity inst = activeInstance.get();
        if (inst == null || inst.isFinishing() || inst.isDestroyed() || inst.webViewRenderDead) {
            enqueuePendingMarkRead(appContext, clean);
            return;
        }
        WebView wv = inst.webView;
        if (wv == null) {
            enqueuePendingMarkRead(appContext, clean);
            return;
        }
        inst.acquireShortRxWakeLock();
        final String script = "window.__cfwNativeMarkRead ? !!window.__cfwNativeMarkRead("
                + JSONObject.quote(clean) + ") : false";
        wv.post(() -> {
            WebView activeWv = inst.webView;
            if (activeWv == null || inst.webViewRenderDead || inst.isFinishing() || inst.isDestroyed()) {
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

    private static SecretKey getOrCreateKeystoreSecretKey(String alias) throws Exception {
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
                .getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE);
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
                .getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE);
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

    static void handleQuickReplyAction(Context appContext, String chatId, String replyText, int notifyId) {
        if (appContext == null || chatId == null || replyText == null) return;
        final String cleanChatId = chatId.trim();
        final String cleanText = replyText.length() > 4000 ? replyText.substring(0, 4000) : replyText;
        if (cleanChatId.isEmpty() || cleanText.isEmpty()) return;

        final String textB64 = Base64.encodeToString(cleanText.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        MainActivity inst = activeInstance.get();
        if (inst == null || inst.isFinishing() || inst.isDestroyed() || inst.webViewRenderDead) {
            enqueuePendingQuickReplyEncrypted(appContext, cleanChatId, cleanText);
            wakeMainActivityForPending(appContext);
            return;
        }
        WebView wv = inst.webView;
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
            WebView activeWv = inst.webView;
            if (activeWv == null || inst.webViewRenderDead || inst.isFinishing() || inst.isDestroyed()) {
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

    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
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
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            suppressBgLockForSystemPicker = true;
            requestPermissions(new String[]{ Manifest.permission.POST_NOTIFICATIONS }, NOTIFY_PERMISSION_REQUEST);
        }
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
                    .getSharedPreferences(APP_PREFS, Context.MODE_PRIVATE)
                    .getString(PREF_APP_LOCK_MODE, APP_LOCK_OFF);
            return normalizeAppLockMode(raw);
        } catch (Exception ignored) {
            return APP_LOCK_OFF;
        }
    }

    private boolean canAuthenticateAppLock() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (km != null && km.isDeviceSecure()) {
                return true;
            }
            if (Build.VERSION.SDK_INT >= 30) {
                BiometricManager bm = (BiometricManager) getSystemService(Context.BIOMETRIC_SERVICE);
                if (bm != null) {
                    int res = bm.canAuthenticate(
                            BiometricManager.Authenticators.BIOMETRIC_WEAK
                                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                    return res == BiometricManager.BIOMETRIC_SUCCESS;
                }
            } else if (Build.VERSION.SDK_INT == 29) {
                BiometricManager bm = (BiometricManager) getSystemService(Context.BIOMETRIC_SERVICE);
                if (bm != null) {
                    return bm.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    private void applyWindowSecurityFlags() {
        boolean prefSecure = getSharedPreferences(APP_PREFS, MODE_PRIVATE)
                .getBoolean(PREF_PRIVACY_SCREEN, false);
        applyPrivacyScreenFlag(prefSecure || appLocked);
    }

    private void applyPrivacyScreenFlag(boolean enabled) {
        try {
            Window window = getWindow();
            if (window == null) return;
            if (enabled) {
                window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            }
        } catch (Exception ignored) {}
    }

    private void applyAppLockOverlayVisibility() {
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
        applyWindowSecurityFlags();
    }

    private volatile boolean showBackgroundShield = false;

    private void setAppLockedState(boolean locked, boolean triggerAuthPrompt) {
        appLocked = locked;
        if (!locked) {
            showBackgroundShield = false;
            appLockAuthInFlight = false;
            appLockAuthUserCanceled = false;
        } else if (appLockStatusText != null) {
            appLockStatusText.setText("请验证指纹、面容或设备锁屏密码以继续");
        }
        applyAppLockOverlayVisibility();
        if (locked && triggerAuthPrompt && currentlyInForeground) {
            promptAppLockAuth(false);
        }
    }

    private void onAppLockAuthenticated() {
        appLockAuthInFlight = false;
        appLockAuthUserCanceled = false;
        appLockSessionUnlocked = true;
        appLockLastBackgroundRealtimeMs = 0L;
        if (biometricCancelSignal != null) {
            biometricCancelSignal = null;
        }
        setAppLockedState(false, false);
        if (pendingDeepLinkUrl != null) dispatchPendingDeepLink();
        if (pendingSharePayloadJson != null) dispatchPendingShare();
        if (pendingOpenChatId != null && webView != null && !webViewRenderDead) {
            final String clean = pendingOpenChatId;
            final String escaped = clean.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "").replace("\r", "");
            webView.postDelayed(() -> {
                if (webView != null && !appLocked) {
                    webView.evaluateJavascript(
                            "window.__cfwOpenChatFromNotification && window.__cfwOpenChatFromNotification('" + escaped + "')",
                            null);
                }
            }, 120);
        }
    }

    @SuppressWarnings("deprecation")
    private boolean launchDeviceCredentialFallback() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (km == null || !km.isDeviceSecure()) return false;
            Intent intent = km.createConfirmDeviceCredentialIntent(
                    "解锁 Chat for World",
                    "请输入设备锁屏密码、图案或 PIN 以继续");
            if (intent == null) return false;
            appLockAuthInFlight = true;
            startActivityForResult(intent, DEVICE_CREDENTIAL_REQUEST);
            return true;
        } catch (Exception ignored) {
            appLockAuthInFlight = false;
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    private void promptAppLockAuth(boolean userInitiated) {
        if (!appLocked || isFinishing() || isDestroyed()) return;
        if (appLockAuthInFlight) return;
        if (!canAuthenticateAppLock()) {
            onAppLockAuthenticated();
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
                    BiometricManager bm = (BiometricManager) getSystemService(Context.BIOMETRIC_SERVICE);
                    int canAuth = bm == null ? BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE
                            : bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK
                                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                    if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
                        if (launchDeviceCredentialFallback()) return;
                    }
                }
                BiometricPrompt.Builder builder = new BiometricPrompt.Builder(this)
                        .setTitle("解锁 Chat for World")
                        .setSubtitle("验证生物识别或设备锁屏凭据");
                if (Build.VERSION.SDK_INT >= 30) {
                    builder.setAllowedAuthenticators(
                            BiometricManager.Authenticators.BIOMETRIC_WEAK
                                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                } else if (Build.VERSION.SDK_INT == 29) {
                    builder.setDeviceCredentialAllowed(true);
                } else {
                    builder.setNegativeButton("使用锁屏密码", getMainExecutor(), (dialog, which) -> {
                        appLockAuthInFlight = false;
                        biometricCancelSignal = null;
                        if (!launchDeviceCredentialFallback()) {
                            appLockAuthUserCanceled = true;
                        }
                    });
                }
                CancellationSignal signal = new CancellationSignal();
                biometricCancelSignal = signal;
                appLockAuthInFlight = true;
                builder.build().authenticate(signal, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        runOnUiThread(() -> onAppLockAuthenticated());
                    }

                    @Override
                    public void onAuthenticationFailed() {
                        runOnUiThread(() -> {
                            if (appLockStatusText != null) {
                                appLockStatusText.setText("验证未通过，请重试");
                            }
                        });
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, CharSequence errString) {
                        runOnUiThread(() -> {
                            appLockAuthInFlight = false;
                            biometricCancelSignal = null;
                            if (errorCode == BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS
                                    || errorCode == BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT
                                    || errorCode == BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE) {
                                if (launchDeviceCredentialFallback()) return;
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
        launchDeviceCredentialFallback();
    }

    private static boolean isCfwDeepLink(String raw) {
        return raw != null
                && raw.length() <= MAX_DEEP_LINK_LENGTH
                && raw.regionMatches(true, 0, "cfw://", 0, 6);
    }

    private void dispatchPendingDeepLink() {
        final String url = pendingDeepLinkUrl;
        if (appLocked || url == null || url.isEmpty() || webView == null || isFinishing() || isDestroyed()) return;
        // JSONObject.quote 保证 URL 作为 JSON/JS 字符串字面量安全转义，杜绝脚本注入
        final String script = "window.dispatchEvent(new CustomEvent('cfw-deep-link',{detail:{url:"
                + JSONObject.quote(url) + "}}))";
        webView.postDelayed(() -> {
            WebView activeWv = this.webView;
            if (activeWv != null && !isFinishing() && !isDestroyed()
                    && url.equals(pendingDeepLinkUrl)) {
                try {
                    activeWv.evaluateJavascript(script, null);
                    // 派发成功后立即原子清空：避免 consumePendingDeepLink() 兜底逻辑
                    // 再次消费同一条 cfw:// 深链（双弹加入云服/重复加好友）。
                    pendingDeepLinkUrl = null;
                } catch (Exception ignored) {}
            }
        }, 150);
    }

    private static File getSharedInDir(Context ctx) {
        File dir = new File(ctx.getApplicationContext().getCacheDir(), SHARED_IN_DIR_NAME);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private static boolean isValidShareRef(String fileRef) {
        return fileRef != null && fileRef.matches("[A-Za-z0-9._-]{1,64}") && !fileRef.contains("..");
    }

    private static void wipeSharedInDir(Context ctx, Set<String> keepRefs, boolean deleteAll) {
        if (ctx == null) return;
        try {
            File dir = getSharedInDir(ctx);
            File[] files = dir.listFiles();
            if (files == null) return;
            long now = System.currentTimeMillis();
            for (File f : files) {
                if (f == null || !f.isFile()) continue;
                if (keepRefs != null && keepRefs.contains(f.getName())) continue;
                if (deleteAll || (now - f.lastModified()) > SHARED_IN_STALE_MS) {
                    try { f.delete(); } catch (Exception ignored) {}
                }
            }
        } catch (Exception ignored) {}
    }

    private static boolean isAllowedShareContentUri(Context ctx, Uri uri) {
        if (ctx == null || uri == null) return false;
        String scheme = uri.getScheme();
        if (!ContentResolver.SCHEME_CONTENT.equalsIgnoreCase(scheme)) return false;
        String authority = uri.getAuthority();
        if (authority != null) {
            String ownUpdateAuth = ctx.getPackageName() + ".updateprovider";
            if (ownUpdateAuth.equalsIgnoreCase(authority)) return false;
        }
        return true;
    }

    private static String sanitizeSharedFileName(String rawName, String mimeType) {
        String base = rawName == null ? "" : rawName.trim();
        int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
        if (slash >= 0) base = base.substring(slash + 1);
        base = base.replaceAll("[\\r\\n\\t\\u0000-\\u001f\\\\/:*?\"<>|]", "_");
        while (base.startsWith(".")) base = base.substring(1);
        if (base.isEmpty()) {
            String ext = null;
            if (mimeType != null && !mimeType.isEmpty() && !"*/*".equals(mimeType)) {
                ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType);
            }
            base = (ext != null && !ext.isEmpty()) ? ("shared-file." + ext) : "shared-file.bin";
        }
        if (base.length() > 120) {
            base = base.substring(base.length() - 120);
        }
        return base;
    }

    private String resolveSharedMimeType(ContentResolver resolver, Uri uri, String intentType, String fileName) {
        String mime = null;
        try {
            mime = resolver.getType(uri);
        } catch (Exception ignored) {}
        if ((mime == null || mime.trim().isEmpty() || "*/*".equals(mime.trim())) && fileName != null) {
            int dot = fileName.lastIndexOf('.');
            if (dot >= 0 && dot + 1 < fileName.length()) {
                String ext = fileName.substring(dot + 1).toLowerCase(Locale.US);
                String fromExt = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (fromExt != null && !fromExt.isEmpty()) mime = fromExt;
            }
        }
        if ((mime == null || mime.trim().isEmpty() || "*/*".equals(mime.trim()))
                && intentType != null && intentType.indexOf('/') > 0 && !intentType.endsWith("/*")) {
            mime = intentType.trim();
        }
        if (mime == null || mime.trim().isEmpty() || "*/*".equals(mime.trim())) {
            mime = "application/octet-stream";
        }
        return mime.trim();
    }

    @SuppressWarnings("deprecation")
    private void parseShareIntent(Intent intent, boolean dispatchToWeb) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;

        Context appCtx = getApplicationContext();
        wipeSharedInDir(appCtx, null, false);

        String sharedText = "";
        try {
            CharSequence extraText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (extraText != null) {
                sharedText = extraText.toString().trim();
            }
        } catch (Exception ignored) {}

        LinkedHashSet<Uri> uris = new LinkedHashSet<>();
        try {
            if (Intent.ACTION_SEND.equals(action)) {
                Uri streamUri = Build.VERSION.SDK_INT >= 33
                        ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                        : intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (streamUri != null) uris.add(streamUri);
            } else {
                ArrayList<Uri> list = Build.VERSION.SDK_INT >= 33
                        ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class)
                        : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) {
                    for (Uri u : list) {
                        if (u != null) uris.add(u);
                    }
                }
            }
        } catch (Exception ignored) {}

        try {
            ClipData clip = intent.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount(); i++) {
                    ClipData.Item item = clip.getItemAt(i);
                    if (item == null) continue;
                    if (item.getUri() != null) {
                        uris.add(item.getUri());
                    } else if (sharedText.isEmpty() && item.getText() != null) {
                        String t = item.getText().toString().trim();
                        if (!t.isEmpty()) sharedText = t;
                    }
                }
            }
        } catch (Exception ignored) {}

        if (sharedText.length() > MAX_SHARED_TEXT_LENGTH) {
            sharedText = sharedText.substring(0, MAX_SHARED_TEXT_LENGTH);
        }

        JSONArray filesArr = new JSONArray();
        int skippedCount = 0;
        long totalBatchBytes = 0L;
        int idx = 0;
        ContentResolver resolver = getContentResolver();
        File sharedDir = getSharedInDir(appCtx);
        String intentType = intent.getType();

        for (Uri uri : uris) {
            if (filesArr.length() >= MAX_SHARED_FILES) {
                skippedCount++;
                continue;
            }
            if (!isAllowedShareContentUri(appCtx, uri)) {
                skippedCount++;
                continue;
            }
            String rawDisplayName = null;
            long declaredSize = -1L;
            try (Cursor cursor = resolver.query(
                    uri,
                    new String[]{ OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE },
                    null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    int sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE);
                    if (nameIdx >= 0 && !cursor.isNull(nameIdx)) {
                        rawDisplayName = cursor.getString(nameIdx);
                    }
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        declaredSize = cursor.getLong(sizeIdx);
                    }
                }
            } catch (Exception ignored) {}

            if (declaredSize > MAX_SHARED_FILE_BYTES || (declaredSize > 0 && (totalBatchBytes + declaredSize) > MAX_SHARED_BATCH_BYTES)) {
                skippedCount++;
                continue;
            }

            String mime = resolveSharedMimeType(resolver, uri, intentType, rawDisplayName);
            String safeName = sanitizeSharedFileName(rawDisplayName, mime);
            String fileRef = "shr_" + UUID.randomUUID().toString().replace("-", "").substring(0, 16) + "_" + (idx++);
            File dest = new File(sharedDir, fileRef);

            long written = 0L;
            boolean ok = false;
            try (InputStream in = resolver.openInputStream(uri)) {
                if (in != null) {
                    try (FileOutputStream fos = new FileOutputStream(dest)) {
                        byte[] buf = new byte[16 * 1024];
                        int n;
                        boolean aborted = false;
                        while ((n = in.read(buf)) > 0) {
                            written += n;
                            if (written > MAX_SHARED_FILE_BYTES || (totalBatchBytes + written) > MAX_SHARED_BATCH_BYTES) {
                                aborted = true;
                                break;
                            }
                            fos.write(buf, 0, n);
                        }
                        fos.flush();
                        ok = !aborted && written > 0L;
                    }
                }
            } catch (Exception err) {
                ok = false;
            }

            if (!ok) {
                try { if (dest.exists()) dest.delete(); } catch (Exception ignored) {}
                skippedCount++;
                continue;
            }

            totalBatchBytes += written;
            try {
                JSONObject fileObj = new JSONObject();
                fileObj.put("fileRef", fileRef);
                fileObj.put("name", safeName);
                fileObj.put("mime", mime);
                fileObj.put("size", written);
                filesArr.put(fileObj);
            } catch (Exception ignored) {
                try { if (dest.exists()) dest.delete(); } catch (Exception ignored2) {}
                skippedCount++;
            }
        }

        if (sharedText.isEmpty() && filesArr.length() == 0 && skippedCount == 0) {
            return;
        }

        try {
            JSONObject payload = new JSONObject();
            payload.put("text", sharedText);
            payload.put("files", filesArr);
            payload.put("skippedCount", skippedCount);
            payload.put("ts", System.currentTimeMillis());
            synchronized (pendingShareLock) {
                pendingSharePayloadJson = payload.toString();
            }
            if (dispatchToWeb) dispatchPendingShare();
        } catch (Exception ignored) {}
    }

    private void dispatchPendingShare() {
        if (appLocked || pendingSharePayloadJson == null || webView == null || webViewRenderDead || isFinishing() || isDestroyed()) {
            return;
        }
        webView.postDelayed(() -> {
            WebView activeWv = this.webView;
            if (activeWv != null && !webViewRenderDead && !isFinishing() && !isDestroyed() && pendingSharePayloadJson != null) {
                try {
                    activeWv.evaluateJavascript("window.__cfwNativeSharePending && window.__cfwNativeSharePending()", null);
                } catch (Exception ignored) {}
            }
        }, 150);
    }

    private void handleLaunchIntent(Intent intent, boolean dispatchToWeb) {
        if (intent == null) return;
        parseShareIntent(intent, dispatchToWeb);
        String deepLink = intent.getDataString();
        if (isCfwDeepLink(deepLink)) {
            pendingDeepLinkUrl = deepLink;
            if (dispatchToWeb) dispatchPendingDeepLink();
        }
        String chatId = intent.getStringExtra(EXTRA_OPEN_CHAT_ID);
        if (chatId == null || chatId.trim().isEmpty()) return;
        final String clean = chatId.trim();
        pendingOpenChatId = clean;
        if (!appLocked && dispatchToWeb && webView != null) {
            final String escaped = clean.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "").replace("\r", "");
            webView.postDelayed(() -> {
                if (webView != null) {
                    webView.evaluateJavascript(
                            "window.__cfwOpenChatFromNotification && window.__cfwOpenChatFromNotification('" + escaped + "')",
                            null);
                }
            }, 150);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleLaunchIntent(intent, true);
    }

    private void handleWebPermissionRequest(PermissionRequest request) {
        if (pendingWebPermission != null) {
            try { pendingWebPermission.deny(); } catch (Exception ignored) {}
            pendingWebPermission = null;
        }
        List<String> needed = new ArrayList<>();
        for (String res : request.getResources()) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                        checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.CAMERA);
                }
            } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                        checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.RECORD_AUDIO);
                }
            }
        }
        if (needed.isEmpty()) {
            request.grant(request.getResources());
            return;
        }
        pendingWebPermission = request;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            suppressBgLockForSystemPicker = true;
            requestPermissions(needed.toArray(new String[0]), MEDIA_PERMISSION_REQUEST);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == MEDIA_PERMISSION_REQUEST && pendingWebPermission != null) {
            PermissionRequest req = pendingWebPermission;
            pendingWebPermission = null;
            List<String> grantedResources = new ArrayList<>();
            for (String res : req.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                            checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        grantedResources.add(res);
                    }
                } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                            checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                        grantedResources.add(res);
                    }
                } else {
                    grantedResources.add(res);
                }
            }
            try {
                if (!grantedResources.isEmpty()) {
                    req.grant(grantedResources.toArray(new String[0]));
                } else {
                    req.deny();
                }
            } catch (Exception ignored) {}
        }
        if (requestCode == NOTIFY_PERMISSION_REQUEST && webView != null) {
            webView.post(() -> webView.evaluateJavascript(
                    "window.__cfwNativeStatusChanged && window.__cfwNativeStatusChanged()", null));
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        currentlyInForeground = true;
        KeepAliveService.cancelBackgroundAlarm(this);
        KeepAliveService.cancelPendingBgMessageNotification(this);
        activeInstance = new WeakReference<>(this);
        // 立刻驱动原生 Java WebSocket 探活/重连，无需等待 WebView 或应用锁逻辑（应用锁仅锁 UI，绝不中断保活通道）
        TRANSPORT_MANAGER.ensureConnectedOrHeartbeat(false);
        // 若后台期间 WebView 渲染进程曾被厂商墓碑杀掉，回到前台瞬间自动重建 WebView 并无缝接管原生存活通道！
        if (webViewRenderDead || webView == null) {
            Log.i("CfwNative", "onResume rebuilding dead WebView cleanly");
            initWebView(false);
        }
        boolean fromSystemPicker = suppressBgLockForSystemPicker;
        suppressBgLockForSystemPicker = false;
        String lockMode = getAppLockModePref(this);
        if (APP_LOCK_OFF.equals(lockMode)) {
            appLockSessionUnlocked = true;
            appLockLastBackgroundRealtimeMs = 0L;
            if (appLocked || showBackgroundShield) {
                setAppLockedState(false, false);
            }
        } else if (!fromSystemPicker && !appLockAuthInFlight
                && shouldEngageAppLock(lockMode, appLockLastBackgroundRealtimeMs, SystemClock.elapsedRealtime(), appLockSessionUnlocked)) {
            setAppLockedState(true, true);
        } else if (appLocked) {
            applyAppLockOverlayVisibility();
            if (!appLockAuthInFlight && !appLockAuthUserCanceled) {
                promptAppLockAuth(false);
            }
        } else {
            showBackgroundShield = false;
            appLockLastBackgroundRealtimeMs = 0L;
            applyAppLockOverlayVisibility();
        }
        if (webView != null) {
            webView.resumeTimers();
            webView.postDelayed(() -> {
                if (webView == null || webViewRenderDead) return;
                webView.evaluateJavascript(
                        "window.__cfwNativeLifecycle && window.__cfwNativeLifecycle('foreground');"
                                + "window.MobileNet && window.MobileNet.resume && window.MobileNet.resume('android-resume');"
                                + "window.__cfwNativeStatusChanged && window.__cfwNativeStatusChanged();",
                        null);
            }, 180);
        }
        notifyNetworkChanged(false);
    }

    @Override
    protected void onPause() {
        currentlyInForeground = false;
        // 切入后台瞬间先顶满一次原生心跳，防止息屏/退后台窗口期被服务端提前判超时
        TRANSPORT_MANAGER.heartbeatAll();
        if (!APP_LOCK_OFF.equals(getAppLockModePref(this))
                && !appLockAuthInFlight
                && !suppressBgLockForSystemPicker) {
            if (appLockLastBackgroundRealtimeMs <= 0L) {
                appLockLastBackgroundRealtimeMs = SystemClock.elapsedRealtime();
            }
            showBackgroundShield = true;
            applyAppLockOverlayVisibility();
        }
        if (webView != null) {
            webView.evaluateJavascript(
                    "window.__cfwNativeLifecycle && window.__cfwNativeLifecycle('background')", null);
        }
        super.onPause();
    }

    @Override
    protected void onStop() {
        currentlyInForeground = false;
        if (biometricCancelSignal != null) {
            try { biometricCancelSignal.cancel(); } catch (Exception ignored) {}
            biometricCancelSignal = null;
            appLockAuthInFlight = false;
        }
        super.onStop();
        // 后台保活运行中时保持 WebView JS 定时器活跃，并由系统 AlarmManager 排程后台定时唤醒兜底（对抗厂商 fast_freezer 冻结）
        if (KeepAliveService.isRunning()) {
            TRANSPORT_MANAGER.heartbeatAll();
            KeepAliveService.scheduleBackgroundAlarm(this);
            if (webView != null) {
                try { webView.resumeTimers(); } catch (Exception ignored) {}
            }
        }
    }

    private void cancelPendingNetworkNotify() {
        synchronized (networkNotifyLock) {
            if (pendingNetworkNotify != null) {
                networkHandler.removeCallbacks(pendingNetworkNotify);
                pendingNetworkNotify = null;
            }
        }
    }

    private void scheduleNetworkNotify(long delayMs) {
        synchronized (networkNotifyLock) {
            if (pendingNetworkNotify != null) {
                networkHandler.removeCallbacks(pendingNetworkNotify);
            }
            final Runnable[] holder = new Runnable[1];
            Runnable task = () -> {
                synchronized (networkNotifyLock) {
                    if (pendingNetworkNotify == holder[0]) {
                        pendingNetworkNotify = null;
                    }
                }
                notifyNetworkChanged(false);
            };
            holder[0] = task;
            pendingNetworkNotify = task;
            networkHandler.postDelayed(task, delayMs);
        }
    }

    private void registerNetworkCallback() {
        if (connectivityManager == null || networkCallback != null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            notifyNetworkChanged(true);
            return;
        }
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                // 取消尚未执行的断网/切换回调，并防抖 600ms 合并 LinkTurbo 瞬时抖动
                scheduleNetworkNotify(600L);
            }

            @Override
            public void onLost(Network network) {
                // 防抖 1500ms 复核系统默认网络，避免华为 LinkTurbo / vivo 双 Wi-Fi 切换瞬间误报断网
                scheduleNetworkNotify(1500L);
            }

            @Override
            public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) {
                // 取消挂起回调并防抖 600ms，将 LinkTurbo wifi <-> cellular 突发合并为单次通知
                scheduleNetworkNotify(600L);
            }
        };
        try {
            // 只监听系统「默认活跃网络」，彻底屏蔽 vivo 双 Wi-Fi (EXTWIFI/wlan1) 与副卡蜂窝引发的假切换风暴
            connectivityManager.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception error) {
            networkCallback = null;
        }
        notifyNetworkChanged(true);
    }

    private void unregisterNetworkCallback() {
        cancelPendingNetworkNotify();
        if (connectivityManager == null || networkCallback == null) return;
        try {
            connectivityManager.unregisterNetworkCallback(networkCallback);
        } catch (Exception ignored) {
        }
        networkCallback = null;
    }

    private void notifyNetworkChanged() {
        notifyNetworkChanged(true);
    }

    private void notifyNetworkChanged(boolean force) {
        if (isFinishing() || isDestroyed() || webView == null) return;
        boolean online = false;
        String transport = "unknown";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && connectivityManager != null) {
            Network active = connectivityManager.getActiveNetwork();
            NetworkCapabilities capabilities = active == null ? null : connectivityManager.getNetworkCapabilities(active);
            if (capabilities != null && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                online = true;
                if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) transport = "wifi";
                else if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) transport = "cellular";
                else if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) transport = "ethernet";
                else if (capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) transport = "vpn";
            }
        }
        // 过滤蜂窝信号强度/带宽抖动引发的无效 onCapabilitiesChanged 风暴，仅在 online 或 transport 真变化时通知 JS
        Boolean prevOnline = lastReportedOnline;
        String prevTransport = lastReportedTransport;
        if (!force && prevOnline != null && prevOnline == online && transport.equals(prevTransport)) {
            return;
        }
        lastReportedOnline = online;
        lastReportedTransport = transport;
        Log.i("CfwNative", "netChanged online=" + online + " transport=" + transport + " force=" + force);
        TRANSPORT_MANAGER.onNetworkStateChanged(online, transport);
        final String script = "window.MobileNet && window.MobileNet.onNativeNetworkChanged && window.MobileNet.onNativeNetworkChanged({online:"
                + online + ",transport:'" + transport + "'})";
        WebView wv = webView;
        if (wv != null) {
            wv.post(() -> {
                WebView activeWv = this.webView;
                if (activeWv != null && !isFinishing() && !isDestroyed()) {
                    try {
                        activeWv.evaluateJavascript(script, null);
                    } catch (Exception ignored) {}
                }
            });
        }
    }

    private WebResourceResponse loadBundledAsset(Uri uri) {
        if (!APP_ASSET_HOST.equals(uri.getHost())) {
            return null;
        }
        String path = uri.getPath();
        if (path == null || !path.startsWith("/assets/")) {
            return null;
        }
        String assetPath = path.substring("/assets/".length());
        if (assetPath.isEmpty()) {
            assetPath = "index.html";
        }
        try {
            InputStream stream = getAssets().open(assetPath);
            String mimeType = mimeType(assetPath);
            String encoding = mimeType.startsWith("text/")
                    || mimeType.contains("javascript")
                    || mimeType.contains("json")
                    ? "UTF-8" : null;
            return new WebResourceResponse(mimeType, encoding, stream);
        } catch (Exception ignored) {
            return null;
        }
    }

    private String mimeType(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".js")) return "application/javascript";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        return "application/octet-stream";
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == DEVICE_CREDENTIAL_REQUEST) {
            appLockAuthInFlight = false;
            if (resultCode == RESULT_OK) {
                onAppLockAuthenticated();
            } else {
                appLockAuthUserCanceled = true;
                if (appLockStatusText != null) {
                    appLockStatusText.setText("已取消验证，点击下方按钮重试解锁");
                }
            }
            return;
        }
        if (requestCode != FILE_CHOOSER_REQUEST || filePathCallback == null) {
            return;
        }
        ValueCallback<Uri[]> callback = filePathCallback;
        filePathCallback = null;
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            LinkedHashSet<Uri> collected = new LinkedHashSet<>();
            ClipData clipData = data.getClipData();
            if (clipData != null) {
                for (int i = 0; i < clipData.getItemCount(); i++) {
                    ClipData.Item item = clipData.getItemAt(i);
                    if (item != null && item.getUri() != null) {
                        collected.add(item.getUri());
                    }
                }
            }
            Uri singleUri = data.getData();
            if (singleUri != null) {
                collected.add(singleUri);
            }
            Uri[] parsed = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            if (parsed != null) {
                for (Uri uri : parsed) {
                    if (uri != null) {
                        collected.add(uri);
                    }
                }
            }
            if (!collected.isEmpty()) {
                results = collected.toArray(new Uri[0]);
            }
        }
        callback.onReceiveValue(results);
    }

    @Override
    public void onBackPressed() {
        if (appLocked) {
            moveTaskToBack(true);
            return;
        }
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        String script = "(() => {"
                + "const callOv=document.getElementById('cfwCallOverlay');"
                + "if(callOv && !callOv.classList.contains('hidden')) {"
                + "if (window.CFWCall && window.CFWCall.hangup) window.CFWCall.hangup();"
                + "return true; }"
                + "const lb=document.getElementById('imgLightbox');"
                + "if(lb && lb.classList.contains('open')) {"
                + "if (typeof closeMobileImageLightbox === 'function') { closeMobileImageLightbox(); }"
                + "else { lb.classList.remove('open'); document.body.style.overflow=''; }"
                + "return true; }"
                + "const root=document.getElementById('modalRoot');"
                + "if(root && !root.classList.contains('hidden')) {"
                + "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'})); return true; }"
                + "const back=document.querySelector('[data-action=\\\"chat-back\\\"]');"
                + "if(back) { back.click(); return true; }"
                + "return false; })()";
        webView.evaluateJavascript(script, value -> {
            if (!"true".equals(value)) {
                // 主流 IM 交互：根页面按返回键最小化到后台保活，而不是销毁 Activity 切断所有连接
                moveTaskToBack(true);
            }
        });
    }

    @Override
    protected void onDestroy() {
        currentlyInForeground = false;
        // 关键修复（类 QQ :MSF 隔离）：后台保活服务运行时，绝不在 Activity 被系统内存回收或返回键销毁时
        // 误杀 KeepAliveService 与原生 WebSocket！只有用户主动在最近任务划掉（onTaskRemoved）或关闭保活开关才停服。
        if (!KeepAliveService.isRunning()) {
            KeepAliveService.stop(this);
            if (activeInstance.get() == this) {
                TRANSPORT_MANAGER.closeAll();
            }
        } else {
            Log.i("CfwNative", "MainActivity.onDestroy preserving KeepAliveService & native transport");
        }
        if (activeInstance.get() == this) {
            activeInstance = new WeakReference<>(null);
        }
        unregisterNetworkCallback();
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.setSpeakerphoneOn(false);
                am.setMode(AudioManager.MODE_NORMAL);
            }
        } catch (Exception ignored) {}
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        if (webView != null) {
            webView.evaluateJavascript("window.MobileNet && window.MobileNet.stop && window.MobileNet.stop()", null);
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
