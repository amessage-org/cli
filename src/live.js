// One wake-up can cover several events. The caller owns the durable event cursor.
/** @param {import("./api.js").Client} client */
export function inboxWake(client) {
  /** @type {WebSocket|undefined} */
  let socket;
  let changed = false;
  let nextAttempt = 0;
  /** @type {(() => void)|undefined} */
  let notify;
  function wake() {
    changed = true;
    notify?.();
  }
  async function connect() {
    nextAttempt = Date.now() + 30000;
    try {
      const ticket = await client.liveTicket();
      socket = new WebSocket(ticket.url, ticket.protocols);
      socket.onopen = wake;
      socket.onmessage = wake;
      socket.onerror = () => socket?.close();
      socket.onclose = () => { socket = undefined; wake(); };
    } catch {
      socket = undefined;
    }
  }
  return async (/** @type {number} */ pollMs) => {
    if (!socket && Date.now() >= nextAttempt) void connect();
    if (!changed) {
      await new Promise((resolve) => {
        const timer = setTimeout(done, socket?.readyState === WebSocket.OPEN ? 30000 : pollMs);
        function done() { clearTimeout(timer); notify = undefined; resolve(undefined); }
        notify = done;
      });
    }
    changed = false;
  };
}
