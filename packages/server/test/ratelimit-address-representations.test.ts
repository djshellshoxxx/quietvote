// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import { BucketKeyer, v6Prefix56 } from '../src/ratelimit.ts';

test('all IPv4-mapped IPv6 representations normalize to the identical IPv4 /24 bucket', () => {
  const keyer = new BucketKeyer(() => 0);
  const canonical = keyer.bucket('192.0.2.1');
  const equivalents = [
    '192.0.2.254',
    '::ffff:192.0.2.1',
    '::FFFF:192.0.2.1',
    '::ffff:192.0.2.254',
    '0:0:0:0:0:ffff:192.0.2.1',
    '0000:0000:0000:0000:0000:ffff:192.0.2.1',
    '0:0:0:0:0:FFFF:192.0.2.42',
    '::ffff:c000:0201',
    '::ffff:c000:201',
    '::FFFF:C000:02FE',
    '0:0:0:0:0:ffff:c000:0201',
    '0000:0000:0000:0000:0000:ffff:c000:02ff',
    '::ffff:192.0.2.1%eth0',
    '::FFFF:192.0.2.99%12',
    '::ffff:c000:0201%eth0',
    '0:0:0:0:0:ffff:192.0.2.1%lo',
  ];
  for (const addr of equivalents) {
    assert.equal(keyer.bucket(addr), canonical, addr);
  }
  assert.notEqual(keyer.bucket('::ffff:192.0.3.1'), canonical);
  assert.notEqual(keyer.bucket('::ffff:c000:0301'), canonical);
});

test('non-mapped IPv6 addresses with dotted tails stay on the IPv6 /56 branch', () => {
  const keyer = new BucketKeyer(() => 0);
  const v4Bucket = keyer.bucket('192.0.2.1');

  // NAT64 (64:ff9b::/96)
  const nat64 = keyer.bucket('64:ff9b::192.0.2.1');
  assert.notEqual(nat64, v4Bucket);
  assert.equal(keyer.bucket('64:ff9b::c000:0201'), nat64);
  assert.equal(keyer.bucket('64:ff9b:0:ff::1'), nat64);
  assert.equal(keyer.bucket('64:ff9b::192.0.3.1'), nat64);
  assert.notEqual(keyer.bucket('64:ff9b:0:100::1'), nat64);

  // Deprecated IPv4-compatible IPv6 (::192.0.2.1)
  const compat = keyer.bucket('::192.0.2.1');
  assert.notEqual(compat, v4Bucket);
  assert.equal(keyer.bucket('::c000:0201'), compat);
  assert.equal(keyer.bucket('0:0:0:0:0:0:192.0.2.1'), compat);

  // IPv4-translated SIIT (::ffff:0:192.0.2.1) is NOT ::ffff:0:0/96
  const siit = keyer.bucket('::ffff:0:192.0.2.1');
  assert.notEqual(siit, v4Bucket);
  assert.equal(keyer.bucket('::ffff:0:c000:0201'), siit);

  // Documentation prefix with dotted tail
  assert.equal(keyer.bucket('2001:db8::192.0.2.1'), keyer.bucket('2001:db8:0:ff::1'));
});

test('v6Prefix56 and BucketKeyer reject permissive octal/hex/short-quad forms and fall back safely', () => {
  assert.equal(v6Prefix56('64:ff9b::192.0.2.1'), '64:ff9b:0:0/56');
  assert.equal(v6Prefix56('fe80::1%eth0'), 'fe80:0:0:0/56');
  for (const bad of [
    '::ffff:192.0.2.01',
    '::ffff:010.0.0.1',
    '::ffff:0x7f.0.0.1',
    '::ffff:192.0.2',
    '::ffff:256.0.0.1',
    '::ffff:192.0.2.1.',
    '2001:db8::010.0.0.1',
    'fe80::1%',
    'fe80::1%eth 0',
    'not-an-ip',
  ]) {
    assert.equal(v6Prefix56(bad), bad, bad);
  }

  const keyer = new BucketKeyer(() => 0);
  // Invalid octal/short IPv4 spellings must NOT coerce into valid IPv4 /24 buckets
  assert.notEqual(keyer.bucket('192.0.2.01'), keyer.bucket('192.0.2.1'));
  assert.notEqual(keyer.bucket('010.0.0.1'), keyer.bucket('10.0.0.1'));
  assert.notEqual(keyer.bucket('192.0.2'), keyer.bucket('192.0.2.1'));
  assert.notEqual(keyer.bucket('::ffff:192.0.2.01'), keyer.bucket('192.0.2.1'));
  assert.notEqual(keyer.bucket('192.0.2.1%eth0'), keyer.bucket('192.0.2.1'));

  // Domain separation from sentinel strings
  assert.notEqual(keyer.bucket(undefined), keyer.bucket('none'));
  assert.notEqual(keyer.bucket(undefined, 'foo'), keyer.bucket('p:foo'));
  assert.equal(keyer.bucket(undefined, 'a'.repeat(200)), keyer.bucket(undefined, 'a'.repeat(128) + 'b'));
});

test('BucketKeyer rotates its epoch key every 24h', () => {
  let now = 86_400_000 * 10;
  const keyer = new BucketKeyer(() => now);
  const b0 = keyer.bucket('::ffff:192.0.2.1');
  now += 86_399_999;
  assert.equal(keyer.bucket('192.0.2.1'), b0);
  now += 1;
  const b1 = keyer.bucket('192.0.2.1');
  assert.notEqual(b1, b0);
  assert.equal(keyer.bucket('::ffff:c000:0201'), b1);
});
