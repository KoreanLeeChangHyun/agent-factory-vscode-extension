"use strict";
/** Minimal loopback-only WebSocket endpoint for chat webviews (RFC 6455 text frames only).
 *  Connections must come from a VS Code webview origin, name the bot subprotocol and
 *  introduce themselves first; every payload is validated by protocol.parseClientMessage. */

const http = require("node:http");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const { PROTOCOL, WEBVIEW_ORIGIN, parseClientMessage } = require("./protocol");

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

class BridgeServer extends EventEmitter {
  constructor({ port, host = "127.0.0.1", allowOrigin = origin => WEBVIEW_ORIGIN.test(origin),
    maxClients = 32, maxPayload = 16 * 1024, helloTimeoutMs = 5000, heartbeatMs = 15000 } = {}) {
    super();
    Object.assign(this, { port, host, allowOrigin, maxClients, maxPayload, helloTimeoutMs, heartbeatMs });
    this.connections = new Map();
    this.sequence = 0;
    this.server = http.createServer((_request, response) => {
      response.writeHead(426, { "Content-Type": "text/plain", Connection: "close" });
      response.end("WebSocket only\n");
    });
    this.server.on("upgrade", (request, socket) => this.upgrade(request, socket));
    this.server.on("clientError", (_error, socket) => socket.destroy());
  }

  start() {
    return new Promise((resolve, reject) => {
      const failed = error => reject(error);
      this.server.once("error", failed);
      this.server.listen(this.port, this.host, () => {
        this.server.off("error", failed);
        this.port = this.server.address().port;
        this.heartbeat = setInterval(() => this.ping(), this.heartbeatMs);
        this.heartbeat.unref?.();
        resolve(this.port);
      });
    });
  }

  stop() {
    clearInterval(this.heartbeat);
    for (const connection of this.connections.values()) this.close(connection, 1001);
    return new Promise(resolve => this.server.close(() => resolve()));
  }

  reject(socket, status) {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }

  upgrade(request, socket) {
    const headers = request.headers;
    const key = headers["sec-websocket-key"];
    const protocols = String(headers["sec-websocket-protocol"] || "").split(",").map(value => value.trim());
    const hosts = [`127.0.0.1:${this.port}`, `localhost:${this.port}`];
    if (request.method !== "GET" || String(headers.upgrade).toLowerCase() !== "websocket" ||
        headers["sec-websocket-version"] !== "13" || typeof key !== "string" ||
        Buffer.from(key, "base64").length !== 16) return this.reject(socket, "400 Bad Request");
    // Host and Origin checks keep web pages and DNS rebinding out; the port only listens on loopback.
    if (!hosts.includes(String(headers.host)) || !this.allowOrigin(String(headers.origin || "")) ||
        !protocols.includes(PROTOCOL)) return this.reject(socket, "403 Forbidden");
    if (this.connections.size >= this.maxClients) return this.reject(socket, "503 Service Unavailable");
    const accept = crypto.createHash("sha1").update(key + GUID).digest("base64");
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${PROTOCOL}\r\n\r\n`);
    socket.setNoDelay(true);
    const connection = { id: "c" + (++this.sequence), socket, buffer: Buffer.alloc(0), alive: true, hello: false, closed: false };
    connection.helloTimer = setTimeout(() => { if (!connection.hello) this.close(connection, 1008); }, this.helloTimeoutMs);
    this.connections.set(connection.id, connection);
    socket.on("data", chunk => this.receive(connection, chunk));
    // http.Server keeps half-open sockets; a peer that ends its side has left.
    socket.on("end", () => this.drop(connection));
    socket.on("close", () => this.drop(connection));
    socket.on("error", () => this.drop(connection));
  }

  receive(connection, chunk) {
    if (connection.closed) return;
    connection.buffer = Buffer.concat([connection.buffer, chunk]);
    while (connection.buffer.length >= 2) {
      const data = connection.buffer;
      const fin = (data[0] & 0x80) !== 0, opcode = data[0] & 0x0f, masked = (data[1] & 0x80) !== 0;
      let length = data[1] & 0x7f, offset = 2;
      if (length === 126) { if (data.length < 4) return; length = data.readUInt16BE(2); offset = 4; }
      else if (length === 127) {
        if (data.length < 10) return;
        const high = data.readUInt32BE(2);
        length = high ? Infinity : data.readUInt32BE(6);
        offset = 10;
      }
      if (!masked) return this.close(connection, 1002);
      if (length > this.maxPayload) return this.close(connection, 1009);
      if (data.length < offset + 4 + length) return;
      const mask = data.subarray(offset, offset + 4);
      const payload = Buffer.from(data.subarray(offset + 4, offset + 4 + length));
      for (let index = 0; index < payload.length; index++) payload[index] ^= mask[index % 4];
      connection.buffer = data.subarray(offset + 4 + length);
      if (opcode === 0x8) return this.close(connection, 1000);
      if (opcode === 0x9) { this.frame(connection, 0xA, payload); continue; }
      if (opcode === 0xA) { connection.alive = true; continue; }
      // Fragmented, binary and reserved frames are outside the contract.
      if (opcode !== 0x1 || !fin) return this.close(connection, 1003);
      connection.alive = true;
      let message;
      try { message = parseClientMessage(JSON.parse(payload.toString("utf8"))); } catch { message = undefined; }
      if (!message || (!connection.hello && message.type !== "hello") || (connection.hello && message.type === "hello"))
        return this.close(connection, 1008);
      if (message.type === "hello") { connection.hello = true; clearTimeout(connection.helloTimer); }
      if (message.type === "bye") return this.close(connection, 1000);
      this.emit("message", connection.id, message);
    }
  }

  frame(connection, opcode, payload) {
    if (connection.closed || connection.socket.destroyed) return;
    const length = payload.length;
    const header = length < 126 ? Buffer.from([0x80 | opcode, length])
      : Buffer.from([0x80 | opcode, 126, length >> 8, length & 0xff]);
    connection.socket.write(Buffer.concat([header, payload]));
  }

  send(id, message) {
    const connection = this.connections.get(id);
    if (!connection || !connection.hello) return false;
    this.frame(connection, 0x1, Buffer.from(JSON.stringify(message), "utf8"));
    return true;
  }

  broadcast(message) {
    for (const id of this.connections.keys()) this.send(id, message);
  }

  ping() {
    for (const connection of [...this.connections.values()]) {
      // Webviews of closed or crashed VS Code windows stop answering; release their slot.
      if (!connection.alive) { this.close(connection, 1001); continue; }
      connection.alive = false;
      this.frame(connection, 0x9, Buffer.alloc(0));
    }
  }

  close(connectionOrId, code = 1000) {
    const connection = typeof connectionOrId === "string" ? this.connections.get(connectionOrId) : connectionOrId;
    if (!connection || connection.closed) return;
    this.frame(connection, 0x8, Buffer.from([code >> 8, code & 0xff]));
    connection.closed = true;
    connection.socket.end();
    this.drop(connection);
  }

  drop(connection) {
    clearTimeout(connection.helloTimer);
    connection.closed = true;
    if (!this.connections.delete(connection.id)) return;
    // A graceful close was already ended after its close frame; destroy only abrupt drops.
    if (!connection.socket.destroyed && !connection.socket.writableEnded) connection.socket.destroy();
    if (connection.hello) this.emit("disconnect", connection.id);
  }
}

module.exports = { BridgeServer };
