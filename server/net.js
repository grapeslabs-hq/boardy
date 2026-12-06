// Address checks for deciding whose X-Forwarded-* headers to trust (TRUST_PROXY in server/index.js).

export const isLoopback = (a = '') => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'

/**
 * Loopback or a private address (RFC 1918 IPv4, IPv6 unique-local fc00::/7), for example a reverse proxy container that
 * reaches Boardy over a Docker network.
 */
export function isPrivate(addr = '') {
  const a = String(addr).toLowerCase().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '')
  if (a === '::1') return true
  const v4 = a.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/)
  if (v4) {
    const x = Number(v4[1]), y = Number(v4[2])
    return x === 127 || x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168)
  }
  return /^f[cd][0-9a-f]{2}:/.test(a)
}

const normalize = (addr = '') => String(addr).toLowerCase().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '')

/**
 * Whose X-Forwarded-* headers to trust (TRUST_PROXY):
 *   loopback | private | always | never   fixed rules (private = any private address: every container on the network)
 *   anything else                         comma-separated host names or IP addresses of the proxy itself, for example
 *                                         "proxy": only that container is trusted. Names are resolved at start and
 *                                         every minute; if a name does not resolve, nothing is trusted (fail closed).
 * Returns { trusts(addr), refresh() }; refresh() resolves names once and returns a promise.
 */
export function proxyTrust(spec = 'loopback', { lookup } = {}) {
  const mode = String(spec).trim().toLowerCase()
  if (mode === 'always') return { trusts: () => true, refresh: async () => {} }
  if (mode === 'never') return { trusts: () => false, refresh: async () => {} }
  if (mode === 'loopback') return { trusts: (a) => isLoopback(normalize(a)) || isLoopback(a), refresh: async () => {} }
  if (mode === 'private') return { trusts: (a) => isPrivate(a), refresh: async () => {} }
  const names = mode.split(',').map((s) => s.trim()).filter(Boolean)
  let ips = new Set(names.filter((n) => /^[\d.]+$|:/.test(n)).map(normalize))
  const refresh = async () => {
    const next = new Set()
    for (const n of names) {
      if (/^[\d.]+$|:/.test(n)) { next.add(normalize(n)); continue }
      try { for (const r of await lookup(n, { all: true })) next.add(normalize(r.address)) } catch { /* not resolvable: not trusted */ }
    }
    ips = next
  }
  return { trusts: (a) => ips.has(normalize(a)), refresh }
}
