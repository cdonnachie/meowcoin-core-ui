'use strict';
// Run with: node --test
//
// The server's pure parts. Everything that talks to the node is left to a real node; what is
// worth testing here is the judgement calls and the key derivation.
const test = require('node:test');
const assert = require('node:assert');
const {
  throwIfWarmingUp, cached, classifyFetchError, peerNetwork, splitUnits,
  encryptionOf, addressList, blockStats, blockReward, algoOf, hashesFor, chartBuckets, minedMaturing,
  uniqueWarnings, hashrateItem,
} = require('./server.js');
const keys = require('./keys.js');
const { qrMatrix } = require('./public/qr.js');

test('algorithm from the block version: the AuxPoW bit means Scrypt', () => {
  // Versions seen on mainnet: chain id 9 in bits 16 to 20, and the AuxPoW bit on Scrypt blocks
  assert.equal(algoOf(0x30090000), 'meowpow');
  assert.equal(algoOf(0x30090100), 'scrypt');
  assert.equal(algoOf(0x30090000 | (1 << 8)), 'scrypt');
  assert.equal(algoOf(undefined), 'meowpow', 'no version does not throw');
});

test('block stats: counts per algorithm in the window, and the hashrate their difficulty stands for', () => {
  const points = [
    { time: 99, diff: 5, algo: 'meowpow' }, // before the window
    { time: 100, diff: 2, algo: 'meowpow' },
    { time: 150, diff: 9, algo: 'scrypt' },
    { time: 170, diff: 4, algo: 'meowpow' },
    { time: 200, diff: 5, algo: 'scrypt' }, // at the end, which is exclusive
  ];
  const s = blockStats(points, 100, 200);
  assert.deepEqual([s.blocks, s.meowpow, s.scrypt, s.seconds], [3, 2, 1, 100]);
  assert.equal(s.hashrate.meowpow, hashesFor(6) / 100);
  assert.equal(s.hashrate.scrypt, hashesFor(9) / 100);
  assert.equal(hashesFor(1), 2 ** 32);
});

test('chart buckets: an algorithm without a block in a period has no hashrate, not zero', () => {
  const b = chartBuckets([
    { time: 0, diff: 10, algo: 'meowpow' }, { time: 30, diff: 20, algo: 'meowpow' },
    { time: 70, diff: 4, algo: 'scrypt' },
  ], 0, 120, 60);
  assert.equal(b.length, 2);
  assert.deepEqual([b[0].blocks, b[0].meowpow, b[0].scrypt], [2, 2, 0]);
  assert.equal(b[0].hashrate.meowpow, hashesFor(30) / 60);
  assert.equal(b[0].difficulty.meowpow, 15);
  assert.strictEqual(b[0].hashrate.scrypt, null);
  assert.strictEqual(b[1].hashrate.meowpow, null);
  assert.equal(b[1].difficulty.scrypt, 4);
});

test('block reward: 5000 MEWC halving every 2,100,000 blocks, 40% of the subsidy to the fund', () => {
  assert.deepEqual(blockReward(1_700_000, 'main'), { subsidy: 5000, fund: 2000, miner: 3000, percent: 40 });
  assert.deepEqual(blockReward(2_100_000, 'main'), { subsidy: 2500, fund: 1000, miner: 1500, percent: 40 });
  assert.deepEqual(blockReward(10, 'test'), { subsidy: 5000, fund: 750, miner: 4250, percent: 15 });
  assert.equal(blockReward(150, 'regtest').subsidy, 2500);
  assert.equal(blockReward(2_100_000 * 64, 'main').subsidy, 0);
});

test('mined coins maturing: spendable at 101 confirmations, each coinbase once', () => {
  assert.equal(minedMaturing([{ category: 'receive', amount: 5, confirmations: 3 }]), null);
  assert.deepEqual(minedMaturing([
    { category: 'immature', txid: 'a', vout: 0, amount: 3000, confirmations: 40 },
    { category: 'immature', txid: 'a', vout: 0, amount: 3000, confirmations: 40 }, // listed twice
    { category: 'immature', txid: 'b', vout: 0, amount: 3000.5, confirmations: 0 },
    { category: 'generate', txid: 'c', vout: 0, amount: 3000, confirmations: 500 },
  ]), { amount: 6000.5, count: 2, nextBlocks: 61, lastBlocks: 101 });
});

test('encryption state: none, locked, unlocked, run out', () => {
  assert.deepEqual(encryptionOf({ walletversion: 169900 }), { encryption: 'none', unlockedUntil: null });
  assert.deepEqual(encryptionOf({ unlocked_until: 0 }), { encryption: 'locked', unlockedUntil: null });
  const later = Math.floor(Date.now() / 1000) + 600;
  assert.deepEqual(encryptionOf({ unlocked_until: later }), { encryption: 'unlocked', unlockedUntil: later });
  assert.equal(encryptionOf({ unlocked_until: Math.floor(Date.now() / 1000) - 5 }).encryption, 'locked');
});

test('addresses: given out ones held or not, change only while it holds, most held first', () => {
  const list = addressList(
    [{ address: 'A', amount: 0 }, { address: 'B', amount: 5 }],
    [{ address: 'B', amount: 2 }, { address: 'B', amount: 1.5 }, { address: 'C', amount: 10 }],
    [{ category: 'immature', address: 'M', amount: 1.5 }, { category: 'generate', address: 'M', amount: 1.5 }],
  );
  assert.deepEqual(list, [
    { address: 'C', mewc: 10, maturing: 0 }, { address: 'B', mewc: 3.5, maturing: 0 },
    { address: 'M', mewc: 0, maturing: 1.5 }, { address: 'A', mewc: 0, maturing: 0 },
  ]);
});

test('the home screen shows the MeowPoW hashrate with its unit', () => {
  assert.deepEqual(hashrateItem(0), { text: '–', subtext: '' });
  assert.deepEqual(hashrateItem(2.5e12), { text: '2.5', subtext: 'TH/s' });
  assert.deepEqual(hashrateItem(512e9), { text: '512', subtext: 'GH/s' });
});

test('keys: BIP32 test vector 1, through the descriptor forms the wallet lists', () => {
  const m = 'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi';
  const m0h = 'xprv9uHRZZhk6KAJC1avXpDAp4MDc3sQKNxDiPvvkX8Br5ngLNv1TxvUxt4cV1rGL5hj6KCesnDYUhd7oWgT11eZG7XnxHrnYeSvkzY7d2bhkJ7';
  const m0h1 = 'xprv9wTYmMFdV23N2TdNG573QoEsfRrWKQgWeibmLntzniatZvR9BmLnvSxqu53Kw1UmYPxLgboyZQaXwTCg8MSY3H2EU4pWcQDnRnrVA1xe8fs';
  const want = keys.parseXprv(m0h1).key;
  // The master key with the path after it (as listdescriptors gives a wallet's own), and a key
  // with an origin above it, ' or h
  assert.ok(keys.deriveFromDescriptor(`wpkh(${m}/0h/*)#abcdefgh`, 'm/0h/1').equals(want));
  assert.ok(keys.deriveFromDescriptor(`wpkh([3442193e]${m}/0h/*)`, 'm/0h/1').equals(want));
  assert.ok(keys.deriveFromDescriptor(`wpkh([3442193e/0']${m0h}/*)`, "m/0'/1").equals(want));
  assert.equal(keys.publicKey(want).toString('hex'), '03501e454bf00751f24b1b489aa925215d66af2234e3891c3b21a52bedb3cd711c');
  assert.throws(() => keys.deriveFromDescriptor(`wpkh([3442193e/0h]${m0h}/*)`, 'm/1h/1'), /not under this descriptor/);
  assert.throws(() => keys.deriveFromDescriptor('wpkh(xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8/0/*)', 'm/0/1'));
});

test('keys: WIF with the compressed flag, prefix 112 on mainnet', () => {
  const key = Buffer.alloc(32, 7);
  const w = keys.wif(key, keys.WIF_PREFIX.main);
  const back = keys.unbase58check(w);
  assert.equal(back[0], 112);
  assert.ok(back.subarray(1, 33).equals(key));
  assert.equal(back[33], 1);
  assert.equal(w.length, 52);
  assert.throws(() => keys.unbase58check(w.slice(0, -1) + (w.endsWith('a') ? 'b' : 'a')), /checksum/);
});

test('QR: a bech32 address fits version 4, and the function patterns are where they belong', () => {
  const m = qrMatrix('mewc1qw508d6qejxtdg4y5r3zarvary0c5xw7kj9wkd7');
  assert.equal(m.length, 33);
  for (const [x, y] of [[0, 0], [32, 0], [0, 32]]) assert.equal(m[y][x], true);
  assert.equal(m[1][1], false);
  assert.equal(m[m.length - 8][8], true);
  assert.throws(() => qrMatrix('w'.repeat(181)));
});

test('a peer’s network is derived when the node does not report it', () => {
  assert.equal(peerNetwork({ network: 'cjdns', addr: '1.2.3.4:8788' }), 'cjdns', 'what the node says wins');
  assert.equal(peerNetwork({ addr: 'abcdefghij234567.onion:8788' }), 'onion');
  assert.equal(peerNetwork({ addr: '[2a01:4f8::1]:8788' }), 'ipv6');
  assert.equal(peerNetwork({ addr: '203.0.113.9:8788' }), 'ipv4');
  assert.equal(peerNetwork({}), 'ipv4', 'no address at all does not throw');
});

test('a warning repeated by two RPCs shows once', () => {
  assert.deepEqual(uniqueWarnings(['a', 'b', 'a', '', null]), ['a', 'b']);
});

test('widget numbers carry their own unit', () => {
  assert.deepEqual(splitUnits(0, ['B', 'kB'], 1000), { text: '0', subtext: 'B' });
  assert.deepEqual(splitUnits(999, ['B', 'kB'], 1000), { text: '999', subtext: 'B' });
  assert.deepEqual(splitUnits(1500, ['B', 'kB', 'MB'], 1000), { text: '1.5', subtext: 'kB' });
  assert.deepEqual(splitUnits(250_000, ['B', 'kB', 'MB'], 1000), { text: '250', subtext: 'kB' });
});

test('a node still starting is raised, not read as an answer', () => {
  const warming = { ok: false, code: -28, message: 'Loading block index...' };
  assert.throws(
    () => throwIfWarmingUp([{ ok: true, value: 1 }, warming]),
    (e) => e.code === -28 && /Loading block index/.test(e.message),
  );
  assert.doesNotThrow(() => throwIfWarmingUp([{ ok: false, code: -32601, message: 'Method not found' }]));
});

test('a cache round is shared, and its lifetime can depend on the result', async () => {
  let calls = 0;
  const once = cached(async () => ({ n: ++calls, ttl: 0 }), (v) => v.ttl);
  const [a, b] = await Promise.all([once(), once()]);
  assert.equal(calls, 1, 'two callers in the same round share one call');
  assert.equal(a.n, b.n);
  await once();
  assert.equal(calls, 2, 'a zero lifetime is asked again');

  let fails = 0;
  const failing = cached(async () => { fails++; throw new Error('nope'); }, () => 300000);
  await assert.rejects(failing());
  await assert.rejects(failing());
  assert.equal(fails, 2, 'a failure is never kept');
});

test('a node too busy to answer is not called absent', () => {
  const direct = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  assert.equal(classifyFetchError(direct).code, 'busy');
  const wrapped = Object.assign(new TypeError('fetch failed'), { cause: direct });
  assert.equal(classifyFetchError(wrapped).code, 'busy');
  assert.match(classifyFetchError(direct).message, /verifying blocks/);
  const refused = Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('connect ECONNREFUSED'), { name: 'Error' }),
  });
  assert.equal(classifyFetchError(refused).code, 'unreachable');
  assert.equal(classifyFetchError(undefined).code, 'unreachable');
});
