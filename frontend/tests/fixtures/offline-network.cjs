const net = require("node:net");

const local = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...input) {
  const args = Array.isArray(input[0]) ? input[0] : input;
  const host =
    typeof args[0] === "object" ? args[0]?.host : typeof args[0] === "number" ? args[1] : undefined;
  if (typeof host === "string" && !local.has(host))
    throw new Error("Test network is loopback-only");
  return originalConnect.apply(this, input);
};

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, options) => {
  const url = new URL(typeof input === "object" && "url" in input ? input.url : input);
  if (url.protocol !== "data:" && !local.has(url.hostname))
    return new Response(null, { status: 404 });
  return originalFetch(input, options);
};
