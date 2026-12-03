// Private device protocol. This socket signals queue changes; every claim, cancellation
// check and receipt still authenticates against SQLite through the existing HTTPS routes.
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { authenticateWorker } from './worker-jobs.mjs';
import { bindWorkerChannel } from './worker-channel-signals.mjs';
import { clientIp } from './util.mjs';

const endpoint = '/ws/v1/worker';
const generation = randomUUID();
let connectionNumber = 0;

export function attachWorkerChannel(server) {
  const wss = new WebSocketServer({ noServer:true, maxPayload:1024, perMessageDeflate:false });
  const peers = new Map();
  const pending = new Map();

  function upgrade(req, socket, head) {
    const ip = clientIp(req);
    // Standalone Workers send no browser Origin. Reject URL parameters and user/browser credentials.
    if (req.url !== endpoint || req.method !== 'GET' || req.headers.origin ||
        req.headers.cookie || req.headers.authorization || req.headers['sec-websocket-protocol'] ||
        wss.clients.size >= 96 || (pending.get(ip) || 0) >= 8) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req,socket,head,ws => accept(ws,ip));
  }

  function accept(ws,ip) {
    pending.set(ip,(pending.get(ip) || 0) + 1);
    let waiting = true;
    function clearPending() {
      if (!waiting) return;
      waiting = false;
      const n = pending.get(ip) - 1;
      if (n) pending.set(ip,n); else pending.delete(ip);
    }
    let release, bearer, epoch;
    let processing = false, count = 0, windowStarted = Date.now();
    const lastActivity = {at:Date.now()};
    peers.set(ws,lastActivity);
    const authTimeout = setTimeout(()=> ws.terminate(),5000);
    authTimeout.unref();
    function send(type) {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount > 4096) { ws.terminate(); return; }
      ws.send(JSON.stringify({v:1,type,epoch}));
    }
    ws.on('error',()=>ws.terminate());
    ws.on('close',()=>{
      clearPending();
      clearTimeout(authTimeout);
      release?.();
      peers.delete(ws);
    });
    ws.on('message',async (bytes,isBinary)=>{
      if (processing || isBinary) { ws.close(1008); return; }
      processing = true;
      try {
        const now = Date.now();
        if (now-windowStarted>=60000) { windowStarted=now; count=0; }
        if (++count>12) { ws.close(1008); return; }
        const msg=JSON.parse(bytes);
        if (!msg || msg.v!==1 || Array.isArray(msg) || Object.keys(msg).length!==3) {
          ws.close(1008); return;
        }
        if (!bearer) {
          if (msg.type!=='hello' || typeof msg.token!=='string') { ws.close(1008); return; }
          const credential = 'Bearer '+msg.token;
          const identity = await authenticateWorker(credential,ip);
          if (ws.readyState!==WebSocket.OPEN) return;
          bearer = credential;
          epoch = generation+'.'+(++connectionNumber);
          clearPending();
          clearTimeout(authTimeout);
          release = bindWorkerChannel(identity.id,{wake:()=>send('wake'),drop:code=>ws.close(code)});
          send('welcome');
        } else {
          if (msg.type!=='heartbeat' || msg.epoch!==epoch) { ws.close(1008); return; }
          await authenticateWorker(bearer,ip);
          send('heartbeat');
        }
        lastActivity.at = now;
      } catch (error) {
        ws.close(error.status===401 || error.status===403 ? 4003 : 1008);
      } finally { processing=false; }
    });
  }

  const sweep = setInterval(()=>{
    for (const [ws,last] of peers) if (Date.now()-last.at >=45000) ws.terminate();
  },5000);
  sweep.unref();
  server.on('upgrade',upgrade);
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(sweep);
    server.off('upgrade',upgrade);
    for (const ws of wss.clients) ws.terminate();
    wss.close();
  }
  server.once('close',close);
  return close;
}
