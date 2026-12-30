// Minimal obs-websocket v5 client (built into OBS Studio 28+).
// Implements Hello (op 0) / Identify (op 1, SHA-256 challenge auth) /
// Identified (op 2) / Event (op 5) / Request (op 6) / RequestResponse (op 7).
import WebSocket from 'ws';
import { createHash, randomUUID } from 'node:crypto';

export class ObsError extends Error {
  constructor(message, { code = null, requestType = null } = {}) {
    super(message);
    this.name = 'ObsError';
    this.code = code;
    this.requestType = requestType;
  }
}

/** obs-websocket auth: base64(sha256(base64(sha256(password + salt)) + challenge)) */
export function computeAuth(password, salt, challenge) {
  const secret = createHash('sha256').update(password + salt).digest('base64');
  return createHash('sha256').update(secret + challenge).digest('base64');
}

const FRIENDLY_CONNECT =
  'Could not connect to OBS. Is OBS Studio running, with the WebSocket server enabled? ' +
  'In OBS: Tools → WebSocket Server Settings → check "Enable WebSocket server" (default port 4455).';

export class ObsClient {
  constructor({ url = 'ws://localhost:4455', password = '', requestTimeoutMs = 10000 } = {}) {
    this.url = url;
    this.password = password;
    this.requestTimeoutMs = requestTimeoutMs;
    this.ws = null;
    this.identified = false;
    this.connecting = null;
    this.pending = new Map();
    this.eventHandlers = new Set();
    this.hello = null;
  }

  get connected() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN && this.identified);
  }

  onEvent(handler) {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  }

  async ensureConnected() {
    if (this.connected) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.#connect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  #connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch { /* ignore */ }
        if (this.ws === ws) { this.ws = null; this.identified = false; }
        reject(err);
      };

      const ws = new WebSocket(this.url);
      this.ws = ws;
      this.identified = false;

      const timer = setTimeout(
        () => fail(new ObsError(`${FRIENDLY_CONNECT} (timed out connecting to ${this.url})`)),
        this.requestTimeoutMs,
      );

      ws.on('error', (err) => {
        if (!settled) {
          clearTimeout(timer);
          fail(new ObsError(`${FRIENDLY_CONNECT} (${err.code || err.message} at ${this.url})`));
        }
      });

      ws.on('close', (code) => {
        const wasIdentified = this.identified;
        if (this.ws === ws) { this.ws = null; this.identified = false; }
        for (const [, pending] of this.pending) {
          pending.reject(new ObsError('Connection to OBS was lost. It will reconnect on the next request.'));
        }
        this.pending.clear();
        if (!settled) {
          clearTimeout(timer);
          if (code === 4009) {
            fail(new ObsError(
              'OBS rejected the WebSocket password. Check OBS_WEBSOCKET_PASSWORD matches ' +
              'Tools → WebSocket Server Settings in OBS.',
            ));
          } else if (!wasIdentified) {
            fail(new ObsError(`${FRIENDLY_CONNECT} (connection closed, code ${code})`));
          }
        }
      });

      ws.on('message', (raw) => {
        let msg;
        try { msg = JSON.parse(raw.toString()); } catch { return; }
        const { op, d } = msg;

        if (op === 0) {
          // Hello -> Identify
          this.hello = d;
          const identify = { rpcVersion: d.rpcVersion ?? 1, eventSubscriptions: 2047 };
          if (d.authentication) {
            if (!this.password) {
              clearTimeout(timer);
              fail(new ObsError(
                'OBS requires a WebSocket password but OBS_WEBSOCKET_PASSWORD is not set. ' +
                'Find it in OBS under Tools → WebSocket Server Settings.',
              ));
              return;
            }
            identify.authentication = computeAuth(
              this.password, d.authentication.salt, d.authentication.challenge,
            );
          }
          ws.send(JSON.stringify({ op: 1, d: identify }));
        } else if (op === 2) {
          // Identified
          this.identified = true;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
        } else if (op === 5) {
          for (const handler of this.eventHandlers) {
            try { handler(d); } catch { /* handlers must not break the socket */ }
          }
        } else if (op === 7) {
          const pending = this.pending.get(d.requestId);
          if (!pending) return;
          this.pending.delete(d.requestId);
          clearTimeout(pending.timer);
          if (d.requestStatus?.result) {
            pending.resolve(d.responseData ?? {});
          } else {
            pending.reject(new ObsError(
              d.requestStatus?.comment || `${d.requestType} failed in OBS (code ${d.requestStatus?.code}).`,
              { code: d.requestStatus?.code ?? null, requestType: d.requestType },
            ));
          }
        }
      });
    });
  }

  async request(requestType, requestData = undefined) {
    await this.ensureConnected();
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new ObsError(`OBS did not answer ${requestType} in time. Is OBS frozen or busy?`, { requestType }));
      }, this.requestTimeoutMs);
      this.pending.set(requestId, { resolve, reject, timer });
      const payload = { op: 6, d: { requestType, requestId } };
      if (requestData !== undefined) payload.d.requestData = requestData;
      this.ws.send(JSON.stringify(payload), (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(requestId);
          reject(new ObsError('Connection to OBS was lost. It will reconnect on the next request.', { requestType }));
        }
      });
    });
  }

  async close() {
    if (this.ws) {
      try { this.ws.close(); } catch { /* ignore */ }
      this.ws = null;
      this.identified = false;
    }
  }
}

export function obsClientFromEnv(env = process.env) {
  return new ObsClient({
    url: env.OBS_WEBSOCKET_URL || 'ws://localhost:4455',
    password: env.OBS_WEBSOCKET_PASSWORD || '',
  });
}
