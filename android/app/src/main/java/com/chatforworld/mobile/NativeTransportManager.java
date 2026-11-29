package com.chatforworld.mobile;

import android.util.Log;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * Manages named native TLS+WebSocket connections keyed by connId (e.g. "mux", "signal", "relay").
 * Guarantees superseded sockets have their listener detached BEFORE opening a replacement so
 * stale close/error callbacks never corrupt the active JS slot.
 */
public final class NativeTransportManager {
    private static final String TAG = "CfwNative";
    private static final Pattern CONN_ID_PATTERN = Pattern.compile("^[A-Za-z0-9._:-]{1,64}$");

    private final ConcurrentHashMap<String, NativeWsClient> clients = new ConcurrentHashMap<>();
    private final Object lifecycleLock = new Object();
    private final ExecutorService heartbeatExecutor = Executors.newFixedThreadPool(2, new ThreadFactory() {
        private final AtomicInteger seq = new AtomicInteger(1);

        @Override
        public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "cfw-transport-hb-" + seq.getAndIncrement());
            t.setDaemon(true);
            return t;
        }
    });

    public interface Listener {
        void onOpen(String connId);
        void onMessage(String connId, String text);
        void onClose(String connId, int code, String reason);
        void onError(String connId, String errorMsg);
    }

    public static boolean isValidConnId(String connId) {
        return connId != null && CONN_ID_PATTERN.matcher(connId).matches();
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

        final NativeWsClient[] holder = new NativeWsClient[1];
        NativeWsClient.Listener wrapped = new NativeWsClient.Listener() {
            @Override
            public void onOpen() {
                if (clients.get(connId) != holder[0]) return;
                if (listener != null) listener.onOpen(connId);
            }

            @Override
            public void onMessage(String text) {
                if (clients.get(connId) != holder[0]) return;
                if (listener != null) listener.onMessage(connId, text);
            }

            @Override
            public void onClose(int code, String reason) {
                if (!clients.remove(connId, holder[0])) return;
                if (listener != null) listener.onClose(connId, code, reason);
            }

            @Override
            public void onError(String errorMsg) {
                if (clients.get(connId) != holder[0]) return;
                if (listener != null) listener.onError(connId, errorMsg);
            }
        };

        final NativeWsClient next;
        try {
            next = new NativeWsClient(connId, url, wrapped);
        } catch (IllegalArgumentException error) {
            Log.w(TAG, "wsOpen rejected: " + error.getMessage());
            return false;
        }
        holder[0] = next;

        synchronized (lifecycleLock) {
            NativeWsClient prev = clients.remove(connId);
            if (prev != null) {
                prev.detachAndClose(1000, "superseded");
            }
            clients.put(connId, next);
            next.connect();
        }
        return true;
    }

    public boolean send(String connId, String text) {
        if (!isValidConnId(connId) || text == null) return false;
        NativeWsClient client = clients.get(connId);
        if (client == null) return false;
        return client.sendText(text);
    }

    public void close(String connId, int code, String reason) {
        if (!isValidConnId(connId)) return;
        NativeWsClient prev;
        synchronized (lifecycleLock) {
            prev = clients.remove(connId);
        }
        if (prev != null) {
            prev.detachAndClose(code, reason);
        }
    }

    public void closeAll() {
        List<NativeWsClient> snapshot;
        synchronized (lifecycleLock) {
            snapshot = new ArrayList<>(clients.values());
            clients.clear();
        }
        for (NativeWsClient client : snapshot) {
            if (client != null) {
                client.detachAndClose(1000, "shutdown");
            }
        }
    }

    public void heartbeatAll() {
        if (clients.isEmpty()) return;
        List<NativeWsClient> snapshot = new ArrayList<>(clients.values());
        for (NativeWsClient client : snapshot) {
            if (client != null && client.isOpen()) {
                heartbeatExecutor.execute(client::sendHeartbeat);
            }
        }
    }
}
