// Test stand-in for a chat webview talking to the desktop bot: a masked RFC 6455 client
// whose Origin, Host and subprotocol headers can be chosen per case.
const http = require('node:http');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

function connectDesktopBot({ port, origin = 'vscode-webview://test-chat', host = `127.0.0.1:${port}`,
  protocol = 'agent-factory-desktop-bot.v1' } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: '/', headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', Host: host, 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
      ...(origin ? { Origin: origin } : {}), ...(protocol ? { 'Sec-WebSocket-Protocol': protocol } : {}) } });
    request.on('response', response => { response.resume(); reject(Object.assign(new Error('rejected ' + response.statusCode), { status: response.statusCode })); });
    request.on('error', reject);
    request.on('upgrade', (_response, socket) => {
      const client = new EventEmitter();
      const messages = [];
      let buffer = Buffer.alloc(0);
      client.messages = messages;
      client.closed = false;
      client.closeCode = undefined;
      const frame = (opcode, payload) => {
        const mask = crypto.randomBytes(4);
        const body = Buffer.from(payload);
        for (let index = 0; index < body.length; index++) body[index] ^= mask[index % 4];
        const header = body.length < 126 ? Buffer.from([0x80 | opcode, 0x80 | body.length])
          : Buffer.from([0x80 | opcode, 0x80 | 126, body.length >> 8, body.length & 0xff]);
        if (!socket.destroyed) socket.write(Buffer.concat([header, mask, body]));
      };
      client.send = message => frame(0x1, JSON.stringify(message));
      client.raw = (opcode, payload) => frame(opcode, payload);
      client.close = () => { frame(0x8, Buffer.from([0x03, 0xe8])); socket.end(); };
      client.destroy = () => socket.destroy();
      client.next = (predicate = () => true, timeout = 3000) => new Promise((done, fail) => {
        const found = messages.find(predicate);
        if (found) { messages.splice(messages.indexOf(found), 1); return done(found); }
        const timer = setTimeout(() => { client.off('message', listener); fail(new Error('timed out waiting for a bot message')); }, timeout);
        const listener = message => {
          if (!predicate(message)) return;
          clearTimeout(timer); client.off('message', listener);
          messages.splice(messages.indexOf(message), 1);
          done(message);
        };
        client.on('message', listener);
      });
      client.waitClosed = (timeout = 3000) => client.closed ? Promise.resolve(client.closeCode) : new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error('connection stayed open')), timeout);
        client.once('closed', code => { clearTimeout(timer); done(code); });
      });
      socket.on('data', chunk => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 2) {
          const opcode = buffer[0] & 0x0f;
          let length = buffer[1] & 0x7f, offset = 2;
          if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4; }
          if (buffer.length < offset + length) return;
          const payload = buffer.subarray(offset, offset + length);
          buffer = buffer.subarray(offset + length);
          if (opcode === 0x1) { const message = JSON.parse(payload.toString('utf8')); messages.push(message); client.emit('message', message); }
          else if (opcode === 0x9) frame(0xA, payload);
          else if (opcode === 0x8) { client.closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1005; }
        }
      });
      socket.on('close', () => { client.closed = true; client.emit('closed', client.closeCode); });
      resolve(client);
    });
    request.end();
  });
}

module.exports = { connectDesktopBot };
