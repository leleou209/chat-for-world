package com.chatforworld.mobile;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

import org.json.JSONArray;
import org.json.JSONObject;

final class ShareIntentHelper {
    static final String SHARED_IN_DIR_NAME = "shared_in";
    static final int MAX_SHARED_FILES = 9;
    static final int MAX_SHARED_TEXT_LENGTH = 16000;
    static final long MAX_SHARED_FILE_BYTES = 16L * 1024L * 1024L;
    static final long MAX_SHARED_BATCH_BYTES = 32L * 1024L * 1024L;
    static final long SHARED_IN_STALE_MS = 30L * 60L * 1000L;

    private final Object pendingShareLock = new Object();
    private volatile String pendingSharePayloadJson = null;

    boolean hasPendingShare() {
        return pendingSharePayloadJson != null;
    }

    String consumePendingShare() {
        synchronized (pendingShareLock) {
            String json = pendingSharePayloadJson;
            pendingSharePayloadJson = null;
            return json == null ? "" : json;
        }
    }

    String readSharedFileBase64(Context context, String fileRef) {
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

    void clearPendingShareFiles(Context context) {
        synchronized (pendingShareLock) {
            pendingSharePayloadJson = null;
        }
        wipeSharedInDir(context, null, true);
    }

    private static File getSharedInDir(Context ctx) {
        File dir = new File(ctx.getApplicationContext().getCacheDir(), SHARED_IN_DIR_NAME);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    static boolean isValidShareRef(String fileRef) {
        return fileRef != null && fileRef.matches("[A-Za-z0-9._-]{1,64}") && !fileRef.contains("..");
    }

    static void wipeSharedInDir(Context ctx, Set<String> keepRefs, boolean deleteAll) {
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

    static boolean isAllowedShareContentUri(Context ctx, Uri uri) {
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

    private static String resolveSharedMimeType(ContentResolver resolver, Uri uri, String intentType, String fileName) {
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
    void parseShareIntent(Activity activity, Intent intent, boolean dispatchToWeb, Runnable onDispatchReady) {
        if (activity == null || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;

        Context appCtx = activity.getApplicationContext();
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
        ContentResolver resolver = activity.getContentResolver();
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
            if (dispatchToWeb && onDispatchReady != null) onDispatchReady.run();
        } catch (Exception ignored) {}
    }

    void dispatchPendingShare(MainActivity activity, WebView webView, boolean appLocked, boolean webViewRenderDead) {
        if (appLocked || pendingSharePayloadJson == null || webView == null || webViewRenderDead
                || activity.isFinishing() || activity.isDestroyed()) {
            return;
        }
        webView.postDelayed(() -> {
            WebView activeWv = activity.getActiveWebView();
            if (activeWv != null && !activity.isWebViewRenderDead() && !activity.isFinishing()
                    && !activity.isDestroyed() && pendingSharePayloadJson != null) {
                try {
                    activeWv.evaluateJavascript("window.__cfwNativeSharePending && window.__cfwNativeSharePending()", null);
                } catch (Exception ignored) {}
            }
        }, 150);
    }
}
