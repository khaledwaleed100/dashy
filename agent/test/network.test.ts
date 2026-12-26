import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickLanAddress, pairingPayload } from '../src/network.ts';

const nic = (address: string, internal = false) => [{ address, family: 'IPv4', internal, netmask: '', mac: '', cidr: null }] as any;

test('prefers real LAN 192.168 over WSL/VPN, skips internal and link-local', () => {
  const ifaces = {
    lo: nic('127.0.0.1', true),
    'vEthernet (WSL)': nic('172.20.0.1'),
    'Wi-Fi': nic('192.168.1.23'),
    VirtualBox: nic('192.168.56.1'),
    Auto: nic('169.254.3.4'),
  };
  assert.equal(pickLanAddress(ifaces), '192.168.1.23');
});
test('falls back to 10.x then 172.16/12; none -> null', () => {
  assert.equal(pickLanAddress({ a: nic('172.20.0.1'), b: nic('10.0.0.5') }), '10.0.0.5');
  assert.equal(pickLanAddress({ a: nic('172.20.0.1') }), '172.20.0.1');
  assert.equal(pickLanAddress({ lo: nic('127.0.0.1', true) }), null);
  assert.equal(pickLanAddress({}), null);
});
test('pairingPayload', () => {
  assert.deepEqual(JSON.parse(pairingPayload('192.168.1.23', 8787, 'abc')), { v: 2, url: 'ws://192.168.1.23:8787', secret: 'abc' });
});
