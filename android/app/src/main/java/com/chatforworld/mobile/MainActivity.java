package com.chatforworld.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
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
import android.graphics.Color;
import android.media.AudioManager;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.util.TypedValue;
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
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.widget.EditText;
import android.widget.FrameLayout;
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
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import org.json.JSONObject;

public final class MainActivity extends Activity implements AppLockHelper.Host {
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int MEDIA_PERMISSION_REQUEST = 1002;
    private static final int NOTIFY_PERMISSION_REQUEST = 1003;
    private static final String APP_ASSET_HOST = "appassets.androidplatform.net";
    private static final String KEYSTORE_ALIAS = "cfw.identity.v1";
    private static final String VAULT_KEYSTORE_ALIAS = "cfw.vault.v1";
    private static final String SECRET_PREFS = "cfw-native-secrets";
    static final String APP_PREFS = "cfw-native-prefs";
    private static final String PREF_KEEPALIVE_ENABLED = "keepalive_enabled";
    private static final String PREF_BOOT_AUTOSTART = "boot_autostart_enabled";
    private static final int MAX_DEEP_LINK_LENGTH = 8192;
    private static final long MAX_UPDATE_APK_BYTES = 256L * 1024L * 1024L;
    private static final AtomicBoolean UPDATE_DOWNLOAD_IN_FLIGHT = new AtomicBoolean(false);
    private static final NativeTransportManager TRANSPORT_MANAGER = new NativeTransportManager();
    private static volatile WeakReference<MainActivity> activeInstance = new WeakReference<>(null);
    private static volatile boolean currentlyInForeground = false;

    private FrameLayout rootLayout;
    private View appLockOverlay;
    private final AppLockHelper appLockHelper = new AppLockHelper();
    private final ShareIntentHelper shareIntentHelper = new ShareIntentHelper();
    private volatile boolean suppressBgLockForSystemPicker = false;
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

    @Override
    public WebView getActiveWebView() {
        return webView;
    }

    @Override
    public boolean isWebViewRenderDead() {
        return webViewRenderDead;
    }

    @Override
    public void onAppLockUnlocked() {
        if (pendingDeepLinkUrl != null) dispatchPendingDeepLink();
        if (shareIntentHelper.hasPendingShare()) dispatchPendingShare();
        if (pendingOpenChatId != null && webView != null && !webViewRenderDead) {
            final String clean = pendingOpenChatId;
            final String escaped = clean.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "").replace("\r", "");
            webView.postDelayed(() -> {
                if (webView != null && !appLockHelper.isAppLocked()) {
                    webView.evaluateJavascript(
                            "window.__cfwOpenChatFromNotification && window.__cfwOpenChatFromNotification('" + escaped + "')",
                            null);
                }
            }, 120);
        }
    }

    static int chatNotifyId(String chatId) {
        return NotificationBridgeHelper.chatNotifyId(chatId);
    }

    static void removeActiveMsgNotifyId(int notifyId, String chatId) {
        NotificationBridgeHelper.removeActiveMsgNotifyId(notifyId, chatId);
    }

    static void handleMarkReadAction(Context appContext, String chatId) {
        NotificationBridgeHelper.handleMarkReadAction(activeInstance.get(), appContext, chatId);
    }

    static void handleQuickReplyAction(Context appContext, String chatId, String replyText, int notifyId) {
        NotificationBridgeHelper.handleQuickReplyAction(activeInstance.get(), appContext, chatId, replyText, notifyId);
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
        appLockHelper.applyWindowSecurityFlags(this);

        if (NotificationBridgeHelper.initOnCreate(this, NOTIFY_PERMISSION_REQUEST)) {
            suppressBgLockForSystemPicker = true;
        }
        activeInstance = new WeakReference<>(this);
        handleLaunchIntent(getIntent(), false);
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        registerNetworkCallback();
        initWebView(true);
        appLockHelper.handleCreate(this, this);
    }

    private void initRootContainer() {
        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(0xFF0F172A);
        appLockOverlay = appLockHelper.buildAppLockOverlay(this, this);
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
                if (shareIntentHelper.hasPendingShare()) dispatchPendingShare();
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
        appLockHelper.applyAppLockOverlayVisibility(this, webView);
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
            return NotificationBridgeHelper.notifyChat(context, chatId, title, body, kind, unreadCount);
        }

        @JavascriptInterface
        public void cancelNotification(String chatId) {
            NotificationBridgeHelper.cancelNotification(context, chatId);
        }

        @JavascriptInterface
        public void clearAllMessageNotifications() {
            NotificationBridgeHelper.clearAllMessageNotifications(context);
        }

        @JavascriptInterface
        public boolean setUnreadBadgeCount(int count) {
            NotificationBridgeHelper.syncUnreadBadgeCount(context, count);
            return true;
        }

        @JavascriptInterface
        public int getUnreadBadgeCount() {
            return NotificationBridgeHelper.getUnreadBadgeCount();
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
            return NotificationBridgeHelper.consumePendingMarkReadQueueJson(context);
        }

        @JavascriptInterface
        public String consumePendingQuickReplies() {
            return NotificationBridgeHelper.consumePendingQuickRepliesJson(context);
        }

        @JavascriptInterface
        public String consumePendingShare() {
            return activity.shareIntentHelper.consumePendingShare();
        }

        @JavascriptInterface
        public String readSharedFileBase64(String fileRef) {
            return activity.shareIntentHelper.readSharedFileBase64(context, fileRef);
        }

        @JavascriptInterface
        public void clearPendingShareFiles() {
            activity.shareIntentHelper.clearPendingShareFiles(context);
        }

        @JavascriptInterface
        public boolean setNotifyPrivacyMode(boolean enabled) {
            return NotificationBridgeHelper.setNotifyPrivacyMode(context, enabled);
        }

        @JavascriptInterface
        public boolean getNotifyPrivacyMode() {
            return NotificationBridgeHelper.isNotifyPrivacyModeEnabled(context);
        }

        @JavascriptInterface
        public boolean setPrivacyScreen(boolean enabled) {
            return activity.appLockHelper.setPrivacyScreen(activity, enabled);
        }

        @JavascriptInterface
        public boolean isPrivacyScreenEnabled() {
            return AppLockHelper.isPrivacyScreenEnabled(context);
        }

        @JavascriptInterface
        public String getAppLockMode() {
            return AppLockHelper.getAppLockModePref(context);
        }

        @JavascriptInterface
        public boolean isAppLockAvailable() {
            return AppLockHelper.canAuthenticateAppLock(context);
        }

        @JavascriptInterface
        public boolean setAppLockMode(String mode) {
            return activity.appLockHelper.setAppLockMode(activity, activity, mode);
        }

        @JavascriptInterface
        public void lockAppNow() {
            activity.appLockHelper.lockAppNow(activity, activity);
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
            boolean privacyScreen = AppLockHelper.isPrivacyScreenEnabled(context);
            boolean notifyLockscreenPrivate = NotificationBridgeHelper.isNotifyPrivacyModeEnabled(context);
            String appLockMode = AppLockHelper.getAppLockModePref(context);
            boolean appLockAvailable = AppLockHelper.canAuthenticateAppLock(context);
            String keepAliveMode = KeepAliveService.getKeepAliveMode(context);
            boolean unifiedPushEnabled = UnifiedPushReceiver.isEnabled(context);
            return "{\"notifGranted\":" + notifGranted
                    + ",\"batteryIgnored\":" + batteryIgnored
                    + ",\"keepAliveEnabled\":" + keepAlivePref
                    + ",\"keepAliveRunning\":" + KeepAliveService.isRunning()
                    + ",\"keepAliveMode\":\"" + keepAliveMode + "\""
                    + ",\"privacyScreen\":" + privacyScreen
                    + ",\"notifyLockscreenPrivate\":" + notifyLockscreenPrivate
                    + ",\"unreadBadgeCount\":" + NotificationBridgeHelper.getUnreadBadgeCount()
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
            return NotificationBridgeHelper.getOrCreateKeystoreSecretKey(KEYSTORE_ALIAS);
        }

        private SecretKey getOrCreateKey(String alias) throws Exception {
            return NotificationBridgeHelper.getOrCreateKeystoreSecretKey(alias);
        }
    }

    void acquireShortRxWakeLock() {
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

    private static boolean isCfwDeepLink(String raw) {
        return raw != null
                && raw.length() <= MAX_DEEP_LINK_LENGTH
                && raw.regionMatches(true, 0, "cfw://", 0, 6);
    }

    private void dispatchPendingDeepLink() {
        final String url = pendingDeepLinkUrl;
        if (appLockHelper.isAppLocked() || url == null || url.isEmpty() || webView == null || isFinishing() || isDestroyed()) return;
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

    private void dispatchPendingShare() {
        shareIntentHelper.dispatchPendingShare(this, webView, appLockHelper.isAppLocked(), webViewRenderDead);
    }

    private void handleLaunchIntent(Intent intent, boolean dispatchToWeb) {
        if (intent == null) return;
        shareIntentHelper.parseShareIntent(this, intent, dispatchToWeb, this::dispatchPendingShare);
        String deepLink = intent.getDataString();
        if (isCfwDeepLink(deepLink)) {
            pendingDeepLinkUrl = deepLink;
            if (dispatchToWeb) dispatchPendingDeepLink();
        }
        String chatId = intent.getStringExtra(NotificationBridgeHelper.EXTRA_OPEN_CHAT_ID);
        if (chatId == null || chatId.trim().isEmpty()) return;
        final String clean = chatId.trim();
        pendingOpenChatId = clean;
        if (!appLockHelper.isAppLocked() && dispatchToWeb && webView != null) {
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
        appLockHelper.handleResume(this, this, fromSystemPicker);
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
        appLockHelper.handlePause(this, webView, suppressBgLockForSystemPicker);
        if (webView != null) {
            webView.evaluateJavascript(
                    "window.__cfwNativeLifecycle && window.__cfwNativeLifecycle('background')", null);
        }
        super.onPause();
    }

    @Override
    protected void onStop() {
        currentlyInForeground = false;
        appLockHelper.handleStop();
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
        if (appLockHelper.handleActivityResult(this, this, requestCode, resultCode)) {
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
        if (appLockHelper.isAppLocked()) {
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
