import { BlockList, isIPv4 } from 'node:net';

/** Builds a matcher from "10.0.0.0/8,192.168.1.0/24,203.0.113.7". */
export function ipAllowList(cidrs: string) {
  const list = new BlockList();
  for (const raw of cidrs.split(',').map((s) => s.trim()).filter(Boolean)) {
    const [addr, bits] = raw.split('/');
    const type = isIPv4(addr) ? 'ipv4' : 'ipv6';
    if (bits) list.addSubnet(addr, Number(bits), type);
    else list.addAddress(addr, type);
  }
  return (ip: string) => {
    const a = ip.replace(/^::ffff:/, '');
    if (!a) return false;
    try { return list.check(a, isIPv4(a) ? 'ipv4' : 'ipv6'); } catch { return false; }
  };
}
