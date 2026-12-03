// The only remote notification accepted here is a prompt to check the authenticated
// job queue. Incoming frames never become tool arguments, filenames or shell input.
export function openWakeChannel(conf) {
  const url = new URL('/ws/v1/worker',conf.origin);
  url.protocol = url.protocol==='https:' ? 'wss:' : 'ws:';
  let ws, timer, retry, epoch, wakeWaiter;
  let current = false, pending = false, closed = false, backoff = 1000;

  function signal() {
    pending = true;
    wakeWaiter?.();
  }

  function connect() {
    if (closed || typeof WebSocket !== 'function') return;
    let socket;
    try { socket = new WebSocket(url.href); }
    catch { schedule(); return; }
    ws = socket;
    let last = Date.now();
    epoch = undefined;
    const deadline = setTimeout(()=>socket.close(),7000);
    socket.onopen=()=>{
      if (closed || socket!==ws) { socket.close(); return; }
      socket.send(JSON.stringify({v:1,type:'hello',token:conf.token}));
    };
    socket.onmessage=({data})=>{
      if (closed || socket!==ws) return;
      try {
        if (typeof data!=='string' || data.length>512) throw Error();
        const msg = JSON.parse(data);
        if (msg?.v!==1 || typeof msg.epoch!=='string' || !msg.epoch || msg.epoch.length>100) throw Error();
        if (!epoch) {
          if (msg.type!=='welcome') throw Error();
          clearTimeout(deadline);
          epoch=msg.epoch;
          current=true;
          backoff=1000;
          signal(); // close the registration/first poll race
          timer=setInterval(()=>{
            if (Date.now()-last>=45000) { socket.close(); return; }
            if (socket.readyState===WebSocket.OPEN) socket.send(JSON.stringify({v:1,type:'heartbeat',epoch}));
          },15000);
        } else {
          if (msg.epoch!==epoch || !['wake','heartbeat'].includes(msg.type)) throw Error();
          if (msg.type==='wake') signal();
        }
        last=Date.now();
      } catch { socket.close(); }
    };
    socket.onerror=()=>{}; // onclose backs off while HTTPS stays active
    socket.onclose=({code})=>{
      clearTimeout(deadline);
      if (socket!==ws) return;
      clearInterval(timer);
      ws=undefined;
      current=false;
      signal();
      if (code===4001 || code===4003) { closed=true; return; }
      schedule();
    };
  }

  function schedule() {
    if (closed) return;
    retry=setTimeout(connect, backoff + Math.floor(Math.random() * Math.min(backoff/4,1000)));
    backoff=Math.min(30000,backoff*2);
  }

  connect();
  return {
    get connected() { return current; },
    get stopped() { return closed; },
    async wait() {
      if (!pending && !closed) {
        await new Promise(resolve=>{
          const timeout=setTimeout(resolve,current ? 15000 : 3000);
          wakeWaiter=()=>{ clearTimeout(timeout); resolve(); };
        });
      }
      wakeWaiter=undefined;
      pending=false;
    },
    close() {
      closed=true;
      clearTimeout(retry);
      clearInterval(timer);
      ws?.close();
      signal();
    },
  };
}
