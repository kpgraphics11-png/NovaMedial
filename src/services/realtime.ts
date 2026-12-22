import { normalizeServerBaseUrl, SHARED_PUBLIC_APP_URL } from '../utils/socialLogic.ts';

function readDeviceSessionId(): string {
  try {
    return localStorage.getItem('nova_device_session_id') || '';
  } catch {
    return '';
  }
}

function readAuthToken(): string {
  try {
    return localStorage.getItem('nova_auth_token') || '';
  } catch {
    return '';
  }
}

type RealtimeEventHandler = (event: any) => void;

class RealtimeClient {
  private ws: WebSocket | null = null;
  private uid: string | null = null;
  private listeners = new Set<RealtimeEventHandler>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private backoffMs = 1000;
  private closedManually = false;

  connect(uid: string) {
    if (!uid || typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
    if (!readAuthToken()) return;
    if (this.uid === uid && this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.disconnect();
    this.uid = uid;
    this.closedManually = false;
    this.backoffMs = 1000;
    this.openSocket();
  }

  private getWsUrl(uid: string): string {
    const sessParam = encodeURIComponent(readDeviceSessionId());
    const tokenParam = encodeURIComponent(readAuthToken());
    if (window.location.protocol === 'file:') {
      const server = normalizeServerBaseUrl(
        localStorage.getItem('nova_api_server_url'),
        SHARED_PUBLIC_APP_URL
      );
      const wsBase = server.replace(/^http/, 'ws').replace(/\/+$/, '');
      return `${wsBase}/ws?uid=${encodeURIComponent(uid)}&sessionId=${sessParam}&token=${tokenParam}`;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws?uid=${encodeURIComponent(uid)}&sessionId=${sessParam}&token=${tokenParam}`;
  }

  private openSocket() {
    if (this.closedManually || !this.uid) return;
    if (!readAuthToken()) return;
    const currentUid = this.uid;

    try {
      const ws = new WebSocket(this.getWsUrl(currentUid));
      this.ws = ws;

      ws.onopen = () => {
        this.backoffMs = 1000;
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try {
              this.ws.send(JSON.stringify({ type: 'ping' }));
            } catch {}
          }
        }, 15000);
      };

      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data));
          this.listeners.forEach((cb) => {
            try {
              cb(parsed);
            } catch {}
          });
        } catch {}
      };

      ws.onclose = (evt) => {
        if (this.pingTimer) {
          clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        this.ws = null;
        if (evt.code === 4001) {
          this.closedManually = true;
          this.uid = null;
          try {
            localStorage.removeItem('nova_auth_token');
          } catch {}
          try {
            window.dispatchEvent(
              new CustomEvent('nova:session-revoked', {
                detail: { reason: evt.reason || 'Your session was revoked. Please sign in again.' }
              })
            );
          } catch {}
          return;
        }
        if (!this.closedManually && this.uid === currentUid && readAuthToken()) {
          const delay = this.backoffMs;
          this.backoffMs = Math.min(8000, this.backoffMs * 2);
          this.reconnectTimer = setTimeout(() => this.openSocket(), delay);
        }
      };

      ws.onerror = () => {
        // Silent; onclose handles resilient reconnect + HTTP polling continues in parallel
      };
    } catch {
      // HTTP polling fallback remains active
    }
  }

  disconnect() {
    this.closedManually = true;
    this.uid = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }

  sendTyping(receiverId: string, isTyping: boolean) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'typing', receiverId, isTyping }));
      } catch {}
    }
  }

  subscribe(handler: RealtimeEventHandler): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }
}

export const realtime = new RealtimeClient();
