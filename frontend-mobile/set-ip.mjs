// Cross-platform (Windows + macOS + Linux) replacement for set-ip.sh.
// Detects the machine's real LAN/Wi-Fi IPv4 and writes it into .env as
// EXPO_PUBLIC_API_URL, so the Expo app on a physical phone can reach the backend.
//
// Prefers the Wi-Fi adapter and skips virtual adapters (WSL, Hyper-V, Docker, VPN),
// which is important on Windows where several of those exist at once.
import os from "os";
import fs from "fs";

const PORT = 8000;

// Higher score = more likely to be the adapter the phone can reach.
function score(name) {
  const n = name.toLowerCase();
  // Virtual / non-routable adapters — never pick these.
  if (/(vethernet|wsl|hyper-v|default switch|docker|virtualbox|vmware|vpn|bluetooth|loopback|tailscale|zerotier)/.test(n)) {
    return -1;
  }
  if (/(wi-?fi|wlan|en0)/.test(n)) return 3;   // Wi-Fi
  if (/(ethernet|eth0|en\d)/.test(n)) return 2; // wired LAN
  return 1;                                     // anything else routable
}

function pickIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    const sc = score(name);
    if (sc < 0) continue;
    for (const a of addrs || []) {
      // Skip APIPA/link-local (169.254.x.x) — means DHCP failed, address is dead.
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) {
        candidates.push({ name, ip: a.address, score: sc });
      }
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}

const picked = pickIp();
if (!picked) {
  console.error("set-ip: could not detect a LAN IPv4 address. Are you connected to Wi-Fi?");
  process.exit(1);
}

const url = `http://${picked.ip}:${PORT}/api/v1`;
fs.writeFileSync(".env", `EXPO_PUBLIC_API_URL=${url}\n`);
console.log(`set-ip: using ${picked.name} -> ${picked.ip}`);
console.log(`set-ip: wrote EXPO_PUBLIC_API_URL=${url}`);
