package com.chatforworld.mobile;

import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;
import java.util.regex.Pattern;

import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Pure-Java native TLS + RFC 6455 WebSocket client.
 * Completely bypasses Chromium WebView's URLRequestContext / HttpStreamPool so OEM
 * Dual-WiFi pool wipes cannot abort active WebSocket tunnels.
 */
public final class NativeWsClient {
    private static final String TAG = "CfwNative";
    private static final String WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final String USER_AGENT = "ChatForWorld-Android-Native/0.1.178";

    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int HANDSHAKE_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 35_000;
    private static final long WATCHDOG_TICK_MS = 3_000L;
    private static final long HEARTBEAT_INTERVAL_MS = 18_000L;
    private static final long HEARTBEAT_MIN_GAP_MS = 5_000L;
    private static final long IDLE_PING_MS = 15_000L;
    private static final long STALE_TIMEOUT_MS = 105_000L;
    private static final long PROBE_TIMEOUT_MS = 12_000L;
    private static final long WRITE_STALL_TIMEOUT_MS = 6_000L;
    private static final int MAX_WRITE_QUEUE = 128;
    private static final int MAX_CONNECT_ADDRESSES = 6;

    private static final int MAX_HEADER_BYTES = 16 * 1024;
    private static final int MAX_HEADER_LINES = 100;
    private static final int MAX_FRAME_BYTES = 512 * 1024;
    private static final int MAX_OUTBOUND_BYTES = 4 * 1024 * 1024;
    private static final int MAX_CONTROL_PAYLOAD = 125;

    private static final int OP_CONTINUATION = 0x0;
    private static final int OP_TEXT = 0x1;
    private static final int OP_BINARY = 0x2;
    private static final int OP_CLOSE = 0x8;
    private static final int OP_PING = 0x9;
    private static final int OP_PONG = 0xA;

    private static final Pattern IPV4_PATTERN =
            Pattern.compile("^\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$");
    private static final Pattern SENSITIVE_QUERY_PATTERN =
            Pattern.compile("([?&](?:token|auth|key|secret|sig|ticket|jwt|session|password|pass)=)[^&#\\s]*",
                    Pattern.CASE_INSENSITIVE);

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();
    private static final AtomicInteger THREAD_SEQ = new AtomicInteger(1);

    private static final ScheduledExecutorService HEARTBEAT_SCHEDULER =
            Executors.newScheduledThreadPool(2, new DaemonThreadFactory("cfw-ws-hb-"));
    private static final ExecutorService CLOSE_EXECUTOR =
            Executors.newCachedThreadPool(new DaemonThreadFactory("cfw-ws-close-"));

    public interface Listener {
        void onOpen();
        void onMessage(String text);
        void onClose(int code, String reason);
        void onError(String errorMsg);
    }

    private static final class ParsedEndpoint {
        final boolean tls;
        final String host;
        final int port;
        final String hostHeader;
        final String requestTarget;

        ParsedEndpoint(boolean tls, String host, int port, String hostHeader, String requestTarget) {
            this.tls = tls;
            this.host = host;
            this.port = port;
            this.hostHeader = hostHeader;
            this.requestTarget = requestTarget;
        }
    }

    private static volatile boolean allowEmulatorLoopback = false;

    public static void setAllowEmulatorLoopback(boolean allow) {
        allowEmulatorLoopback = allow;
    }

    private final String connId;
    private final ParsedEndpoint endpoint;
    private final ReentrantLock writeLock = new ReentrantLock();
    private final ExecutorService writeExecutor;
    private final AtomicInteger pendingWrites = new AtomicInteger(0);
    private final AtomicBoolean closed = new AtomicBoolean(false);
    private final AtomicBoolean closeSent = new AtomicBoolean(false);
    private final AtomicBoolean closeEmitted = new AtomicBoolean(false);

    private volatile Listener listener;
    private volatile Socket socket;
    private volatile OutputStream outputStream;
    private volatile boolean open = false;
    private volatile long heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS;
    private volatile long lastActivityAt = 0L;
    private volatile long lastHeartbeatAt = 0L;
    private volatile long probeDeadlineMs = 0L;
    private volatile long activeWriteStartAt = 0L;
    private volatile ScheduledFuture<?> heartbeatFuture;

    public NativeWsClient(String connId, String url, Listener listener) {
        ParsedEndpoint parsed = parseUrl(url);
        if (parsed == null) {
            throw new IllegalArgumentException("Unsupported or malformed WebSocket URL");
        }
        this.connId = connId;
        this.endpoint = parsed;
        this.listener = listener;
        this.writeExecutor = new ThreadPoolExecutor(
                1,
                1,
                0L,
                TimeUnit.MILLISECONDS,
                new LinkedBlockingQueue<>(MAX_WRITE_QUEUE),
                new DaemonThreadFactory("cfw-ws-write-" + connId + "-")
        );
    }

    public static boolean isValidUrl(String url) {
        return parseUrl(url) != null;
    }

    public static String redactUrl(String text) {
        if (text == null || text.isEmpty()) return "";
        return SENSITIVE_QUERY_PATTERN.matcher(text).replaceAll("$1***");
    }

    private static ParsedEndpoint parseUrl(String rawUrl) {
        if (rawUrl == null) return null;
        String trimmed = rawUrl.trim();
        if (trimmed.isEmpty() || trimmed.length() > 4096) return null;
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

        boolean tls;
        int defaultPort;
        if ("wss".equals(scheme)) {
            tls = true;
            defaultPort = 443;
        } else if ("ws".equals(scheme)) {
            tls = false;
            defaultPort = 80;
        } else {
            return null;
        }

        if (uri.getRawUserInfo() != null) return null;

        String rawHost = uri.getHost();
        if (rawHost == null || rawHost.isEmpty()) return null;
        if (rawHost.indexOf('\r') >= 0 || rawHost.indexOf('\n') >= 0) return null;

        String host = rawHost;
        if (host.startsWith("[") && host.endsWith("]") && host.length() > 2) {
            host = host.substring(1, host.length() - 1);
        }

        if (!tls && !isAllowedPlaintextHost(host)) {
            return null;
        }

        int port = uri.getPort();
        if (port == -1) {
            port = defaultPort;
        } else if (port <= 0 || port > 65535) {
            return null;
        }

        String headerHost = host.indexOf(':') >= 0 ? ("[" + host + "]") : host;
        String hostHeader = (port == defaultPort) ? headerHost : (headerHost + ":" + port);

        String path = uri.getRawPath();
        if (path == null || path.isEmpty()) path = "/";
        String query = uri.getRawQuery();
        String target = (query == null || query.isEmpty()) ? path : (path + "?" + query);
        if (target.indexOf('\r') >= 0 || target.indexOf('\n') >= 0) return null;

        return new ParsedEndpoint(tls, host, port, hostHeader, target);
    }

    private static boolean isAllowedPlaintextHost(String host) {
        String lower = host.toLowerCase(Locale.US);
        return "127.0.0.1".equals(lower)
                || "localhost".equals(lower)
                || (allowEmulatorLoopback && "10.0.2.2".equals(lower));
    }

    private static boolean isIpLiteral(String host) {
        return host.indexOf(':') >= 0 || IPV4_PATTERN.matcher(host).matches();
    }

    public boolean isOpen() {
        return open && !closed.get();
    }

    public void setHeartbeatIntervalMs(long intervalMs) {
        long clamped = Math.max(15_000L, Math.min(120_000L, intervalMs));
        this.heartbeatIntervalMs = clamped;
    }

    public long getHeartbeatIntervalMs() {
        return this.heartbeatIntervalMs;
    }

    private long effectiveStaleTimeoutMs() {
        return Math.max(STALE_TIMEOUT_MS, this.heartbeatIntervalMs * 2L + 25_000L);
    }

    public void connect() {
        Thread readerThread = new Thread(this::runConnection, "cfw-ws-read-" + connId + "-" + THREAD_SEQ.getAndIncrement());
        readerThread.setDaemon(true);
        readerThread.start();
    }

    public boolean sendText(String text) {
        if (text == null || !open || closed.get()) return false;
        byte[] payload = text.getBytes(StandardCharsets.UTF_8);
        if (payload.length > MAX_OUTBOUND_BYTES) return false;
        return enqueueWrite(OP_TEXT, payload, "write");
    }

    public boolean sendPing() {
        if (!open || closed.get()) return false;
        return enqueueWrite(OP_PING, new byte[0], "ping");
    }

    public boolean sendPong(byte[] payload) {
        if (!open || closed.get()) return false;
        return enqueueWrite(OP_PONG, payload == null ? new byte[0] : payload, "pong");
    }

    private boolean enqueueWrite(final int opcode, final byte[] payload, final String label) {
        if (!open || closed.get()) return false;
        long startedAt = activeWriteStartAt;
        if (startedAt > 0L && (nowMs() - startedAt) > WRITE_STALL_TIMEOUT_MS) {
            Log.w(TAG, "ws write stall detected on enqueue id=" + connId + " stalledMs=" + (nowMs() - startedAt));
            abort(1006, label + " stalled");
            return false;
        }
        if (pendingWrites.incrementAndGet() > MAX_WRITE_QUEUE) {
            pendingWrites.decrementAndGet();
            Log.w(TAG, "ws write queue overflow id=" + connId);
            abort(1006, "write queue overflow");
            return false;
        }
        try {
            writeExecutor.execute(() -> {
                pendingWrites.decrementAndGet();
                if (!open || closed.get()) return;
                long writeStart = nowMs();
                activeWriteStartAt = writeStart;
                try {
                    writeFrame(opcode, payload);
                    long elapsed = nowMs() - writeStart;
                    if (elapsed > WRITE_STALL_TIMEOUT_MS && !closed.get()) {
                        Log.w(TAG, "ws write exceeded stall limit id=" + connId + " elapsedMs=" + elapsed);
                        abort(1006, label + " stalled (" + elapsed + "ms)");
                    }
                } catch (IOException error) {
                    abort(1006, label + " failed: " + safeErr(error));
                } finally {
                    activeWriteStartAt = 0L;
                }
            });
            return true;
        } catch (RejectedExecutionException rejected) {
            pendingWrites.decrementAndGet();
            if (!closed.get()) {
                abort(1006, "write queue rejected");
            }
            return false;
        }
    }

    public void sendHeartbeat() {
        checkHeartbeat(HEARTBEAT_MIN_GAP_MS);
    }

    private void checkHeartbeat(long minGapMs) {
        if (!open || closed.get()) return;
        long now = nowMs();
        long writeStart = activeWriteStartAt;
        if (writeStart > 0L && (now - writeStart) > WRITE_STALL_TIMEOUT_MS) {
            Log.w(TAG, "ws write stalled id=" + connId + " stalledMs=" + (now - writeStart));
            abort(1006, "write stalled");
            return;
        }
        long idleMs = now - lastActivityAt;
        long deadline = probeDeadlineMs;
        if (deadline > 0L) {
            if (now >= deadline) {
                Log.i(TAG, "ws wakeup probe timeout id=" + connId + " idleMs=" + idleMs);
                abort(1006, "heartbeat probe timeout");
            }
            return;
        }
        if (idleMs > effectiveStaleTimeoutMs()) {
            // Do not kill immediately after CPU suspend (PowerGenie / PEM): send probe and allow 9s window.
            probeDeadlineMs = now + PROBE_TIMEOUT_MS;
            lastHeartbeatAt = now;
            Log.i(TAG, "ws wakeup probe started id=" + connId + " idleMs=" + idleMs);
            boolean okPing = sendPing();
            boolean okText = sendText("{\"t\":\"ping\"}");
            if (!okPing && !okText && !closed.get()) {
                abort(1006, "wakeup probe write failed");
            }
            return;
        }
        if (now - lastHeartbeatAt < minGapMs) {
            return;
        }
        lastHeartbeatAt = now;
        boolean ok = sendText("{\"t\":\"ping\"}");
        if (ok && idleMs > IDLE_PING_MS) {
            ok = sendPing();
        }
        if (!ok && !closed.get()) {
            abort(1006, "heartbeat write failed");
        }
    }

    public void close(int code, String reason) {
        final int safeCode = sanitizeCloseCode(code);
        final String safeReason = reason == null ? "" : reason;
        if (!closed.compareAndSet(false, true)) {
            return;
        }
        open = false;
        cancelHeartbeat();
        shutdownWriteExecutor();
        CLOSE_EXECUTOR.execute(() -> {
            try {
                sendCloseFrameBestEffort(safeCode, safeReason, 250L);
            } finally {
                closeSocketQuietly();
            }
        });
        emitCloseOnce(safeCode, safeReason);
    }

    public void detachAndClose(int code, String reason) {
        // Detach listener FIRST so superseded or explicitly closed sockets never emit stale events.
        this.listener = null;
        final int safeCode = sanitizeCloseCode(code);
        final String safeReason = reason == null ? "" : reason;
        closed.set(true);
        open = false;
        cancelHeartbeat();
        shutdownWriteExecutor();
        CLOSE_EXECUTOR.execute(() -> {
            try {
                sendCloseFrameBestEffort(safeCode, safeReason, 0L);
            } finally {
                closeSocketQuietly();
            }
        });
    }

    private void abort(int code, String reason) {
        if (!closed.compareAndSet(false, true)) {
            return;
        }
        open = false;
        cancelHeartbeat();
        shutdownWriteExecutor();
        closeSocketQuietly();
        emitCloseOnce(code, reason == null ? "" : reason);
    }

    private Socket connectRawSocket() throws IOException {
        InetAddress[] resolved = InetAddress.getAllByName(endpoint.host);
        if (resolved == null || resolved.length == 0) {
            throw new UnknownHostException(endpoint.host);
        }
        List<InetAddress> ordered = new ArrayList<>(resolved.length);
        for (InetAddress addr : resolved) {
            if (addr instanceof Inet4Address) {
                ordered.add(addr);
            }
        }
        for (InetAddress addr : resolved) {
            if (!(addr instanceof Inet4Address)) {
                ordered.add(addr);
            }
        }

        int maxAttempts = Math.min(ordered.size(), MAX_CONNECT_ADDRESSES);
        int perAddrTimeout = maxAttempts <= 1
                ? CONNECT_TIMEOUT_MS
                : Math.max(4_000, CONNECT_TIMEOUT_MS / Math.min(maxAttempts, 2));

        IOException lastError = null;
        for (int i = 0; i < maxAttempts; i++) {
            if (closed.get()) return null;
            InetAddress addr = ordered.get(i);
            Socket candidate = new Socket();
            // Store before connect() so detachAndClose() can immediately abort a hanging connect.
            this.socket = candidate;
            if (closed.get()) {
                closeSocketQuietly();
                return null;
            }
            try {
                candidate.connect(new InetSocketAddress(addr, endpoint.port), perAddrTimeout);
                return candidate;
            } catch (IOException error) {
                lastError = error;
                try { candidate.close(); } catch (Exception ignored) {}
                if (this.socket == candidate) {
                    this.socket = null;
                }
                if (closed.get()) return null;
                Log.i(TAG, "ws connect fallback id=" + connId + " addr=" + addr.getHostAddress()
                        + " err=" + safeErr(error));
            }
        }
        throw lastError != null ? lastError : new IOException("Connect failed for " + endpoint.host);
    }

    private void runConnection() {
        try {
            if (closed.get()) return;

            Socket rawSocket = connectRawSocket();
            if (rawSocket == null || closed.get()) {
                closeSocketQuietly();
                return;
            }
            rawSocket.setTcpNoDelay(true);
            rawSocket.setKeepAlive(true);
            rawSocket.setSoTimeout(HANDSHAKE_TIMEOUT_MS);

            Socket activeSocket;
            if (endpoint.tls) {
                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                SSLSocket sslSocket = (SSLSocket) factory.createSocket(rawSocket, endpoint.host, endpoint.port, true);
                // Store before startHandshake() so detachAndClose() can immediately abort a hanging TLS handshake.
                this.socket = sslSocket;
                if (closed.get()) {
                    closeSocketQuietly();
                    return;
                }
                SSLParameters params = sslSocket.getSSLParameters();
                if (!isIpLiteral(endpoint.host)) {
                    params.setServerNames(Collections.singletonList(new SNIHostName(endpoint.host)));
                }
                params.setEndpointIdentificationAlgorithm("HTTPS");
                sslSocket.setSSLParameters(params);
                sslSocket.setTcpNoDelay(true);
                sslSocket.setKeepAlive(true);
                sslSocket.setSoTimeout(HANDSHAKE_TIMEOUT_MS);
                sslSocket.startHandshake();

                HostnameVerifier verifier = HttpsURLConnection.getDefaultHostnameVerifier();
                if (verifier == null || !verifier.verify(endpoint.host, sslSocket.getSession())) {
                    try { sslSocket.close(); } catch (Exception ignored) {}
                    throw new SSLPeerUnverifiedException("Hostname verification failed for " + endpoint.host);
                }
                activeSocket = sslSocket;
            } else {
                activeSocket = rawSocket;
            }

            if (closed.get()) {
                closeSocketQuietly();
                return;
            }

            this.socket = activeSocket;
            BufferedInputStream in = new BufferedInputStream(activeSocket.getInputStream(), 16 * 1024);
            this.outputStream = activeSocket.getOutputStream();

            performHandshake(in, this.outputStream);

            if (closed.get()) {
                closeSocketQuietly();
                return;
            }

            activeSocket.setSoTimeout(READ_TIMEOUT_MS);
            long now = nowMs();
            lastActivityAt = now;
            lastHeartbeatAt = now;
            probeDeadlineMs = 0L;
            open = true;

            startHeartbeat();
            Listener l = this.listener;
            if (l != null && !closed.get()) {
                l.onOpen();
            }

            readLoop(in);
        } catch (Exception error) {
            Listener l = this.listener;
            if (closed.compareAndSet(false, true)) {
                open = false;
                cancelHeartbeat();
                shutdownWriteExecutor();
                closeSocketQuietly();
                String msg = safeErr(error);
                if (l != null) {
                    try { l.onError(msg); } catch (Exception ignored) {}
                    if (closeEmitted.compareAndSet(false, true)) {
                        try { l.onClose(1006, msg); } catch (Exception ignored) {}
                    }
                }
            }
        } finally {
            open = false;
            cancelHeartbeat();
            shutdownWriteExecutor();
            closeSocketQuietly();
        }
    }

    private void performHandshake(BufferedInputStream in, OutputStream out) throws IOException {
        byte[] keyBytes = new byte[16];
        SECURE_RANDOM.nextBytes(keyBytes);
        String wsKey = Base64.encodeToString(keyBytes, Base64.NO_WRAP);

        StringBuilder req = new StringBuilder(256);
        req.append("GET ").append(endpoint.requestTarget).append(" HTTP/1.1\r\n");
        req.append("Host: ").append(endpoint.hostHeader).append("\r\n");
        req.append("Upgrade: websocket\r\n");
        req.append("Connection: Upgrade\r\n");
        req.append("Sec-WebSocket-Key: ").append(wsKey).append("\r\n");
        req.append("Sec-WebSocket-Version: 13\r\n");
        req.append("User-Agent: ").append(USER_AGENT).append("\r\n");
        req.append("\r\n");

        writeLock.lock();
        try {
            out.write(req.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();
        } finally {
            writeLock.unlock();
        }

        int[] totalBytes = new int[]{0};
        String statusLine = readAsciiLine(in, totalBytes);
        if (statusLine == null || statusLine.isEmpty()) {
            throw new EOFException("Empty HTTP response during WebSocket handshake");
        }
        String[] parts = statusLine.split(" ", 3);
        if (parts.length < 2 || !parts[0].startsWith("HTTP/1.") || !"101".equals(parts[1])) {
            throw new IOException("WebSocket handshake rejected: " + statusLine);
        }

        Map<String, String> headers = new HashMap<>();
        int lineCount = 0;
        while (true) {
            String line = readAsciiLine(in, totalBytes);
            if (line == null) {
                throw new EOFException("Unexpected EOF in WebSocket handshake headers");
            }
            if (line.isEmpty()) {
                break;
            }
            if (++lineCount > MAX_HEADER_LINES) {
                throw new IOException("Too many HTTP handshake headers");
            }
            int colon = line.indexOf(':');
            if (colon <= 0) continue;
            String name = line.substring(0, colon).trim().toLowerCase(Locale.US);
            String value = line.substring(colon + 1).trim();
            String existing = headers.get(name);
            headers.put(name, existing == null ? value : (existing + ", " + value));
        }

        String upgrade = headers.get("upgrade");
        if (upgrade == null || !"websocket".equalsIgnoreCase(upgrade.trim())) {
            throw new IOException("Invalid Upgrade header: " + upgrade);
        }

        String connection = headers.get("connection");
        if (!hasHeaderToken(connection, "upgrade")) {
            throw new IOException("Invalid Connection header: " + connection);
        }

        String accept = headers.get("sec-websocket-accept");
        String expectedAccept = computeAcceptKey(wsKey);
        if (accept == null || !expectedAccept.equals(accept.trim())) {
            throw new IOException("Invalid Sec-WebSocket-Accept");
        }
    }

    private static boolean hasHeaderToken(String headerValue, String token) {
        if (headerValue == null) return false;
        String[] parts = headerValue.split(",");
        for (String p : parts) {
            if (token.equalsIgnoreCase(p.trim())) return true;
        }
        return false;
    }

    private static String computeAcceptKey(String wsKey) throws IOException {
        try {
            MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
            byte[] digest = sha1.digest((wsKey + WS_GUID).getBytes(StandardCharsets.US_ASCII));
            return Base64.encodeToString(digest, Base64.NO_WRAP);
        } catch (Exception error) {
            throw new IOException("SHA-1 unavailable", error);
        }
    }

    private static String readAsciiLine(InputStream in, int[] totalBytes) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(128);
        int prev = -1;
        while (true) {
            int b = in.read();
            if (b == -1) {
                if (bos.size() == 0) return null;
                break;
            }
            if (++totalBytes[0] > MAX_HEADER_BYTES) {
                throw new IOException("HTTP handshake headers exceeded " + MAX_HEADER_BYTES + " bytes");
            }
            if (b == '\n') {
                break;
            }
            if (prev == '\r') {
                bos.write('\r');
            }
            if (b != '\r') {
                bos.write(b);
            }
            prev = b;
        }
        return new String(bos.toByteArray(), StandardCharsets.US_ASCII);
    }

    private void readLoop(InputStream in) throws IOException {
        byte[] header = new byte[2];
        byte[] extLen = new byte[8];
        ByteArrayOutputStream fragmentBuf = new ByteArrayOutputStream();
        int fragmentOpcode = -1;

        while (!closed.get()) {
            int firstByte;
            try {
                firstByte = in.read();
            } catch (SocketTimeoutException timeout) {
                if (closed.get()) break;
                long now = nowMs();
                long idleMs = now - lastActivityAt;
                long deadline = probeDeadlineMs;
                if (deadline > 0L) {
                    if (now >= deadline) {
                        abort(1006, "read probe timeout");
                        break;
                    }
                    continue;
                }
                if (idleMs > effectiveStaleTimeoutMs()) {
                    probeDeadlineMs = now + PROBE_TIMEOUT_MS;
                    lastHeartbeatAt = now;
                    Log.i(TAG, "ws read wakeup probe id=" + connId + " idleMs=" + idleMs);
                    sendPing();
                    sendText("{\"t\":\"ping\"}");
                    continue;
                }
                lastHeartbeatAt = now;
                sendPing();
                sendText("{\"t\":\"ping\"}");
                continue;
            }
            if (firstByte < 0) {
                if (!closed.get()) {
                    abort(1006, "unexpected eof");
                }
                break;
            }
            int secondByte = in.read();
            if (secondByte < 0) {
                if (!closed.get()) {
                    abort(1006, "unexpected eof");
                }
                break;
            }

            int b0 = firstByte & 0xFF;
            int b1 = secondByte & 0xFF;
            boolean fin = (b0 & 0x80) != 0;
            int rsv = b0 & 0x70;
            int opcode = b0 & 0x0F;
            boolean masked = (b1 & 0x80) != 0;
            int len7 = b1 & 0x7F;

            if (rsv != 0) {
                protocolClose(1002, "non-zero RSV bits");
                break;
            }
            if (masked) {
                protocolClose(1002, "masked server frame");
                break;
            }

            long payloadLen;
            if (len7 < 126) {
                payloadLen = len7;
            } else if (len7 == 126) {
                readFully(in, extLen, 0, 2);
                payloadLen = ((extLen[0] & 0xFFL) << 8) | (extLen[1] & 0xFFL);
            } else {
                readFully(in, extLen, 0, 8);
                if ((extLen[0] & 0x80) != 0) {
                    protocolClose(1002, "invalid 64-bit length");
                    break;
                }
                payloadLen = ((extLen[0] & 0xFFL) << 56)
                        | ((extLen[1] & 0xFFL) << 48)
                        | ((extLen[2] & 0xFFL) << 40)
                        | ((extLen[3] & 0xFFL) << 32)
                        | ((extLen[4] & 0xFFL) << 24)
                        | ((extLen[5] & 0xFFL) << 16)
                        | ((extLen[6] & 0xFFL) << 8)
                        | (extLen[7] & 0xFFL);
            }

            boolean isControl = (opcode & 0x08) != 0;
            if (isControl) {
                if (!fin || payloadLen > MAX_CONTROL_PAYLOAD) {
                    protocolClose(1002, "invalid control frame");
                    break;
                }
            } else if (payloadLen > MAX_FRAME_BYTES) {
                protocolClose(1009, "Message too big");
                break;
            }

            byte[] payload = new byte[(int) payloadLen];
            if (payloadLen > 0) {
                readFully(in, payload, 0, (int) payloadLen);
            }

            lastActivityAt = nowMs();
            probeDeadlineMs = 0L;

            if (isControl) {
                if (opcode == OP_CLOSE) {
                    handlePeerClose(payload);
                    break;
                } else if (opcode == OP_PING) {
                    if (!sendPong(payload) && !closed.get()) {
                        abort(1006, "pong enqueue failed");
                        break;
                    }
                    emitMessage("{\"t\":\"pong\",\"native\":true}");
                } else if (opcode == OP_PONG) {
                    // Synchronize JS _cfwLastPongAt with live native RFC 6455 PONG activity.
                    emitMessage("{\"t\":\"pong\",\"native\":true}");
                } else {
                    protocolClose(1002, "unknown control opcode");
                    break;
                }
                continue;
            }

            if (opcode == OP_TEXT || opcode == OP_BINARY) {
                if (fragmentOpcode != -1) {
                    protocolClose(1002, "interleaved data frame");
                    break;
                }
                if (fin) {
                    if (opcode == OP_TEXT) {
                        emitMessage(new String(payload, StandardCharsets.UTF_8));
                    }
                } else {
                    fragmentOpcode = opcode;
                    fragmentBuf.reset();
                    fragmentBuf.write(payload, 0, payload.length);
                }
            } else if (opcode == OP_CONTINUATION) {
                if (fragmentOpcode == -1) {
                    protocolClose(1002, "unexpected continuation frame");
                    break;
                }
                if (fragmentBuf.size() + payload.length > MAX_FRAME_BYTES) {
                    protocolClose(1009, "Message too big");
                    break;
                }
                fragmentBuf.write(payload, 0, payload.length);
                if (fin) {
                    int doneOpcode = fragmentOpcode;
                    byte[] full = fragmentBuf.toByteArray();
                    fragmentOpcode = -1;
                    fragmentBuf.reset();
                    if (doneOpcode == OP_TEXT) {
                        emitMessage(new String(full, StandardCharsets.UTF_8));
                    }
                }
            } else {
                protocolClose(1002, "unknown data opcode");
                break;
            }
        }
    }

    private void handlePeerClose(byte[] payload) {
        int code = 1005;
        String reason = "";
        if (payload.length == 1) {
            code = 1002;
            reason = "invalid close frame";
        } else if (payload.length >= 2) {
            code = ((payload[0] & 0xFF) << 8) | (payload[1] & 0xFF);
            if (payload.length > 2) {
                reason = new String(payload, 2, payload.length - 2, StandardCharsets.UTF_8);
            }
        }
        closed.set(true);
        open = false;
        cancelHeartbeat();
        shutdownWriteExecutor();
        int echoCode = isValidWireCloseCode(code) ? code : 1000;
        sendCloseFrameBestEffort(echoCode, "", 250L);
        closeSocketQuietly();
        emitCloseOnce(code, reason);
    }

    private void protocolClose(int code, String reason) {
        closed.set(true);
        open = false;
        cancelHeartbeat();
        shutdownWriteExecutor();
        sendCloseFrameBestEffort(code, reason, 250L);
        closeSocketQuietly();
        emitCloseOnce(code, reason);
    }

    private void sendCloseFrameBestEffort(int code, String reason, long lockWaitMs) {
        if (!closeSent.compareAndSet(false, true)) return;
        OutputStream out = this.outputStream;
        if (out == null) return;
        boolean locked = false;
        try {
            locked = lockWaitMs > 0L
                    ? writeLock.tryLock(lockWaitMs, TimeUnit.MILLISECONDS)
                    : writeLock.tryLock();
            if (!locked) return;
            byte[] payload;
            if (isValidWireCloseCode(code)) {
                byte[] reasonBytes = reason == null ? new byte[0] : reason.getBytes(StandardCharsets.UTF_8);
                int reasonLen = Math.min(reasonBytes.length, MAX_CONTROL_PAYLOAD - 2);
                payload = new byte[2 + reasonLen];
                payload[0] = (byte) ((code >> 8) & 0xFF);
                payload[1] = (byte) (code & 0xFF);
                if (reasonLen > 0) {
                    System.arraycopy(reasonBytes, 0, payload, 2, reasonLen);
                }
            } else {
                payload = new byte[0];
            }
            writeFrameLocked(OP_CLOSE, payload);
        } catch (Exception ignored) {
        } finally {
            if (locked) writeLock.unlock();
        }
    }

    private void writeFrame(int opcode, byte[] payload) throws IOException {
        writeLock.lock();
        try {
            writeFrameLocked(opcode, payload);
        } finally {
            writeLock.unlock();
        }
    }

    private void writeFrameLocked(int opcode, byte[] payload) throws IOException {
        OutputStream lockedOut = this.outputStream;
        if (lockedOut == null) {
            throw new IOException("Socket not connected");
        }
        int len = payload == null ? 0 : payload.length;
        int headerLen = 2 + (len < 126 ? 0 : (len <= 65535 ? 2 : 8)) + 4;
        byte[] frame = new byte[headerLen + len];

        int pos = 0;
        frame[pos++] = (byte) (0x80 | (opcode & 0x0F));
        if (len < 126) {
            frame[pos++] = (byte) (0x80 | len);
        } else if (len <= 65535) {
            frame[pos++] = (byte) (0x80 | 126);
            frame[pos++] = (byte) ((len >> 8) & 0xFF);
            frame[pos++] = (byte) (len & 0xFF);
        } else {
            frame[pos++] = (byte) (0x80 | 127);
            long l = len;
            frame[pos++] = (byte) ((l >>> 56) & 0xFF);
            frame[pos++] = (byte) ((l >>> 48) & 0xFF);
            frame[pos++] = (byte) ((l >>> 40) & 0xFF);
            frame[pos++] = (byte) ((l >>> 32) & 0xFF);
            frame[pos++] = (byte) ((l >>> 24) & 0xFF);
            frame[pos++] = (byte) ((l >>> 16) & 0xFF);
            frame[pos++] = (byte) ((l >>> 8) & 0xFF);
            frame[pos++] = (byte) (l & 0xFF);
        }

        byte[] mask = new byte[4];
        SECURE_RANDOM.nextBytes(mask);
        frame[pos++] = mask[0];
        frame[pos++] = mask[1];
        frame[pos++] = mask[2];
        frame[pos++] = mask[3];

        for (int i = 0; i < len; i++) {
            frame[pos + i] = (byte) (payload[i] ^ mask[i & 3]);
        }

        lockedOut.write(frame);
        lockedOut.flush();
    }

    private static void readFully(InputStream in, byte[] buf, int offset, int length) throws IOException {
        int remaining = length;
        int pos = offset;
        while (remaining > 0) {
            int n = in.read(buf, pos, remaining);
            if (n < 0) {
                throw new EOFException("Stream ended before reading " + length + " bytes");
            }
            pos += n;
            remaining -= n;
        }
    }

    private void startHeartbeat() {
        cancelHeartbeat();
        heartbeatFuture = HEARTBEAT_SCHEDULER.scheduleAtFixedRate(() -> {
            try {
                checkHeartbeat(this.heartbeatIntervalMs);
            } catch (Exception ignored) {
            }
        }, WATCHDOG_TICK_MS, WATCHDOG_TICK_MS, TimeUnit.MILLISECONDS);
    }

    private void cancelHeartbeat() {
        ScheduledFuture<?> f = heartbeatFuture;
        heartbeatFuture = null;
        if (f != null) {
            f.cancel(false);
        }
    }

    private void shutdownWriteExecutor() {
        try {
            writeExecutor.shutdownNow();
        } catch (Exception ignored) {}
        pendingWrites.set(0);
        activeWriteStartAt = 0L;
    }

    private void closeSocketQuietly() {
        Socket s = this.socket;
        this.socket = null;
        this.outputStream = null;
        if (s != null) {
            try { s.close(); } catch (Exception ignored) {}
        }
    }

    private void emitMessage(String text) {
        Listener l = this.listener;
        if (l != null && !closed.get()) {
            l.onMessage(text);
        }
    }

    private void emitError(String errorMsg) {
        Listener l = this.listener;
        if (l != null) {
            l.onError(errorMsg == null ? "native ws error" : errorMsg);
        }
    }

    private void emitCloseOnce(int code, String reason) {
        if (!closeEmitted.compareAndSet(false, true)) return;
        Listener l = this.listener;
        if (l != null) {
            l.onClose(code, reason == null ? "" : reason);
        }
    }

    private static int sanitizeCloseCode(int code) {
        if (code == 1000 || (code >= 3000 && code <= 4999)) {
            return code;
        }
        return 1000;
    }

    private static boolean isValidWireCloseCode(int code) {
        return code >= 1000 && code <= 4999 && code != 1005 && code != 1006 && code != 1015;
    }

    private static long nowMs() {
        return SystemClock.elapsedRealtime();
    }

    private static String safeErr(Throwable error) {
        if (error == null) return "unknown error";
        String msg = error.getMessage();
        String cls = error.getClass().getSimpleName();
        if (msg == null || msg.trim().isEmpty()) return cls;
        return cls + ": " + redactUrl(msg.trim());
    }

    private static final class DaemonThreadFactory implements ThreadFactory {
        private final String prefix;
        private final AtomicInteger seq = new AtomicInteger(1);

        DaemonThreadFactory(String prefix) {
            this.prefix = prefix;
        }

        @Override
        public Thread newThread(Runnable r) {
            Thread t = new Thread(r, prefix + seq.getAndIncrement());
            t.setDaemon(true);
            return t;
        }
    }
}
