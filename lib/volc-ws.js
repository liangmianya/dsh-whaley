/**
 * Small dependency-free RFC 6455 client for the Volcengine realtime endpoint.
 * The host installs no third-party packages in the user's profile; this file
 * only uses Node's TLS stack. It deliberately omits extensions/compression.
 */
import tls from 'node:tls';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const MAX_FRAME = 24 * 1024 * 1024;

export class VolcWebSocket extends EventEmitter {
  constructor(url, headers = {}) {
    super();
    this.url = new URL(url);
    if (this.url.protocol !== 'wss:') throw new Error('Whaley only supports wss:// endpoints');
    this.headers = headers;
    this.socket = null;
    this.connected = false;
    this.closed = false;
    this.buffer = Buffer.alloc(0);
    this.handshake = Buffer.alloc(0);
    this.fragments = [];
    this.fragmentOpcode = 0;
    this.closeEmitted = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      const host = this.url.hostname;
      const port = Number(this.url.port || 443);
      this.socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true });
      this.socket.setNoDelay(true);
      this.socket.setKeepAlive(true, 15000);
      this.socket.on('secureConnect', () => {
        const key = crypto.randomBytes(16).toString('base64');
        this.expectedAccept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        const lines = [
          `GET ${this.url.pathname}${this.url.search} HTTP/1.1`,
          `Host: ${this.url.host}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
        ];
        for (const [name, value] of Object.entries(this.headers)) {
          if (value !== undefined && value !== null) lines.push(`${name}: ${value}`);
        }
        this.socket.write(`${lines.join('\r\n')}\r\n\r\n`);
      });
      this.socket.on('data', (chunk) => {
        try {
          if (!this.connected) this._onHandshakeData(chunk, resolve, fail);
          else this._onFrameData(chunk);
        } catch (error) {
          this._fail(error);
          fail(error);
        }
      });
      this.socket.on('error', (error) => {
        if (!this.closed) this.emit('error', error);
        fail(error);
      });
      this.socket.on('close', () => this._onClosed());
    });
  }

  _onHandshakeData(chunk, resolve, reject) {
    this.handshake = Buffer.concat([this.handshake, chunk]);
    const end = this.handshake.indexOf('\r\n\r\n');
    if (end < 0) {
      if (this.handshake.length > 65536) throw new Error('WebSocket handshake response is too large');
      return;
    }
    const head = this.handshake.subarray(0, end).toString('latin1');
    const rest = this.handshake.subarray(end + 4);
    this.handshake = Buffer.alloc(0);
    const [statusLine, ...headerLines] = head.split('\r\n');
    const status = /^HTTP\/\d\.\d\s+(\d+)/.exec(statusLine || '');
    const responseHeaders = {};
    for (const line of headerLines) {
      const colon = line.indexOf(':');
      if (colon > 0) responseHeaders[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
    }
    if (!status || status[1] !== '101') {
      const snippet = rest.subarray(0, Math.min(rest.length, 800)).toString('utf8');
      const error = new Error(`Realtime websocket handshake failed: ${statusLine || 'no status'}${snippet ? ` — ${snippet}` : ''}`);
      error.code = 'WS_HANDSHAKE_FAILED';
      error.status = status ? Number(status[1]) : undefined;
      error.logid = responseHeaders['x-tt-logid'] || responseHeaders['x-tt-log-id'];
      reject(error);
      this.socket.destroy();
      return;
    }
    if (responseHeaders['sec-websocket-accept'] && responseHeaders['sec-websocket-accept'] !== this.expectedAccept) {
      reject(new Error('WebSocket handshake accept mismatch'));
      this.socket.destroy();
      return;
    }
    this.connected = true;
    this.responseHeaders = responseHeaders;
    resolve({ headers: responseHeaders });
    this.emit('open');
    if (rest.length) this._onFrameData(rest);
  }

  _onFrameData(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    for (;;) {
      if (this.buffer.length < 2) return;
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let length = b1 & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        const big = this.buffer.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME)) throw new Error('Realtime websocket frame is too large');
        length = Number(big);
        offset = 10;
      }
      if (length > MAX_FRAME) throw new Error('Realtime websocket frame is too large');
      let mask;
      if (masked) {
        if (this.buffer.length < offset + 4) return;
        mask = this.buffer.subarray(offset, offset + 4);
        offset += 4;
      }
      if (this.buffer.length < offset + length) return;
      let payload = this.buffer.subarray(offset, offset + length);
      this.buffer = this.buffer.subarray(offset + length);
      if (masked) {
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
      }
      if (opcode === 0x8) {
        let code = 1000;
        if (payload.length >= 2) code = payload.readUInt16BE(0);
        const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
        this._sendFrame(0x8, payload.subarray(0, 2));
        this.closeCode = code;
        this.closeReason = reason;
        this.socket.end();
        return;
      }
      if (opcode === 0x9) {
        this._sendFrame(0xa, payload);
        continue;
      }
      if (opcode === 0xa) continue;
      if (opcode === 0x0) {
        if (!this.fragmentOpcode) continue;
        this.fragments.push(payload);
        if (!fin) continue;
        const whole = Buffer.concat(this.fragments);
        const op = this.fragmentOpcode;
        this.fragments = [];
        this.fragmentOpcode = 0;
        this._deliver(op, whole);
        continue;
      }
      if (opcode === 0x1 || opcode === 0x2) {
        if (!fin) {
          this.fragmentOpcode = opcode;
          this.fragments = [payload];
          continue;
        }
        this._deliver(opcode, payload);
      }
    }
  }

  _deliver(opcode, payload) {
    if (opcode === 0x1) this.emit('message', payload.toString('utf8'));
    else if (opcode === 0x2) this.emit('message', payload);
  }

  _sendFrame(opcode, payload) {
    if (this.closed || !this.socket || !this.socket.writable) throw new Error('Realtime websocket is closed');
    const length = payload.length;
    let header;
    if (length < 126) {
      header = Buffer.alloc(6);
      header[1] = 0x80 | length;
    } else if (length < 65536) {
      header = Buffer.alloc(8);
      header[1] = 0x80 | 126;
      header.writeUInt16BE(length, 2);
    } else {
      header = Buffer.alloc(14);
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(length), 2);
    }
    header[0] = 0x80 | opcode;
    const mask = crypto.randomBytes(4);
    mask.copy(header, header.length - 4);
    const masked = Buffer.alloc(length);
    for (let i = 0; i < length; i += 1) masked[i] = payload[i] ^ mask[i % 4];
    this.socket.write(Buffer.concat([header, masked]));
  }

  sendText(text) {
    this._sendFrame(0x1, Buffer.from(text, 'utf8'));
  }

  sendJson(value) {
    this.sendText(JSON.stringify(value));
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    try {
      const payload = Buffer.alloc(2 + Buffer.byteLength(reason));
      payload.writeUInt16BE(code, 0);
      payload.write(reason, 2, 'utf8');
      this._sendFrame(0x8, payload);
    } catch {}
    this.closed = true;
    if (this.socket) this.socket.end();
  }

  _fail(error) {
    if (!this.closed) this.emit('error', error);
    this.closed = true;
    if (this.socket) this.socket.destroy();
  }

  _onClosed() {
    this.closed = true;
    if (this.closeEmitted) return;
    this.closeEmitted = true;
    this.emit('close', { code: this.closeCode, reason: this.closeReason });
  }
}
