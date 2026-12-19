// Whether an address is out on the internet. What the server fetches on an admin's word (Play Internet Sound) must
// not be the machine itself, its private network or the cloud's metadata service.
import dns from "node:dns/promises";
import net from "node:net";

const PRIVATE = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) PRIVATE.addSubnet(network, prefix, "ipv4");
// 6to4 (2002::/16) and Teredo (2001::/32) carry an IPv4 address inside, which may be a private one
for (const [network, prefix] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96], ["2002::", 16], ["2001::", 32]] as const) PRIVATE.addSubnet(network, prefix, "ipv6");

/** Whether an IP address is a public one: not loopback, private, link-local, carrier NAT, multicast or reserved */
export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  const ip = mapped ? mapped[1] : address;
  const family = net.isIP(ip);
  if (!family) return false;
  return !PRIVATE.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/**
 * Whether a URL's host is on a list of allowed hosts ("files.example.org", or "*.example.org" for every subdomain).
 * An empty list allows every host
 */
export function hostAllowed(url: string, hosts: readonly string[]): boolean {
  if (!hosts.length) return true;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hosts.some((h) => (h.startsWith("*.") ? host.endsWith(h.slice(1)) : host === h));
}

/** Whether an http(s) URL names a host whose every address is public. A name that does not resolve is not */
export async function urlIsPublic(url: string, lookup: (host: string) => Promise<string[]> = async (host) => (await dns.lookup(host, { all: true })).map((a) => a.address)): Promise<boolean> {
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    host = u.hostname.replace(/^\[|\]$/g, "");
  } catch {
    return false;
  }
  if (net.isIP(host)) return isPublicAddress(host);
  try {
    const addresses = await lookup(host);
    return addresses.length > 0 && addresses.every(isPublicAddress);
  } catch {
    return false;
  }
}
