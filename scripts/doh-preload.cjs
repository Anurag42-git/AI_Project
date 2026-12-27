// Local-dev helper only: some home routers refuse to resolve Neon's hostname.
// Run `npm run dev:doh` to load this before Next.js. Not used on Vercel.
const dns = require('node:dns');
const original = dns.lookup.bind(dns);
const cache = new Map();

dns.lookup = function lookup(hostname, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }
  if (!/\.neon\.tech$/i.test(String(hostname))) return original(hostname, options, callback);
  const done = (address) => {
    if (options && options.all) callback(null, [{ address, family: 4 }]);
    else callback(null, address, 4);
  };
  const hit = cache.get(hostname);
  if (hit) return process.nextTick(() => done(hit));
  fetch(`https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=A`)
    .then((r) => r.json())
    .then((json) => {
      const answer = (json.Answer || []).find((a) => a.type === 1);
      if (!answer) throw new Error('No A record for ' + hostname);
      cache.set(hostname, answer.data);
      done(answer.data);
    })
    .catch((err) => callback(err));
};
