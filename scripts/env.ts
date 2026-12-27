import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';

let dnsPatched = false;

/**
 * Some home/office routers refuse to resolve Neon's *.aws.neon.tech hostnames.
 * Scripts (seed, eval, smoke tests) therefore resolve neon.tech hosts over DNS-over-HTTPS.
 * Production on Vercel never runs this file.
 */
export function installDohDns() {
  if (dnsPatched) return;
  dnsPatched = true;
  const original = dns.lookup.bind(dns);
  const cache = new Map<string, string>();

  const patched = (hostname: string, options: any, callback?: any) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    if (!/\.neon\.tech$/i.test(hostname)) return original(hostname, options, callback);
    const done = (address: string) => {
      if (options?.all) callback(null, [{ address, family: 4 }]);
      else callback(null, address, 4);
    };
    const cached = cache.get(hostname);
    if (cached) return queueMicrotask(() => done(cached));
    fetch(`https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=A`)
      .then((r) => r.json())
      .then((json: any) => {
        const address = json.Answer?.find((a: any) => a.type === 1)?.data;
        if (!address) throw new Error(`DoH found no A record for ${hostname}`);
        cache.set(hostname, address);
        done(address);
      })
      .catch((err) => callback(err));
  };
  (dns as any).lookup = patched;
}

/** Minimal .env loader for tsx scripts (Next.js loads .env.local on its own). */
export function loadEnv() {
  for (const file of ['.env.local', '.env']) {
    const full = path.join(process.cwd(), file);
    if (!fs.existsSync(full)) continue;
    for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
      const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
      if (!match) continue;
      const [, key, raw] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = raw.replace(/^"(.*)"$/, '$1');
    }
  }
  installDohDns();
}
