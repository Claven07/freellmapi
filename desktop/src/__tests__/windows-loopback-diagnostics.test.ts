import { describe, expect, it, vi } from 'vitest';
import {
  hasPotentialBbrLoopbackIssue,
  inspectWindowsLoopbackCompatibility,
  parseCongestionProviders,
  parseLoopbackLargeMtu,
  type WindowsLoopbackSnapshot,
} from '../windows-loopback-diagnostics.js';

describe('Windows loopback diagnostics', () => {
  it('parses distinct congestion providers from the TCP template output', () => {
    const output = [
      'Internet Settings:',
      '    Congestion Control Provider : BBR2',
      'Datacenter Settings:',
      '    Congestion Control Provider : CUBIC',
      'Compat Settings:',
      '    Congestion Control Provider : BBR2',
    ].join('\n');

    expect(parseCongestionProviders(output)).toEqual(['BBR2', 'CUBIC']);
  });

  it('parses IPv4 and IPv6 loopback Large MTU states without assuming a default', () => {
    expect(parseLoopbackLargeMtu('Loopback Large Mtu : enabled')).toBe('enabled');
    expect(parseLoopbackLargeMtu('Loopback Large MTU : DISABLED')).toBe('disabled');
    expect(parseLoopbackLargeMtu('output translated by Windows')).toBe('unknown');
  });

  it('flags only the reported BBR plus enabled loopback Large MTU combination', () => {
    const reported: WindowsLoopbackSnapshot = {
      congestionProviders: ['BBR2', 'CUBIC'],
      ipv4LoopbackLargeMtu: 'enabled',
      ipv6LoopbackLargeMtu: 'disabled',
    };
    expect(hasPotentialBbrLoopbackIssue(reported)).toBe(true);
    expect(hasPotentialBbrLoopbackIssue({ ...reported, congestionProviders: ['CUBIC'] })).toBe(false);
    expect(hasPotentialBbrLoopbackIssue({ ...reported, ipv4LoopbackLargeMtu: 'disabled' })).toBe(false);
    expect(hasPotentialBbrLoopbackIssue({ ...reported, ipv4LoopbackLargeMtu: 'unknown' })).toBe(false);
  });

  it('does not spawn netsh on non-Windows platforms', async () => {
    const run = vi.fn(async () => '');
    await expect(inspectWindowsLoopbackCompatibility('linux', run)).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('runs three bounded read-only queries and returns their parsed snapshot on Windows', async () => {
    const run = vi.fn(async (args: string[]) => {
      if (args[1] === 'tcp') return 'Congestion Control Provider : BBR2';
      if (args[1] === 'ipv4') return 'Loopback Large Mtu : enabled';
      if (args[1] === 'ipv6') return 'Loopback Large Mtu : disabled';
      return '';
    });

    await expect(inspectWindowsLoopbackCompatibility('win32', run)).resolves.toEqual({
      congestionProviders: ['BBR2'],
      ipv4LoopbackLargeMtu: 'enabled',
      ipv6LoopbackLargeMtu: 'disabled',
    });
    expect(run).toHaveBeenCalledTimes(3);
    expect(run).toHaveBeenCalledWith(['int', 'tcp', 'show', 'supplemental']);
    expect(run).toHaveBeenCalledWith(['int', 'ipv4', 'show', 'global']);
    expect(run).toHaveBeenCalledWith(['int', 'ipv6', 'show', 'global']);
  });
});
