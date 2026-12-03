package com.chatforworld.mobile;

import android.os.SystemClock;
import android.util.Log;

import org.json.JSONObject;

import java.net.URI;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;

/**
 * 类 QQ :MSF 风格的原生 Java 长连接自治管理器：
 * 1. 彻底脱离 WebView 生命周期自治：记住所有活跃通道并在原生 Java 线程中自动指数退避重连，
 *    不再依赖被冻结的 WebView JS 定时器去重新调用 wsOpen()。
 * 2. Mars 风格自适应智慧心跳：按 Wi-Fi / 蜂窝网络动态试探 NAT 超时边界（断连回缩、稳态递增），
 *    在保活不断线与避免触发厂商 PEM 高耗电强杀之间自动平衡。
 * 3. 原生消息缓冲队列：WebView 挂起或渲染进程崩溃重建期间，缓存到达的业务帧并通知原生层弹窗，
 *    页面恢复后按序全量回放，零丢消息。
 * 4. 实时真实状态回调：驱动 KeepAliveService 通知栏如实反映连接态（在线 / 后台重连中 / 等待网络），
 *    彻底杜绝「假保活」。
 */
public final class NativeTransportManager {
    private static final String TAG = "CfwNative";
    private static final Pattern CONN_ID_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]{1,64}$");
    private static final int MAX_BUFFERED_FRAMES_PER_CONN = 256;
    private static final long RECONNECT_MAX_DELAY_MS = 30_000L;

    public interface Listener {
        void onOpen(String connId);
        void onMessage(String connId, String text);
        void onClose(String connId, int code, String reason);
        void onError(String connId, String errorMsg);
        default void onReconnecting(String connId, int attempt, long delayMs, String reason) {}
    }

    public interface StatusListener {
        void onStatusChanged(StatusSnapshot snapshot);
    }

    public static final class StatusSnapshot {
        public final int managedCount;
        public final int openCount;
        public final int reconnectingCount;
        public final int bufferedCount;
        public final boolean networkOnline;
        public final String transport;
        public final long smartHeartbeatMs;
        public final String state; // online | reconnecting | offline | idle

        StatusSnapshot(
                int managedCount,
                int openCount,
                int reconnectingCount,
                int bufferedCount,
                boolean networkOnline,
                String transport,
                long smartHeartbeatMs) {
            this.managedCount = managedCount;
            this.openCount = openCount;
            this.reconnectingCount = reconnectingCount;
            this.bufferedCount = bufferedCount;
            this.networkOnline = networkOnline;
            this.transport = transport;
            this.smartHeartbeatMs = smartHeartbeatMs;
            if (managedCount == 0) {
                this.state = "idle";
            } else if (!networkOnline) {
                this.state = "offline";
            } else if (openCount > 0 && openCount >= managedCount) {
                this.state = "online";
            } else if (openCount > 0) {
                this.state = "online";
            } else if (reconnectingCount > 0) {
                this.state = "reconnecting";
            } else {
                this.state = "offline";
            }
        }

        public String toJson() {
            try {
                JSONObject o = new JSONObject();
                o.put("managedCount", managedCount);
                o.put("openCount", openCount);
                o.put("reconnectingCount", reconnectingCount);
                o.put("bufferedCount", bufferedCount);
                o.put("networkOnline", networkOnline);
                o.put("transport", transport);
                o.put("smartHeartbeatMs", smartHeartbeatMs);
                o.put("state", state);
                return o.toString();
            } catch (Exception ignored) {
                return "{}";
            }
        }
    }

    /** Mars 风格按网络类型隔离的自适应 NAT 智慧心跳状态。 */
    private static final class SmartHeartbeatProfile {
        final long minMs;
        final long maxMs;
        long currentMs;
        long safeCeilingMs;
        int stableSteps;

        SmartHeartbeatProfile(long minMs, long initialMs, long maxMs) {
            this.minMs = minMs;
            this.currentMs = initialMs;
            this.maxMs = maxMs;
            this.safeCeilingMs = maxMs;
            this.stableSteps = 0;
        }

        synchronized void onHealthyCycle() {
            stableSteps++;
            if (stableSteps >= 3 && currentMs < safeCeilingMs) {
                stableSteps = 0;
                currentMs = Math.min(safeCeilingMs, currentMs + 15_000L);
            }
        }

        synchronized void onUnexpectedDrop(long livedMs) {
            stableSteps = 0;
            // 若刚连上不久就被 NAT 掐断，下调安全上限并回缩当前间隔
            if (livedMs > 15_000L && livedMs < currentMs * 2L) {
                safeCeilingMs = Math.max(minMs, Math.min(safeCeilingMs, Math.max(minMs, currentMs - 10_000L)));
            }
            currentMs = Math.max(minMs, currentMs / 2L);
        }

        synchronized long getCurrentMs() {
            return currentMs;
        }
    }

    private static final class ManagedSlot {
        final String connId;
        final String url;
        final String channelKey;
        final String slotKind;
        volatile Listener listener;
        volatile NativeWsClient activeClient;
        volatile AtomicReference<ManagedSlot> clientSlotRef;
        volatile boolean autoReconnect = true;
        volatile boolean everConnected = false;
        volatile boolean connected = false;
        volatile boolean reconnecting = false;
        volatile int retryAttempt = 0;
        volatile long openedAtMs = 0L;
        volatile long connectStartedAtMs = 0L;
        volatile ScheduledFuture<?> retryFuture = null;
        final ArrayDeque<String> bufferedFrames = new ArrayDeque<>();

        ManagedSlot(String connId, String url, Listener listener) {
            this.connId = connId;
            this.url = url;
            this.channelKey = normalizeChannelKey(url);
            this.listener = listener;
            this.slotKind = detectSlotKind(connId);
        }

        void cancelRetry() {
            ScheduledFuture<?> f = retryFuture;
            retryFuture = null;
            if (f != null) {
                f.cancel(false);
            }
        }
    }

    private final ConcurrentHashMap<String, ManagedSlot> slots = new ConcurrentHashMap<>();
    private final Object lifecycleLock = new Object();
    private final SmartHeartbeatProfile wifiProfile = new SmartHeartbeatProfile(30_000L, 40_000L, 120_000L);
    private final SmartHeartbeatProfile cellularProfile = new SmartHeartbeatProfile(25_000L, 30_000L, 90_000L);

    private volatile boolean networkOnline = true;
    private volatile String currentTransport = "wifi";
    private volatile boolean aggressiveMode = false;
    private volatile StatusListener statusListener = null;

    private final ExecutorService heartbeatExecutor = Executors.newFixedThreadPool(2, new DaemonFactory("cfw-transport-hb-"));
    private final ScheduledExecutorService reconnectScheduler = Executors.newScheduledThreadPool(2, new DaemonFactory("cfw-transport-rc-"));

    private static final class DaemonFactory implements ThreadFactory {
        private final String prefix;
        private final AtomicInteger seq = new AtomicInteger(1);

        DaemonFactory(String prefix) {
            this.prefix = prefix;
        }

        @Override
        public Thread newThread(Runnable r) {
            Thread t = new Thread(r, prefix + seq.getAndIncrement());
            t.setDaemon(true);
            return t;
        }
    }

    public static boolean isValidConnId(String connId) {
        return connId != null && CONN_ID_PATTERN.matcher(connId).matches();
    }

    private static String detectSlotKind(String connId) {
        if (connId == null) return "other";
        String lower = connId.toLowerCase(Locale.US);
        if (lower.startsWith("mux")) return "mux";
        if (lower.startsWith("signal")) return "signal";
        if (lower.startsWith("relay")) return "relay";
        return "other";
    }

    /** 忽略短时效 token，仅按协议+主机+路径+code+deviceId 归一化逻辑通道键，用于 WebView 重建后无缝接管原生存活连接。 */
    private static String normalizeChannelKey(String rawUrl) {
        if (rawUrl == null) return "";
        try {
            URI u = new URI(rawUrl.trim());
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.US);
            String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.US);
            int port = u.getPort();
            String path = u.getPath() == null ? "" : u.getPath();
            String code = "";
            String deviceId = "";
            String query = u.getRawQuery();
            if (query != null) {
                for (String part : query.split("&")) {
                    int eq = part.indexOf('=');
                    if (eq <= 0) continue;
                    String k = part.substring(0, eq);
                    String v = part.substring(eq + 1);
                    if ("code".equals(k)) code = v;
                    else if ("deviceId".equals(k)) deviceId = v;
                }
            }
            return scheme + "://" + host + (port > 0 ? (":" + port) : "") + path + "?code=" + code + "&deviceId=" + deviceId;
        } catch (Exception ignored) {
            return rawUrl;
        }
    }

    public void setStatusListener(StatusListener listener) {
        this.statusListener = listener;
        emitStatusChanged();
    }

    public void setAggressiveMode(boolean aggressive) {
        this.aggressiveMode = aggressive;
        applySmartIntervalToOpenClients();
        emitStatusChanged();
    }

    public long getRecommendedHeartbeatMs() {
        if (aggressiveMode) return 22_000L;
        SmartHeartbeatProfile profile = "cellular".equals(currentTransport) ? cellularProfile : wifiProfile;
        return profile.getCurrentMs();
    }

    private void applySmartIntervalToOpenClients() {
        long interval = getRecommendedHeartbeatMs();
        for (ManagedSlot slot : slots.values()) {
            NativeWsClient c = slot.activeClient;
            if (c != null && c.isOpen()) {
                c.setHeartbeatIntervalMs(interval);
            }
        }
    }

    public boolean open(String connId, String url, Listener listener) {
        if (!isValidConnId(connId)) {
            Log.w(TAG, "wsOpen rejected: invalid connId");
            return false;
        }
        if (!NativeWsClient.isValidUrl(url)) {
            Log.w(TAG, "wsOpen rejected: invalid url for id=" + connId);
            return false;
        }

        final String targetKey = normalizeChannelKey(url);
        ManagedSlot adopted = null;
        List<String> framesToReplay = null;
        ManagedSlot nextSlot = null;

        synchronized (lifecycleLock) {
            // 若 WebView 崩溃/回收重建后以新 connId（或刷新后的 token）重连同一逻辑通道，
            // 且原生层已持有存活 socket，直接无缝接管免断线并更新为最新 token URL！
            for (Map.Entry<String, ManagedSlot> entry : new ArrayList<>(slots.entrySet())) {
                ManagedSlot existing = entry.getValue();
                if (existing != null
                        && existing.channelKey.equals(targetKey)
                        && existing.connected
                        && existing.activeClient != null
                        && existing.activeClient.isOpen()) {
                    slots.remove(entry.getKey());
                    existing.cancelRetry();
                    ManagedSlot rebound = new ManagedSlot(connId, url, listener);
                    rebound.activeClient = existing.activeClient;
                    rebound.clientSlotRef = existing.clientSlotRef;
                    rebound.everConnected = true;
                    rebound.connected = true;
                    rebound.reconnecting = false;
                    rebound.openedAtMs = existing.openedAtMs;
                    synchronized (existing.bufferedFrames) {
                        if (!existing.bufferedFrames.isEmpty()) {
                            framesToReplay = new ArrayList<>(existing.bufferedFrames);
                            existing.bufferedFrames.clear();
                        }
                    }
                    // 原子切换底层 NativeWsClient 回调绑定的 slot 引用，保证后续收包与断线自治全部路由到 rebound
                    if (rebound.clientSlotRef != null) {
                        rebound.clientSlotRef.set(rebound);
                    }
                    existing.listener = null;
                    existing.activeClient = null;
                    slots.put(connId, rebound);
                    adopted = rebound;
                    Log.i(TAG, "wsOpen adopted live native socket oldId=" + entry.getKey() + " -> newId=" + connId);
                    break;
                }
            }

            if (adopted == null) {
                // 清理同 connId 或同逻辑通道的旧断线/重连 slot，防止重复拉起后台连接
                ManagedSlot prev = slots.remove(connId);
                if (prev != null) {
                    teardownSlotLocked(prev, 1000, "superseded");
                }
                for (Map.Entry<String, ManagedSlot> entry : new ArrayList<>(slots.entrySet())) {
                    ManagedSlot existing = entry.getValue();
                    if (existing != null && existing.channelKey.equals(targetKey)) {
                        slots.remove(entry.getKey());
                        teardownSlotLocked(existing, 1000, "superseded");
                    }
                }
                nextSlot = new ManagedSlot(connId, url, listener);
                slots.put(connId, nextSlot);
                startClientForSlotLocked(nextSlot);
            }
        }

        if (adopted != null) {
            emitStatusChanged();
            final List<String> replayCopy = framesToReplay;
            // 延迟 30ms 派发 onOpen，确保 JS createTransportSocket() 已返回并挂好 ws.onopen / ws.onmessage
            reconnectScheduler.schedule(() -> {
                ManagedSlot cur = slots.get(connId);
                if (cur == null || !cur.connected) return;
                Listener l = cur.listener;
                if (l != null) {
                    l.onOpen(connId);
                    if (replayCopy != null) {
                        for (String frame : replayCopy) {
                            l.onMessage(connId, frame);
                        }
                    }
                }
            }, 30L, TimeUnit.MILLISECONDS);
            return true;
        }

        emitStatusChanged();
        return nextSlot != null && nextSlot.activeClient != null;
    }

    private void startClientForSlotLocked(final ManagedSlot initialSlot) {
        if (!initialSlot.autoReconnect) return;
        NativeWsClient prevClient = initialSlot.activeClient;
        if (prevClient != null) {
            prevClient.detachAndClose(1000, "reconnecting");
            initialSlot.activeClient = null;
        }

        final NativeWsClient[] holder = new NativeWsClient[1];
        final AtomicReference<ManagedSlot> slotRef = new AtomicReference<>(initialSlot);
        initialSlot.clientSlotRef = slotRef;

        NativeWsClient.Listener wrapped = new NativeWsClient.Listener() {
            @Override
            public void onOpen() {
                final ManagedSlot slot = slotRef.get();
                if (slot == null) return;
                synchronized (lifecycleLock) {
                    if (slots.get(slot.connId) != slot || slot.activeClient != holder[0]) return;
                    slot.everConnected = true;
                    slot.connected = true;
                    slot.reconnecting = false;
                    slot.retryAttempt = 0;
                    slot.openedAtMs = SystemClock.elapsedRealtime();
                    slot.cancelRetry();
                }
                if (holder[0] != null) {
                    holder[0].setHeartbeatIntervalMs(getRecommendedHeartbeatMs());
                    // 原生层重连成功后直接拉取离线待收消息（即使 WebView 仍在休眠也能立刻唤醒收信）
                    if ("signal".equals(slot.slotKind)) {
                        holder[0].sendText("{\"t\":\"pull-pending\"}");
                    } else if ("mux".equals(slot.slotKind)) {
                        holder[0].sendText("{\"_ch\":\"signal\",\"t\":\"pull-pending\"}");
                    }
                }
                emitStatusChanged();
                Listener l = slot.listener;
                if (l != null) l.onOpen(slot.connId);
            }

            @Override
            public void onMessage(String text) {
                final ManagedSlot slot = slotRef.get();
                if (slot == null) return;
                if (slots.get(slot.connId) != slot || slot.activeClient != holder[0]) return;
                Listener l = slot.listener;
                if (l != null) {
                    l.onMessage(slot.connId, text);
                } else {
                    bufferFrame(slot.connId, text);
                }
            }

            @Override
            public void onClose(int code, String reason) {
                final ManagedSlot slot = slotRef.get();
                if (slot == null) return;
                handleClientClose(slot, holder[0], code, reason);
            }

            @Override
            public void onError(String errorMsg) {
                final ManagedSlot slot = slotRef.get();
                if (slot == null) return;
                if (slots.get(slot.connId) != slot || slot.activeClient != holder[0]) return;
                Listener l = slot.listener;
                if (l != null) l.onError(slot.connId, errorMsg);
            }
        };

        try {
            NativeWsClient next = new NativeWsClient(initialSlot.connId, initialSlot.url, wrapped);
            next.setHeartbeatIntervalMs(getRecommendedHeartbeatMs());
            holder[0] = next;
            initialSlot.activeClient = next;
            initialSlot.connected = false;
            initialSlot.connectStartedAtMs = SystemClock.elapsedRealtime();
            next.connect();
        } catch (IllegalArgumentException error) {
            Log.w(TAG, "ws connect rejected: " + error.getMessage());
            initialSlot.autoReconnect = false;
            slots.remove(initialSlot.connId, initialSlot);
        }
    }

    private static boolean isTerminalClose(int code, String reason) {
        if (code == 1000 || code == 1008 || code == 4001 || code == 4003 || code == 4401 || code == 4403) {
            return true;
        }
        String r = String.valueOf(reason == null ? "" : reason).toLowerCase(Locale.US);
        return r.contains("replaced")
                || r.contains(" 400")
                || r.contains(" 401")
                || r.contains(" 403")
                || r.contains(" 404")
                || r.contains(" 405")
                || r.contains(" 410")
                || r.contains(" 426")
                || r.contains(" 501")
                || r.contains("not implemented")
                || r.contains("unauthorized")
                || r.contains("forbidden");
    }

    private void handleClientClose(final ManagedSlot slot, final NativeWsClient closedClient, int code, String reason) {
        boolean shouldScheduleRetry = false;
        int nextAttempt = 0;
        long delayMs = 0L;
        long livedMs = 0L;

        synchronized (lifecycleLock) {
            if (slots.get(slot.connId) != slot) return;
            if (closedClient != null && slot.activeClient != closedClient) return;
            slot.activeClient = null;
            boolean wasConnected = slot.connected;
            slot.connected = false;
            if (wasConnected && slot.openedAtMs > 0L) {
                livedMs = Math.max(0L, SystemClock.elapsedRealtime() - slot.openedAtMs);
            }

            boolean terminal = isTerminalClose(code, reason);
            // 仅对“曾经成功建立过连接”的稳定通道启用原生自治重连；
            // 首次握手失败（例如 Cloudflare Workers /mux/ws 返回 501 触发双路回退、token 过期、多入口故障切换）
            // 必须立即透传 onClose 给 JS 层完成协商与回退。
            if (!terminal && slot.autoReconnect && slot.everConnected) {
                // 仅在曾连通但意外断线时通知智慧心跳回缩 NAT 安全窗口
                if (wasConnected && code == 1006) {
                    SmartHeartbeatProfile profile = "cellular".equals(currentTransport) ? cellularProfile : wifiProfile;
                    profile.onUnexpectedDrop(livedMs);
                }
                slot.reconnecting = true;
                nextAttempt = ++slot.retryAttempt;
                if (networkOnline) {
                    long base = nextAttempt == 1 ? 1200L : Math.min(RECONNECT_MAX_DELAY_MS, 1500L * (1L << Math.min(nextAttempt - 1, 4)));
                    long jitter = (long) (Math.random() * Math.min(1200L, base * 0.25));
                    delayMs = base + jitter;
                    shouldScheduleRetry = true;
                }
            } else {
                slot.autoReconnect = false;
                slot.reconnecting = false;
                slot.cancelRetry();
                slots.remove(slot.connId, slot);
            }
        }

        emitStatusChanged();

        if (shouldScheduleRetry) {
            final int attemptCopy = nextAttempt;
            final long delayCopy = delayMs;
            Log.i(TAG, "native auto-reconnect scheduled id=" + slot.connId
                    + " attempt=" + attemptCopy + " delayMs=" + delayCopy
                    + " reason=" + NativeWsClient.redactUrl(reason));
            Listener l = slot.listener;
            if (l != null) {
                l.onReconnecting(slot.connId, attemptCopy, delayCopy, reason == null ? "" : reason);
            }
            synchronized (lifecycleLock) {
                if (slots.get(slot.connId) == slot && slot.autoReconnect && !slot.connected) {
                    slot.cancelRetry();
                    slot.retryFuture = reconnectScheduler.schedule(() -> {
                        synchronized (lifecycleLock) {
                            if (slots.get(slot.connId) != slot || !slot.autoReconnect || slot.connected || !networkOnline) {
                                return;
                            }
                            slot.retryFuture = null;
                            startClientForSlotLocked(slot);
                        }
                        emitStatusChanged();
                    }, delayCopy, TimeUnit.MILLISECONDS);
                }
            }
            return;
        }

        if (slot.autoReconnect && slot.everConnected && !networkOnline) {
            // 离线状态下保持 slot 挂载并通知 JS 进入重连等待态，待网络恢复由原生层立刻拉起
            Listener l = slot.listener;
            if (l != null) {
                l.onReconnecting(slot.connId, nextAttempt, 0L, "network_offline");
            }
            return;
        }

        Listener l = slot.listener;
        if (l != null) {
            l.onClose(slot.connId, code, reason);
        }
    }

    public boolean send(String connId, String text) {
        if (!isValidConnId(connId) || text == null) return false;
        ManagedSlot slot = slots.get(connId);
        if (slot == null) return false;
        NativeWsClient client = slot.activeClient;
        if (client == null || !client.isOpen()) return false;
        return client.sendText(text);
    }

    public void close(String connId, int code, String reason) {
        if (!isValidConnId(connId)) return;
        ManagedSlot prev;
        synchronized (lifecycleLock) {
            prev = slots.remove(connId);
            if (prev != null) {
                teardownSlotLocked(prev, code, reason);
            }
        }
        emitStatusChanged();
    }

    public void closeAll() {
        List<ManagedSlot> snapshot;
        synchronized (lifecycleLock) {
            snapshot = new ArrayList<>(slots.values());
            slots.clear();
            for (ManagedSlot slot : snapshot) {
                if (slot != null) {
                    teardownSlotLocked(slot, 1000, "shutdown");
                }
            }
        }
        emitStatusChanged();
    }

    private void teardownSlotLocked(ManagedSlot slot, int code, String reason) {
        slot.autoReconnect = false;
        slot.reconnecting = false;
        slot.connected = false;
        slot.cancelRetry();
        slot.listener = null;
        NativeWsClient client = slot.activeClient;
        slot.activeClient = null;
        if (client != null) {
            client.detachAndClose(code, reason);
        }
    }

    /** 判断是否为真实业务消息帧（排除心跳与 __server__ 握手/在线态控制帧，防止后台重连时误弹未读提醒）。 */
    public static boolean isUserPayloadFrame(String text) {
        if (text == null || text.isEmpty()) return false;
        if (text.contains("\"t\":\"pong\"")
                || text.contains("\"t\":\"ping\"")
                || text.contains("\"from\":\"__server__\"")) {
            return false;
        }
        return true;
    }

    /** 缓存 WebView 暂不可达时收到的业务消息帧，待页面恢复后全量回放。 */
    public void bufferFrame(String connId, String text) {
        if (connId == null || !isUserPayloadFrame(text)) return;
        ManagedSlot slot = slots.get(connId);
        if (slot == null) return;
        synchronized (slot.bufferedFrames) {
            while (slot.bufferedFrames.size() >= MAX_BUFFERED_FRAMES_PER_CONN) {
                slot.bufferedFrames.pollFirst();
            }
            slot.bufferedFrames.addLast(text);
        }
        emitStatusChanged();
    }

    public List<String> drainBufferedFrames(String connId) {
        ManagedSlot slot = slots.get(connId);
        if (slot == null) return new ArrayList<>();
        synchronized (slot.bufferedFrames) {
            List<String> out = new ArrayList<>(slot.bufferedFrames);
            slot.bufferedFrames.clear();
            return out;
        }
    }

    public boolean hasAnyManagedConnections() {
        return !slots.isEmpty();
    }

    /** 供 KeepAliveService 与 NetworkCallback 调用：网络恢复或切网时直接由原生层触发探活或立即重连。 */
    public void onNetworkStateChanged(boolean online, String transport) {
        boolean prevOnline = this.networkOnline;
        String prevTransport = this.currentTransport;
        this.networkOnline = online;
        if (transport != null && !transport.isEmpty()) {
            this.currentTransport = transport;
        }
        boolean switchedTransport = online && prevOnline && !this.currentTransport.equals(prevTransport);
        if (online) {
            applySmartIntervalToOpenClients();
            ensureConnectedOrHeartbeat(switchedTransport || !prevOnline);
        } else {
            emitStatusChanged();
        }
    }

    public void heartbeatAll() {
        ensureConnectedOrHeartbeat(false);
    }

    /**
     * 核心保活心跳入口（由 KeepAliveService / AlarmManager 驱动）：
     *  - 已连接通道：发原生心跳并推进 Mars 智慧心跳稳态计数；
     *  - 已断开但托管中的通道：立刻在原生线程拉起重连（彻底消除「空壳保活」）。
     */
    public void ensureConnectedOrHeartbeat(boolean forceReconnectNow) {
        if (slots.isEmpty()) return;
        List<ManagedSlot> snapshot = new ArrayList<>(slots.values());
        boolean anyHealthyHeartbeat = false;
        long smartMs = getRecommendedHeartbeatMs();

        for (ManagedSlot slot : snapshot) {
            if (slot == null) continue;
            NativeWsClient client = slot.activeClient;
            if (slot.connected && client != null && client.isOpen()) {
                client.setHeartbeatIntervalMs(smartMs);
                heartbeatExecutor.execute(client::sendHeartbeat);
                if (slot.openedAtMs > 0L && (SystemClock.elapsedRealtime() - slot.openedAtMs) >= 60_000L) {
                    anyHealthyHeartbeat = true;
                }
            } else if (slot.autoReconnect && networkOnline) {
                synchronized (lifecycleLock) {
                    if (slots.get(slot.connId) == slot && slot.autoReconnect && !slot.connected) {
                        boolean handshakeInFlight = slot.activeClient != null
                                && (SystemClock.elapsedRealtime() - slot.connectStartedAtMs) < 5_000L;
                        if (!handshakeInFlight && (forceReconnectNow || (slot.activeClient == null && slot.retryFuture == null))) {
                            slot.cancelRetry();
                            slot.reconnecting = true;
                            Log.i(TAG, "native tick kicking reconnect id=" + slot.connId + " force=" + forceReconnectNow);
                            startClientForSlotLocked(slot);
                        }
                    }
                }
            }
        }
        if (anyHealthyHeartbeat && !aggressiveMode) {
            SmartHeartbeatProfile profile = "cellular".equals(currentTransport) ? cellularProfile : wifiProfile;
            profile.onHealthyCycle();
        }
        emitStatusChanged();
    }

    public StatusSnapshot getStatusSnapshot() {
        int managed = 0;
        int open = 0;
        int reconnecting = 0;
        int buffered = 0;
        for (ManagedSlot slot : slots.values()) {
            if (slot == null) continue;
            managed++;
            NativeWsClient c = slot.activeClient;
            if (slot.connected && c != null && c.isOpen()) {
                open++;
            } else if (slot.reconnecting || slot.autoReconnect) {
                reconnecting++;
            }
            synchronized (slot.bufferedFrames) {
                buffered += slot.bufferedFrames.size();
            }
        }
        return new StatusSnapshot(
                managed,
                open,
                reconnecting,
                buffered,
                networkOnline,
                currentTransport,
                getRecommendedHeartbeatMs()
        );
    }

    private void emitStatusChanged() {
        StatusListener l = this.statusListener;
        if (l != null) {
            try {
                l.onStatusChanged(getStatusSnapshot());
            } catch (Exception ignored) {}
        }
    }
}
