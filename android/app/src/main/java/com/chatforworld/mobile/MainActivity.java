package com.chatforworld.mobile;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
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
import android.webkit.CookieManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public final class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final String APP_ASSET_HOST = "appassets.androidplatform.net";
    private static final String KEYSTORE_ALIAS = "cfw.identity.v1";
    private static final String SECRET_PREFS = "cfw-native-secrets";
    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;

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
        settings.setAllowFileAccess(true);
        // 页面固定为 https://appassets.androidplatform.net；联调本地 http 后端（10.0.2.2 / adb reverse）
        // 属跨协议混合内容，默认被 WebView 拦截。仅在 debug 构建放行，release 维持默认禁 mixed content。
        if (debuggable) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        // The system picker returns content:// URIs. Keep content access enabled so
        // WebView can stream the selected file; the picker still grants one URI only.
        settings.setAllowContentAccess(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        CookieManager.getInstance().setAcceptCookie(true);
        webView.addJavascriptInterface(new NativeSecretBridge(this), "CfwNative");
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        registerNetworkCallback();

        webView.setWebViewClient(new WebViewClient() {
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
            public boolean onConsoleMessage(ConsoleMessage message) {
                Log.d("CfwWeb", message.message() + " @" + message.lineNumber());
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
        private final Context context;

        NativeSecretBridge(Context context) {
            this.context = context.getApplicationContext();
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

        private SecretKey getOrCreateKey() throws Exception {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            if (keyStore.containsAlias(KEYSTORE_ALIAS)) {
                return ((KeyStore.SecretKeyEntry) keyStore.getEntry(KEYSTORE_ALIAS, null)).getSecretKey();
            }
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(KEYSTORE_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setRandomizedEncryptionRequired(true)
                    .build());
            return generator.generateKey();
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
                notifyNetworkChanged();
            }
        };
        try {
            connectivityManager.registerNetworkCallback(request, networkCallback);
        } catch (Exception error) {
            networkCallback = null;
        }
        notifyNetworkChanged();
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
