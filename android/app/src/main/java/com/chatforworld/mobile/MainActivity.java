package com.chatforworld.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.net.Uri;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.widget.EditText;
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
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public final class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int MEDIA_PERMISSION_REQUEST = 1002;
    private static final int NOTIFY_PERMISSION_REQUEST = 1003;
    private static final String APP_ASSET_HOST = "appassets.androidplatform.net";
    private static final String KEYSTORE_ALIAS = "cfw.identity.v1";
    private static final String VAULT_KEYSTORE_ALIAS = "cfw.vault.v1";
    private static final String SECRET_PREFS = "cfw-native-secrets";
    private static final String CHANNEL_MSG = "cfw_msg_v1";
    private static final String CHANNEL_CALL = "cfw_call_v1";
    private static final AtomicInteger NOTIFY_ID = new AtomicInteger(2000);
    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingWebPermission;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private Boolean lastReportedOnline = null;
    private String lastReportedTransport = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);

        webView = new WebView(this);
        final boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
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
        ensureNotificationChannels();
        webView.addJavascriptInterface(new NativeSecretBridge(this), "CfwNative");
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        registerNetworkCallback();

        webView.setWebViewClient(new WebViewClient() {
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
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent chooser = params.createIntent();
                    chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(chooser, FILE_CHOOSER_REQUEST);
                } catch (Exception ignored) {
                    filePathCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> handleWebPermissionRequest(request));
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                Log.d("CfwWeb", message.message() + " @" + message.lineNumber());
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("chat for world")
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
                        .setTitle("chat for world")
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
        webView.loadUrl("https://" + APP_ASSET_HOST + "/assets/index.html");
        setContentView(webView);
    }

    /**
     * Small synchronous bridge used only for encrypting the WebView identity at rest.
     * The WebView still owns the protocol objects; Android Keystore only protects the
     * serialized private JWK so a normal localStorage dump does not reveal it.
     */
    private static final class NativeSecretBridge {
        private final Activity activity;
        private final Context context;

        NativeSecretBridge(Activity activity) {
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
                            Environment.DIRECTORY_PICTURES + "/chat for world");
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
            try {
                if (Build.VERSION.SDK_INT >= 33 &&
                        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    return false;
                }
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return false;
                String channelId = "call".equals(kind) ? CHANNEL_CALL : CHANNEL_MSG;
                Intent launch = new Intent(context, MainActivity.class);
                launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
                PendingIntent pi = PendingIntent.getActivity(context, 0, launch, piFlags);
                Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Notification.Builder(context, channelId)
                        : new Notification.Builder(context);
                builder.setSmallIcon(context.getApplicationInfo().icon)
                        .setContentTitle(title == null || title.isEmpty() ? "chat for world" : title)
                        .setContentText(body == null ? "" : body)
                        .setAutoCancel(true)
                        .setContentIntent(pi);
                nm.notify(NOTIFY_ID.incrementAndGet(), builder.build());
                return true;
            } catch (Exception error) {
                Log.w("CfwNative", "notify failed: " + error.getMessage());
                return false;
            }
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

    private void ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel msgCh = new NotificationChannel(CHANNEL_MSG, "聊天消息", NotificationManager.IMPORTANCE_DEFAULT);
                NotificationChannel callCh = new NotificationChannel(CHANNEL_CALL, "语音与视频通话", NotificationManager.IMPORTANCE_HIGH);
                nm.createNotificationChannel(msgCh);
                nm.createNotificationChannel(callCh);
            }
        }
        if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{ Manifest.permission.POST_NOTIFICATIONS }, NOTIFY_PERMISSION_REQUEST);
        }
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
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.postDelayed(() -> webView.evaluateJavascript(
                    "window.MobileNet && window.MobileNet.resume && window.MobileNet.resume()",
                    null), 180);
        }
        notifyNetworkChanged();
    }

    private void registerNetworkCallback() {
        if (connectivityManager == null || networkCallback != null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            notifyNetworkChanged();
            return;
        }
        NetworkRequest request = new NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build();
        networkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                notifyNetworkChanged();
            }

            @Override
            public void onLost(Network network) {
                notifyNetworkChanged();
            }

            @Override
            public void onCapabilitiesChanged(Network network, NetworkCapabilities capabilities) {
                notifyNetworkChanged(false);
            }
        };
        try {
            connectivityManager.registerNetworkCallback(request, networkCallback);
        } catch (Exception error) {
            networkCallback = null;
        }
        notifyNetworkChanged(true);
    }

    private void unregisterNetworkCallback() {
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
        if (webView == null) return;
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
        if (!force && lastReportedOnline != null && lastReportedOnline == online && transport.equals(lastReportedTransport)) {
            return;
        }
        lastReportedOnline = online;
        lastReportedTransport = transport;
        final String script = "window.MobileNet && window.MobileNet.onNativeNetworkChanged && window.MobileNet.onNativeNetworkChanged({online:"
                + online + ",transport:'" + transport + "'})";
        webView.post(() -> webView.evaluateJavascript(script, null));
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
        if (requestCode != FILE_CHOOSER_REQUEST || filePathCallback == null) {
            return;
        }
        Uri[] results = resultCode == RESULT_OK && data != null
                ? WebChromeClient.FileChooserParams.parseResult(resultCode, data)
                : null;
        filePathCallback.onReceiveValue(results);
        filePathCallback = null;
    }

    @Override
    public void onBackPressed() {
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
                MainActivity.super.onBackPressed();
            }
        });
    }

    @Override
    protected void onDestroy() {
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
