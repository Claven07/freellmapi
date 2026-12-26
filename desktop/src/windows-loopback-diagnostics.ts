import { execFile } from 'node:child_process';

export type LoopbackMtuState = 'enabled' | 'disabled' | 'unknown';

export interface WindowsLoopbackSnapshot {
  /** Providers configured across the machine's TCP templates. */
  congestionProviders: string[];
  ipv4LoopbackLargeMtu: LoopbackMtuState;
  ipv6LoopbackLargeMtu: LoopbackMtuState;
}

export type NetshRunner = (args: string[]) => Promise<string>;

const NETSH_TIMEOUT_MS = 3_000;
const NETSH_MAX_BUFFER = 32 * 1024;

/**
 * Run one read-only netsh query. The timeout and output cap ensure a broken
 * Windows networking utility cannot hold up desktop recovery indefinitely.
 */
function runNetsh(args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      'netsh',
      args,
      { windowsHide: true, timeout: NETSH_TIMEOUT_MS, maxBuffer: NETSH_MAX_BUFFER },
      (_error, stdout) => resolve(stdout ?? ''),
    );
  });
}

/** Parse the provider values printed by `netsh int tcp show supplemental`. */
export function parseCongestionProviders(output: string): string[] {
  const providers = new Set<string>();
  const pattern = /Congestion\s+Control\s+Provider\s*:\s*([A-Za-z0-9_-]+)/gi;
  for (const match of output.matchAll(pattern)) {
    providers.add(match[1]!.toUpperCase());
  }
  return [...providers].sort();
}

/**
 * Parse `Loopback Large MTU` from `netsh int ipv[46] show global`.
 * Unknown is deliberately retained when Windows localizes or changes output.
 */
export function parseLoopbackLargeMtu(output: string): LoopbackMtuState {
  const match = output.match(/Loopback\s+Large\s+Mtu\s*:\s*(enabled|disabled)\b/i);
  return match ? (match[1]!.toLowerCase() as 'enabled' | 'disabled') : 'unknown';
}

/**
 * This is only a configuration correlation, not a diagnosis of the TCP stack.
 * A BBR provider plus an enabled large loopback MTU has been reported by users
 * alongside local TCP stalls on Windows 11.
 */
export function hasPotentialBbrLoopbackIssue(snapshot: WindowsLoopbackSnapshot): boolean {
  const bbrConfigured = snapshot.congestionProviders.some((provider) => /^BBR2?$/.test(provider));
  const largeMtuEnabled =
    snapshot.ipv4LoopbackLargeMtu === 'enabled' || snapshot.ipv6LoopbackLargeMtu === 'enabled';
  return bbrConfigured && largeMtuEnabled;
}

/** Collect a small, read-only snapshot. No subprocesses are started off Windows. */
export async function inspectWindowsLoopbackCompatibility(
  platform: NodeJS.Platform = process.platform,
  run: NetshRunner = runNetsh,
): Promise<WindowsLoopbackSnapshot | null> {
  if (platform !== 'win32') return null;

  const [tcp, ipv4, ipv6] = await Promise.all([
    run(['int', 'tcp', 'show', 'supplemental']),
    run(['int', 'ipv4', 'show', 'global']),
    run(['int', 'ipv6', 'show', 'global']),
  ]);

  return {
    congestionProviders: parseCongestionProviders(tcp),
    ipv4LoopbackLargeMtu: parseLoopbackLargeMtu(ipv4),
    ipv6LoopbackLargeMtu: parseLoopbackLargeMtu(ipv6),
  };
}
