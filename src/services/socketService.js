/**
 * src/services/socketService.js
 * Singleton Socket.IO Client Manager for Real-Time Chat & State Synchronization
 */

import { io } from 'socket.io-client';
import { getSession } from '../utils/storage';
import { refreshAccessToken } from './api';

function isTokenFresh(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(globalThis.atob(payload));
    return decoded.exp * 1000 > Date.now() + 30000;
  } catch (_) {
    return false;
  }
}

async function getValidSocketToken() {
  const session = await getSession();
  if (!session?.token) return null;
  if (!session.refreshToken || isTokenFresh(session.token)) return session.token;
  try {
    const refreshed = await refreshAccessToken();
    return refreshed || (await getSession())?.token || null;
  } catch (_) {
    return (await getSession())?.token || null;
  }
}

class SocketService {
  constructor() {
    this.socket = null;
    this.isConnecting = false;
    this.listeners = new Map();
    this._refreshingAuth = false;
  }

  /**
   * Derive the base Socket URL from EXPO_PUBLIC_API_BASE_URL
   */
  getSocketUrl() {
    const rawUrl = process.env.EXPO_PUBLIC_API_BASE_URL || 'http://localhost:8080';
    return rawUrl.replace(/\/api\/v1\/?$/, '');
  }

  /**
   * Connect to Socket.IO server with JWT authentication (auto-refreshing stale access tokens)
   */
  async connect() {
    if (this.socket && this.socket.connected) {
      return this.socket;
    }

    if (this.isConnecting) {
      return null;
    }

    this.isConnecting = true;

    try {
      const token = await getValidSocketToken();

      if (!token) {
        console.warn('[SocketService] Cannot connect: No auth token found.');
        this.isConnecting = false;
        return null;
      }

      if (this.socket) {
        this.socket.auth = { token };
        this.socket.connect();
        this.isConnecting = false;
        return this.socket;
      }

      const socketUrl = this.getSocketUrl();

      this.socket = io(socketUrl, {
        auth: { token },
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: 15,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: 20000,
      });

      this.socket.on('connect', () => {
        console.log(`✅ [SocketService] Connected to ${socketUrl} | ID: ${this.socket.id}`);
        this.isConnecting = false;
        // Attach any listeners registered before connection completed
        this._attachQueuedListeners();
      });

      // Attach any listeners registered before socket instance creation
      this._attachQueuedListeners();

      this.socket.on('disconnect', (reason) => {
        console.log(`🔌 [SocketService] Disconnected. Reason: ${reason}`);
        this.isConnecting = false;
      });

      this.socket.on('connect_error', async (err) => {
        console.warn('[SocketService] Connection error:', err.message);
        this.isConnecting = false;
        if (!this._refreshingAuth && /auth|token|expired/i.test(err?.message || '')) {
          this._refreshingAuth = true;
          try {
            const refreshed = await refreshAccessToken();
            if (refreshed && this.socket) {
              this.socket.auth = { token: refreshed };
              this.socket.connect();
            }
          } catch (_) {
            // Keep retry passive until next foreground/connect attempt
          } finally {
            this._refreshingAuth = false;
          }
        }
      });

      return this.socket;
    } catch (err) {
      console.error('[SocketService] Connection exception:', err);
      this.isConnecting = false;
      return null;
    }
  }

  /**
   * Disconnect the active socket session
   */
  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
      this.isConnecting = false;
      console.log('🔌 [SocketService] Disconnected manually.');
    }
  }

  /**
   * Emit an event to the server
   */
  emit(event, payload = {}, callback) {
    if (!this.socket || !this.socket.connected) {
      console.warn(`[SocketService] Cannot emit '${event}': Socket not connected. Attempting reconnect...`);
      this.connect().then(() => {
        if (this.socket && this.socket.connected) {
          this.socket.emit(event, payload, callback);
        }
      });
      return false;
    }

    this.socket.emit(event, payload, callback);
    return true;
  }

  /**
   * Register an event listener (persisted across connects/reconnects)
   */
  on(event, handler) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(handler);

    if (this.socket) {
      this.socket.on(event, handler);
    }
  }

  /**
   * Unregister an event listener
   */
  off(event, handler) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).delete(handler);
      if (this.listeners.get(event).size === 0) {
        this.listeners.delete(event);
      }
    }
    if (this.socket) {
      this.socket.off(event, handler);
    }
  }

  /**
   * Attach all registered listeners to current socket instance
   * @private
   */
  _attachQueuedListeners() {
    if (!this.socket) return;
    for (const [event, handlers] of this.listeners.entries()) {
      for (const handler of handlers) {
        this.socket.off(event, handler);
        this.socket.on(event, handler);
      }
    }
  }

  /**
   * Check connection status
   */
  isConnected() {
    return Boolean(this.socket && this.socket.connected);
  }

  /**
   * Get raw socket instance
   */
  getSocket() {
    return this.socket;
  }
}

const socketService = new SocketService();
export default socketService;
