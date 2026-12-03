// Only a wake signal crosses this channel. Task payloads and result credentials use the HTTP queue.
const channels = new Map();

export function bindWorkerChannel(id, handler) {
  const previous = channels.get(id);
  channels.set(id, handler);
  previous?.drop(4001);
  return () => {
    if (channels.get(id) === handler) channels.delete(id);
  };
}

export function workerChannelState(id) { return channels.has(id); }
export function wakeWorker(id) { channels.get(id)?.wake(); }
export function dropWorkerChannel(id) { channels.get(id)?.drop(4003); }
