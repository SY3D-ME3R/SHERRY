// netcheck.js — run this on the SAME device/host where the bot runs:
//   node netcheck.js
//
// It tests connectivity to WhatsApp's servers stage by stage (DNS -> TCP -> TLS -> WSS)
// so we can see EXACTLY where it's getting stuck, instead of guessing.

const dns = require('dns').promises;
const net = require('net');
const tls = require('tls');

const HOSTS = ['web.whatsapp.com', 'g.whatsapp.net'];

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);
}

async function checkDns(host) {
  const start = Date.now();
  try {
    const addrs = await withTimeout(dns.lookup(host, { all: true }), 8000, 'DNS lookup');
    console.log(`✅ DNS OK for ${host} (${Date.now() - start}ms):`, addrs.map(a => a.address).join(', '));
    return addrs[0]?.address;
  } catch (e) {
    console.log(`❌ DNS FAILED for ${host} (${Date.now() - start}ms): ${e.message}`);
    return null;
  }
}

async function checkTcp(host, port = 443) {
  const start = Date.now();
  return withTimeout(new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    socket.on('connect', () => {
      console.log(`✅ TCP connect OK to ${host}:${port} (${Date.now() - start}ms)`);
      socket.destroy();
      resolve(true);
    });
    socket.on('error', (e) => {
      console.log(`❌ TCP connect FAILED to ${host}:${port} (${Date.now() - start}ms): ${e.message}`);
      reject(e);
    });
  }), 8000, `TCP connect to ${host}:${port}`).catch(() => false);
}

async function checkTls(host, port = 443) {
  const start = Date.now();
  return withTimeout(new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host }, () => {
      console.log(`✅ TLS handshake OK with ${host}:${port} (${Date.now() - start}ms), authorized=${socket.authorized}`);
      socket.destroy();
      resolve(true);
    });
    socket.on('error', (e) => {
      console.log(`❌ TLS handshake FAILED with ${host}:${port} (${Date.now() - start}ms): ${e.message}`);
      reject(e);
    });
  }), 8000, `TLS handshake with ${host}:${port}`).catch(() => false);
}

(async () => {
  console.log('--- Network diagnostic: WhatsApp connectivity ---\n');
  for (const host of HOSTS) {
    console.log(`\n>> ${host}`);
    const ip = await checkDns(host);
    if (!ip) continue;
    const tcpOk = await checkTcp(host);
    if (!tcpOk) continue;
    await checkTls(host);
  }
  console.log('\n--- Done ---');
  console.log('Read this top to bottom: the FIRST ❌ line tells you the exact stage that is broken.');
  console.log('- DNS fails      -> DNS resolver / no internet / DNS blocked');
  console.log('- TCP fails      -> firewall / ISP / hosting provider blocking outbound port 443 to this host');
  console.log('- TLS fails      -> proxy/MITM interference or blocked SNI');
  console.log('- All ✅ but bot still hangs -> likely blocked specifically on the WebSocket upgrade/path, or IP-based block by WhatsApp');
  process.exit(0);
})();
