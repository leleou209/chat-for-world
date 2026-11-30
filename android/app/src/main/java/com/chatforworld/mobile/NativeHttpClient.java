package com.chatforworld.mobile;

import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Zero-dependency native HTTP/HTTPS client backed by HttpURLConnection on a bounded daemon pool.
 * Bypasses Chromium WebView's HttpStreamPool so OEM Dual-WiFi / LinkTurbo handoffs cannot
 * silently hang or abort API requests.
 */
public final class NativeHttpClient {
    private static final String TAG = "CfwNative";
    private static final String USER_AGENT = "ChatForWorld-Android-Native/0.1.178";

    private static final int POOL_THREADS = 6;
    private static final int MAX_QUEUE_SIZE = 256;
    private static final int MAX_URL_LENGTH = 8192;
    private static final int MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
    private static final int DEFAULT_TIMEOUT_MS = 15_000;
    private static final int MIN_CONNECT_TIMEOUT_MS = 1_500;
    private static final int MAX_CONNECT_TIMEOUT_MS = 10_000;
    private static final int MIN_READ_TIMEOUT_MS = 3_000;
    private static final int MAX_READ_TIMEOUT_MS = 30_000;

    private static final Set<String> ALLOWED_METHODS = new HashSet<>(Arrays.asList(
            "GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"
    ));

    private static final Set<String> SKIPPED_REQUEST_HEADERS = new HashSet<>(Arrays.asList(
            "host", "content-length", "connection", "transfer-encoding", "te", "upgrade", "keep-alive"
    ));

    private static volatile boolean allowLocalDebugHttp = false;

    private static final ThreadPoolExecutor EXECUTOR = createExecutor();

    public interface Callback {
        void onResult(String resultJson);
    }

    private static final class ResponseTooLargeException extends IOException {
        ResponseTooLargeException(String message) {
            super(message);
        }
    }

    private NativeHttpClient() {}

    private static ThreadPoolExecutor createExecutor() {
        ThreadFactory factory = new ThreadFactory() {
            private final AtomicInteger seq = new AtomicInteger(1);

            @Override
            public Thread newThread(Runnable r) {
                Thread t = new Thread(r, "cfw-http-" + seq.getAndIncrement());
                t.setDaemon(true);
                return t;
            }
        };
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
                POOL_THREADS,
                POOL_THREADS,
                30L,
                TimeUnit.SECONDS,
                new LinkedBlockingQueue<>(MAX_QUEUE_SIZE),
                factory
        );
        pool.allowCoreThreadTimeOut(true);
        return pool;
    }

    public static void setAllowLocalDebugHttp(boolean allow) {
        allowLocalDebugHttp = allow;
    }

    public static void execute(
            String method,
            String urlStr,
            String headersJson,
            String body,
            int timeoutMs,
            Callback cb) {
        final String safeMethod = normalizeMethod(method);
        if (safeMethod == null) {
            deliver(cb, buildErrorJson("Unsupported HTTP method"));
            return;
        }
        final URL validatedUrl = validateAndParseUrl(urlStr);
        if (validatedUrl == null) {
            deliver(cb, buildErrorJson("Blocked or invalid URL"));
            return;
        }
        final Map<String, String> headers = parseHeaders(headersJson);
        final int effectiveTimeout = timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
        final int connectTimeout = Math.max(MIN_CONNECT_TIMEOUT_MS, Math.min(effectiveTimeout, MAX_CONNECT_TIMEOUT_MS));
        final int readTimeout = Math.max(MIN_READ_TIMEOUT_MS, Math.min(effectiveTimeout, MAX_READ_TIMEOUT_MS));
        final byte[] bodyBytes = (body != null && !"GET".equals(safeMethod) && !"HEAD".equals(safeMethod))
                ? body.getBytes(StandardCharsets.UTF_8)
                : null;

        try {
            EXECUTOR.execute(() -> {
                String result;
                try {
                    result = runWithRetry(safeMethod, validatedUrl, headers, bodyBytes, connectTimeout, readTimeout);
                } catch (Throwable error) {
                    result = buildErrorJson(safeErr(error));
                }
                deliver(cb, result);
            });
        } catch (RejectedExecutionException rejected) {
            deliver(cb, buildErrorJson("Native HTTP queue saturated"));
        }
    }

    private static String runWithRetry(
            String method,
            URL url,
            Map<String, String> headers,
            byte[] bodyBytes,
            int connectTimeout,
            int readTimeout) {
        IOException firstError;
        try {
            return executeOnce(method, url, headers, bodyBytes, connectTimeout, readTimeout, false);
        } catch (ResponseTooLargeException tooLarge) {
            return buildErrorJson(safeErr(tooLarge));
        } catch (IOException error) {
            firstError = error;
            Log.i(TAG, "http retry fresh conn method=" + method + " host=" + url.getHost()
                    + " err=" + safeErr(error));
        }

        try {
            return executeOnce(method, url, headers, bodyBytes, connectTimeout, readTimeout, true);
        } catch (IOException retryError) {
            Log.w(TAG, "http failed after retry method=" + method + " host=" + url.getHost()
                    + " err=" + safeErr(retryError));
            return buildErrorJson(safeErr(retryError));
        } catch (Exception unexpected) {
            return buildErrorJson(safeErr(firstError != null ? firstError : unexpected));
        }
    }

    private static String executeOnce(
            String method,
            URL url,
            Map<String, String> headers,
            byte[] bodyBytes,
            int connectTimeout,
            int readTimeout,
            boolean forceFreshConnection) throws IOException {
        HttpURLConnection conn = null;
        boolean errored = true;
        try {
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(connectTimeout);
            conn.setReadTimeout(readTimeout);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(false);

            boolean hasUserAgent = false;
            for (Map.Entry<String, String> entry : headers.entrySet()) {
                String key = entry.getKey();
                if ("user-agent".equalsIgnoreCase(key)) {
                    hasUserAgent = true;
                }
                conn.setRequestProperty(key, entry.getValue());
            }
            if (!hasUserAgent) {
                conn.setRequestProperty("User-Agent", USER_AGENT);
            }
            if (forceFreshConnection) {
                conn.setRequestProperty("Connection", "close");
            }

            boolean shouldSendBody = bodyBytes != null
                    || "POST".equals(method)
                    || "PUT".equals(method)
                    || "PATCH".equals(method);
            if (shouldSendBody && !"GET".equals(method) && !"HEAD".equals(method)) {
                byte[] outBytes = bodyBytes != null ? bodyBytes : new byte[0];
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(outBytes.length);
                try (OutputStream os = conn.getOutputStream()) {
                    if (outBytes.length > 0) {
                        os.write(outBytes);
                    }
                    os.flush();
                }
            }

            int status = conn.getResponseCode();
            String statusText = conn.getResponseMessage();
            if (statusText == null) statusText = "";

            JSONObject respHeaders = new JSONObject();
            Map<String, List<String>> rawHeaders = conn.getHeaderFields();
            if (rawHeaders != null) {
                for (Map.Entry<String, List<String>> entry : rawHeaders.entrySet()) {
                    String key = entry.getKey();
                    if (key == null || key.isEmpty()) continue;
                    List<String> values = entry.getValue();
                    if (values == null || values.isEmpty()) continue;
                    String joined;
                    if (values.size() == 1) {
                        joined = values.get(0) == null ? "" : values.get(0);
                    } else {
                        StringBuilder sb = new StringBuilder();
                        for (int i = 0; i < values.size(); i++) {
                            if (i > 0) sb.append(", ");
                            String v = values.get(i);
                            if (v != null) sb.append(v);
                        }
                        joined = sb.toString();
                    }
                    try {
                        respHeaders.put(key.toLowerCase(Locale.US), joined);
                    } catch (Exception ignored) {}
                }
            }

            String respBody = "";
            if (!"HEAD".equals(method) && status != HttpURLConnection.HTTP_NO_CONTENT
                    && status != HttpURLConnection.HTTP_NOT_MODIFIED) {
                InputStream in = null;
                if (status >= 400) {
                    in = conn.getErrorStream();
                } else {
                    try {
                        in = conn.getInputStream();
                    } catch (IOException streamErr) {
                        in = conn.getErrorStream();
                        if (in == null) {
                            throw streamErr;
                        }
                    }
                }
                if (in != null) {
                    try (InputStream stream = in) {
                        respBody = readUtf8Bounded(stream, MAX_RESPONSE_BYTES);
                    }
                }
            }

            errored = false;
            boolean ok = status >= 200 && status < 300;
            return buildResultJson(ok, status, statusText, respHeaders, respBody, "");
        } finally {
            if (conn != null && (errored || forceFreshConnection)) {
                try {
                    conn.disconnect();
                } catch (Exception ignored) {}
            }
        }
    }

    private static String readUtf8Bounded(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(4096);
        byte[] buf = new byte[8192];
        int total = 0;
        int n;
        while ((n = in.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) {
                throw new ResponseTooLargeException("Response exceeded " + maxBytes + " byte limit");
            }
            bos.write(buf, 0, n);
        }
        return new String(bos.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String normalizeMethod(String rawMethod) {
        if (rawMethod == null || rawMethod.trim().isEmpty()) {
            return "GET";
        }
        String upper = rawMethod.trim().toUpperCase(Locale.US);
        return ALLOWED_METHODS.contains(upper) ? upper : null;
    }

    private static URL validateAndParseUrl(String rawUrl) {
        if (rawUrl == null) return null;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_URL_LENGTH) return null;
        if (trimmed.indexOf('\r') >= 0 || trimmed.indexOf('\n') >= 0) return null;

        final URI uri;
        try {
            uri = URI.create(trimmed);
        } catch (Exception ignored) {
            return null;
        }

        String scheme = uri.getScheme();
        if (scheme == null) return null;
        scheme = scheme.toLowerCase(Locale.US);

        if (uri.getRawUserInfo() != null) return null;

        String rawHost = uri.getHost();
        if (rawHost == null || rawHost.isEmpty()) return null;
        if (rawHost.indexOf('\r') >= 0 || rawHost.indexOf('\n') >= 0) return null;

        String host = rawHost;
        if (host.startsWith("[") && host.endsWith("]") && host.length() > 2) {
            host = host.substring(1, host.length() - 1);
        }

        if ("https".equals(scheme)) {
            // Allowed for any valid HTTPS host.
        } else if ("http".equals(scheme)) {
            if (!isAllowedLocalDebugHost(host)) {
                return null;
            }
        } else {
            return null;
        }

        int port = uri.getPort();
        if (port != -1 && (port <= 0 || port > 65535)) {
            return null;
        }

        try {
            return new URL(trimmed);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static boolean isAllowedLocalDebugHost(String host) {
        if (!allowLocalDebugHttp || host == null) return false;
        String lower = host.toLowerCase(Locale.US);
        return "127.0.0.1".equals(lower)
                || "localhost".equals(lower)
                || "10.0.2.2".equals(lower);
    }

    private static Map<String, String> parseHeaders(String headersJson) {
        Map<String, String> out = new LinkedHashMap<>();
        if (headersJson == null || headersJson.trim().isEmpty()) {
            return out;
        }
        try {
            JSONObject obj = new JSONObject(headersJson);
            Iterator<String> keys = obj.keys();
            while (keys.hasNext()) {
                String key = keys.next();
                if (key == null) continue;
                String cleanKey = key.trim();
                if (cleanKey.isEmpty() || cleanKey.indexOf('\r') >= 0 || cleanKey.indexOf('\n') >= 0) {
                    continue;
                }
                if (SKIPPED_REQUEST_HEADERS.contains(cleanKey.toLowerCase(Locale.US))) {
                    continue;
                }
                if (obj.isNull(key)) continue;
                String val = obj.optString(key, "");
                if (val.indexOf('\r') >= 0 || val.indexOf('\n') >= 0) {
                    continue;
                }
                out.put(cleanKey, val);
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static String buildErrorJson(String errorMsg) {
        return buildResultJson(false, 0, "", new JSONObject(), "", errorMsg == null ? "http error" : errorMsg);
    }

    private static String buildResultJson(
            boolean ok,
            int status,
            String statusText,
            JSONObject headers,
            String body,
            String error) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("ok", ok);
            obj.put("status", status);
            obj.put("statusText", statusText == null ? "" : statusText);
            obj.put("headers", headers != null ? headers : new JSONObject());
            obj.put("body", body == null ? "" : body);
            obj.put("error", error == null ? "" : error);
            return obj.toString();
        } catch (Exception fallback) {
            return "{\"ok\":false,\"status\":0,\"statusText\":\"\",\"headers\":{},\"body\":\"\",\"error\":\"json encode failed\"}";
        }
    }

    private static void deliver(Callback cb, String resultJson) {
        if (cb == null) return;
        try {
            cb.onResult(resultJson);
        } catch (Exception ignored) {}
    }

    private static String safeErr(Throwable error) {
        if (error == null) return "unknown error";
        String msg = error.getMessage();
        String cls = error.getClass().getSimpleName();
        if (msg == null || msg.trim().isEmpty()) return cls;
        return cls + ": " + NativeWsClient.redactUrl(msg.trim());
    }
}
