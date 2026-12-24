// SPDX-License-Identifier: AGPL-3.0-or-later
// Cryptographic integrity, constant-time discipline, zeroization, and standards KATs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { argon2id, argon2idAsync } from '@noble/hashes/argon2.js';
import {
  G,
  IDENTITY,
  ORDER,
  QvCryptoError,
  argon2idKdf,
  argon2idKdfAsync,
  baseMul,
  bytesToHex,
  cdsProve,
  cdsVerify,
  ctSum,
  decProve,
  decVerify,
  decryptShare,
  decryptShareWithDh,
  dhProve,
  ed25519Keypair,
  ed25519Sign,
  ed25519Verify,
  elgamalDecryptToPoint,
  elgamalEncrypt,
  encryptShare,
  frame,
  framedPreimage,
  h256,
  h512,
  hexToBytes,
  hs,
  hsNz,
  limitProve,
  limitVerify,
  openWithPassphrase,
  pointFromBytes,
  pointMul,
  pointToBytes,
  pokProve,
  scalarAdd,
  scalarRandomNonZero,
  scalarToBytes,
  sealWithPassphrase,
  shareKeyProve,
  spoilDecProve,
  spoilDecVerify,
  streamRng,
  u32,
  utf8,
  type CdsStatement,
  type LimitStatement,
  type Rng,
} from '../src/index.ts';

const isAllZero = (b: Uint8Array): boolean => b.every((x) => x === 0);

// ------------------------------------------------------------------ RFC 8032 §7.1 Ed25519 KATs

interface Ed25519Kat {
  name: string;
  input: string;
  pk: string;
  msg: string;
  sig: string;
}

const RFC8032_VECTORS: readonly Ed25519Kat[] = [
  {
    name: 'RFC 8032 §7.1 TEST 1 (empty message)',
    input: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
    pk: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    msg: '',
    sig:
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
      '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
  },
  {
    name: 'RFC 8032 §7.1 TEST 2 (0x72)',
    input: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
    pk: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
    msg: '72',
    sig:
      '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da' +
      '085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
  },
  {
    name: 'RFC 8032 §7.1 TEST 3 (0xaf82)',
    input: 'c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7',
    pk: 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025',
    msg: 'af82',
    sig:
      '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac' +
      '18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a',
  },
  {
    name: 'RFC 8032 §7.1 TEST 1024 (1023-byte message)',
    input: 'f5e5767cf153319517630f226876b86c8160cc583bc013744c6bf255f5cc0ee5',
    pk: '278117fc144c72340f67d0f2316e8386ceffbf2b2428c9c51fef7c597f1d426e',
    msg:
      '08b8b2b733424243760fe426a4b54908632110a66c2f6591eabd3345e3e4eb98' +
      'fa6e264bf09efe12ee50f8f54e9f77b1e355f6c50544e23fb1433ddf73be84d8' +
      '79de7c0046dc4996d9e773f4bc9efe5738829adb26c81b37c93a1b270b20329d' +
      '658675fc6ea534e0810a4432826bf58c941efb65d57a338bbd2e26640f89ffbc' +
      '1a858efcb8550ee3a5e1998bd177e93a7363c344fe6b199ee5d02e82d522c4fe' +
      'ba15452f80288a821a579116ec6dad2b3b310da903401aa62100ab5d1a36553e' +
      '06203b33890cc9b832f79ef80560ccb9a39ce767967ed628c6ad573cb116dbef' +
      'efd75499da96bd68a8a97b928a8bbc103b6621fcde2beca1231d206be6cd9ec7' +
      'aff6f6c94fcd7204ed3455c68c83f4a41da4af2b74ef5c53f1d8ac70bdcb7ed1' +
      '85ce81bd84359d44254d95629e9855a94a7c1958d1f8ada5d0532ed8a5aa3fb2' +
      'd17ba70eb6248e594e1a2297acbbb39d502f1a8c6eb6f1ce22b3de1a1f40cc24' +
      '554119a831a9aad6079cad88425de6bde1a9187ebb6092cf67bf2b13fd65f270' +
      '88d78b7e883c8759d2c4f5c65adb7553878ad575f9fad878e80a0c9ba63bcbcc' +
      '2732e69485bbc9c90bfbd62481d9089beccf80cfe2df16a2cf65bd92dd597b07' +
      '07e0917af48bbb75fed413d238f5555a7a569d80c3414a8d0859dc65a46128ba' +
      'b27af87a71314f318c782b23ebfe808b82b0ce26401d2e22f04d83d1255dc51a' +
      'ddd3b75a2b1ae0784504df543af8969be3ea7082ff7fc9888c144da2af58429e' +
      'c96031dbcad3dad9af0dcbaaaf268cb8fcffead94f3c7ca495e056a9b47acdb7' +
      '51fb73e666c6c655ade8297297d07ad1ba5e43f1bca32301651339e22904cc8c' +
      '42f58c30c04aafdb038dda0847dd988dcda6f3bfd15c4b4c4525004aa06eeff8' +
      'ca61783aacec57fb3d1f92b0fe2fd1a85f6724517b65e614ad6808d6f6ee34df' +
      'f7310fdc82aebfd904b01e1dc54b2927094b2db68d6f903b68401adebf5a7e08' +
      'd78ff4ef5d63653a65040cf9bfd4aca7984a74d37145986780fc0b16ac451649' +
      'de6188a7dbdf191f64b5fc5e2ab47b57f7f7276cd419c17a3ca8e1b939ae49e4' +
      '88acba6b965610b5480109c8b17b80e1b7b750dfc7598d5d5011fd2dcc5600a3' +
      '2ef5b52a1ecc820e308aa342721aac0943bf6686b64b2579376504ccc493d97e' +
      '6aed3fb0f9cd71a43dd497f01f17c0e2cb3797aa2a2f256656168e6c496afc5f' +
      'b93246f6b1116398a346f1a641f3b041e989f7914f90cc2c7fff357876e506b5' +
      '0d334ba77c225bc307ba537152f3f1610e4eafe595f6d9d90d11faa933a15ef1' +
      '369546868a7f3a45a96768d40fd9d03412c091c6315cf4fde7cb68606937380d' +
      'b2eaaa707b4c4185c32eddcdd306705e4dc1ffc872eeee475a64dfac86aba41c' +
      '0618983f8741c5ef68d3a101e8a3b8cac60c905c15fc910840b94c00a0b9d0',
    sig:
      '0aab4c900501b3e24d7cdf4663326a3a87df5e4843b2cbdb67cbf6e460fec350' +
      'aa5371b1508f9f4528ecea23c436d94b5e8fcd4f681e30a6ac00a9704a188a03',
  },
  {
    name: 'RFC 8032 §7.1 TEST SHA(abc) (64-byte message)',
    input: '833fe62409237b9d62ec77587520911e9a759cec1d19755b7da901b96dca3d42',
    pk: 'ec172b93ad5e563bf4932c70e1245034c35467ef2efd4d64ebf819683467e2bf',
    msg:
      'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a' +
      '2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f',
    sig:
      'dc2a4459e7369633a52b1bf277839a00201009a3efbf3ecb69bea2186c26b589' +
      '09351fc9ac90b3ecfdfbc7c66431e0303dca179c138ac17ad9bef1177331a704',
  },
];

test('RFC 8032 §7.1 full Ed25519 KAT suite: keygen, sign, verify, and tamper rejection', () => {
  for (const v of RFC8032_VECTORS) {
    const sk = hexToBytes(v.input, 32);
    const msg = hexToBytes(v.msg);
    const kp = ed25519Keypair(sk);
    assert.equal(bytesToHex(kp.publicKey), v.pk, `${v.name}: public key`);

    const sig = ed25519Sign(sk, msg);
    assert.equal(bytesToHex(sig), v.sig, `${v.name}: signature`);
    assert.equal(ed25519Verify(kp.publicKey, sig, msg), true, `${v.name}: verify`);

    // Tamper R half of signature
    const badR = sig.slice();
    badR[0] = badR[0]! ^ 0x01;
    assert.equal(ed25519Verify(kp.publicKey, badR, msg), false, `${v.name}: tampered R`);

    // Tamper S half of signature
    const badS = sig.slice();
    badS[32] = badS[32]! ^ 0x01;
    assert.equal(ed25519Verify(kp.publicKey, badS, msg), false, `${v.name}: tampered S`);

    // Tamper public key
    const badPk = kp.publicKey.slice();
    badPk[0] = badPk[0]! ^ 0x01;
    assert.equal(ed25519Verify(badPk, sig, msg), false, `${v.name}: tampered pk`);

    // Tamper message (flip a bit if non-empty, or append a byte if empty)
    const badMsg = msg.length > 0 ? Uint8Array.from(msg, (b, i) => (i === 0 ? b ^ 0x01 : b)) : Uint8Array.of(0);
    assert.equal(ed25519Verify(kp.publicKey, sig, badMsg), false, `${v.name}: tampered msg`);

    // Append trailing byte to message
    const extMsg = new Uint8Array(msg.length + 1);
    extMsg.set(msg);
    assert.equal(ed25519Verify(kp.publicKey, sig, extMsg), false, `${v.name}: extended msg`);
  }
});

// ------------------------------------------------------------------ RFC 9106 Argon2id KATs & parity

test('RFC 9106 §5.3 Argon2id KAT (with secret K and associated data X, sync + async)', async () => {
  const password = new Uint8Array(32).fill(0x01);
  const salt = new Uint8Array(16).fill(0x02);
  const key = new Uint8Array(8).fill(0x03);
  const personalization = new Uint8Array(12).fill(0x04);
  const expected = '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659';

  const syncOut = argon2id(password, salt, { m: 32, t: 3, p: 4, dkLen: 32, key, personalization });
  assert.equal(bytesToHex(syncOut), expected);

  const asyncOut = await argon2idAsync(password, salt, { m: 32, t: 3, p: 4, dkLen: 32, key, personalization });
  assert.equal(bytesToHex(asyncOut), expected);
});

test('Argon2id (kdf.ts): PHC v19 KATs and sync/async parity with onProgress', async () => {
  // Reference PHC v19 (0x13) Argon2id vectors (empty secret K and empty associated data X).
  const vectors = [
    {
      name: 'PHC v19 m=256, t=2, p=1 ("password", "somesalt")',
      password: utf8('password'),
      salt: utf8('somesalt'),
      params: { m: 256, t: 2, p: 1, dkLen: 32 },
      // $argon2id$v=19$m=256,t=2,p=1$c29tZXNhbHQ$nf65EOgLrQMR/uIPnA4rEsF5h7TKyQwu9U1bMCHGi/4
      expectedHex: '9dfeb910e80bad0311fee20f9c0e2b12c17987b4cac90c2ef54d5b3021c68bfe',
    },
    {
      name: 'PHC v19 m=256, t=2, p=2 ("password", "somesalt")',
      password: utf8('password'),
      salt: utf8('somesalt'),
      params: { m: 256, t: 2, p: 2, dkLen: 32 },
      // $argon2id$v=19$m=256,t=2,p=2$c29tZXNhbHQ$bQk8UB/VmZZF4Oo79iDXuL5/0ttZwg2f/5U52iv1cDc
      expectedHex: '6d093c501fd5999645e0ea3bf620d7b8be7fd2db59c20d9fff9539da2bf57037',
    },
    {
      name: 'PHC v19 m=65536, t=2, p=1 ("password", "somesalt")',
      password: utf8('password'),
      salt: utf8('somesalt'),
      params: { m: 65536, t: 2, p: 1, dkLen: 32 },
      // $argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc
      expectedHex: '09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7',
    },
    {
      name: 'PHC v19 m=65536, t=2, p=1 ("differentpassword", "somesalt")',
      password: utf8('differentpassword'),
      salt: utf8('somesalt'),
      params: { m: 65536, t: 2, p: 1, dkLen: 32 },
      // $argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$C4TWUs9rDEvq7w3+J4umqA32aWKB1+DSiRuBfYxFj94
      expectedHex: '0b84d652cf6b0c4beaef0dfe278ba6a80df6696281d7e0d2891b817d8c458fde',
    },
  ] as const;

  for (const v of vectors) {
    const syncRes = argon2idKdf(v.password, v.salt, v.params);
    assert.equal(bytesToHex(syncRes), v.expectedHex, `${v.name}: sync`);

    const progress: number[] = [];
    const asyncRes = await argon2idKdfAsync(v.password, v.salt, v.params, (f) => progress.push(f));
    assert.equal(bytesToHex(asyncRes), v.expectedHex, `${v.name}: async`);
    assert.deepEqual(asyncRes, syncRes, `${v.name}: sync/async parity`);
    assert.ok(progress.length > 0, `${v.name}: onProgress invoked`);
    for (let i = 1; i < progress.length; i++) {
      assert.ok(progress[i]! >= progress[i - 1]!, `${v.name}: progress monotonic`);
    }
    assert.equal(progress[progress.length - 1], 1, `${v.name}: progress reaches 1`);
  }

  // Default dkLen (32), custom dkLen (16, 64), multi-lane (p=4), and parameter sensitivity.
  const pw = utf8('qv-kdf-pw');
  const salt = utf8('qv-kdf-salt-1234');
  const defSync = argon2idKdf(pw, salt, { m: 64, t: 2, p: 4 });
  const defAsync = await argon2idKdfAsync(pw, salt, { m: 64, t: 2, p: 4 });
  assert.equal(defSync.length, 32);
  assert.deepEqual(defAsync, defSync);

  for (const dkLen of [16, 64]) {
    const s = argon2idKdf(pw, salt, { m: 64, t: 2, p: 2, dkLen });
    const a = await argon2idKdfAsync(pw, salt, { m: 64, t: 2, p: 2, dkLen });
    assert.equal(s.length, dkLen);
    assert.deepEqual(a, s);
  }

  assert.notDeepEqual(
    argon2idKdf(pw, salt, { m: 64, t: 2, p: 2 }),
    argon2idKdf(pw, utf8('qv-kdf-salt-5678'), { m: 64, t: 2, p: 2 }),
    'different salt changes output',
  );
  assert.notDeepEqual(
    argon2idKdf(pw, salt, { m: 64, t: 2, p: 2 }),
    argon2idKdf(pw, salt, { m: 64, t: 3, p: 2 }),
    'different iteration count changes output',
  );
});

// ------------------------------------------------------------------ ElGamal & CDS constant-time + regression vectors

test('elgamalEncrypt and cdsProve: deterministic streamRng bit-for-bit regression vectors (m = 0 and m = 1)', () => {
  const rng = streamRng('qv-hardening-regression-v1');
  const x = scalarRandomNonZero(rng);
  const K = baseMul(x);
  const ctx = h256('manifest', utf8('hardening-ctx'));
  const binder = h256('manifest', utf8('hardening-binder'));

  const expected = [
    {
      m: 0 as const,
      K: 'ded93d91a66c8e23230702dce12c5077e52cc646dea653e2a2cb029c40ba4570',
      r: '6f0d775285c4d67f661c75d6fa4e0656d098a2956b8f9468b9a5c6700a2feb08',
      A: '227c86f2f15ba9763bfe084208c4b66f27ebbe002e14a8399e89da3b3186a84e',
      B: '6eb354a8b78d281964e19632b512aa607d03384b26424121b06472a313fae268',
      c0: '08086a21bb83abc2d76ca0fbf33b8997c39ab9abbf12e72d9b7d2c492909870b',
      s0: '9cbe31e7e9b94330222f3997397dfd14f444c7e1309536bb421192a81589ae04',
      c1: '376596562dad52555cd96b0ae4e8a42514d2753840beaa2178ea9bcd17962b01',
      s1: '118092295ec743abf388dc899002ed331ed4322c2be5d953abf8da07b6d73407',
    },
    {
      m: 1 as const,
      K: 'ded93d91a66c8e23230702dce12c5077e52cc646dea653e2a2cb029c40ba4570',
      r: '0a8fefddcb2a09dd0a45676aad18f8ba2093d80c62446b7898776e1508752f06',
      A: '2a420d7c2c1886b0fb4d9fc910f679887d748a38f85221991afab21757a6672a',
      B: '663a80ba3aff070e0d033407df3e3e473df59a4e99d942070f3e811bda48c279',
      c0: 'b2132edb32d82fde53f49366d9965e63ee793be7985fd958323658e5d2586907',
      s0: 'd298c5b079cd9115abf90408a94582cf9fb48642c09eb823913e3a1bb5539807',
      c1: '081c5d9b1f4034e3d1343ce3e019b19b12465289f88909c4b68e2ebcad1f5707',
      s1: '62c4badaf1b58a536706ac75683fb199362c7f4a41fa44e50a74fc378353a60a',
    },
  ];

  assert.equal(bytesToHex(pointToBytes(K)), expected[0]!.K);
  for (const exp of expected) {
    const r = scalarRandomNonZero(rng);
    const xi = rng.bytes(64);
    const xiCopy = xi.slice();
    assert.equal(bytesToHex(scalarToBytes(r)), exp.r);

    const ct = elgamalEncrypt(K, exp.m, r);
    assert.equal(bytesToHex(pointToBytes(ct.A)), exp.A, `m=${exp.m} A`);
    assert.equal(bytesToHex(pointToBytes(ct.B)), exp.B, `m=${exp.m} B`);
    assert.ok(elgamalDecryptToPoint(ct, x).equals(baseMul(BigInt(exp.m))));

    // BigInt 0n / 1n must produce bit-for-bit identical ciphertexts
    const ctBig = elgamalEncrypt(K, BigInt(exp.m), r);
    assert.equal(bytesToHex(pointToBytes(ctBig.A)), exp.A, `m=${exp.m}n A`);
    assert.equal(bytesToHex(pointToBytes(ctBig.B)), exp.B, `m=${exp.m}n B`);

    const st: CdsStatement = { ctx, binder, cid: 'contest-1', oid: 'opt-a', K, ct };
    const pf = cdsProve(st, exp.m, r, xi);
    assert.equal(bytesToHex(scalarToBytes(pf.c0)), exp.c0, `m=${exp.m} c0`);
    assert.equal(bytesToHex(scalarToBytes(pf.s0)), exp.s0, `m=${exp.m} s0`);
    assert.equal(bytesToHex(scalarToBytes(pf.c1)), exp.c1, `m=${exp.m} c1`);
    assert.equal(bytesToHex(scalarToBytes(pf.s1)), exp.s1, `m=${exp.m} s1`);
    assert.equal(cdsVerify(st, pf), true, `m=${exp.m} cdsVerify`);
    assert.deepEqual(xi, xiCopy, 'cdsProve must not mutate caller-owned xi');
  }
});

test('elgamalEncrypt: rejects invalid plaintext m and identity key K, preserves m >= 2', () => {
  const rng = streamRng('elgamal-validation');
  const x = scalarRandomNonZero(rng);
  const K = baseMul(x);
  const r = scalarRandomNonZero(rng);

  for (const badM of [-1, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, -0, -1n, '1' as unknown as number, undefined as unknown as number]) {
    assert.throws(
      () => elgamalEncrypt(K, badM, r),
      (err: unknown) => err instanceof QvCryptoError && err.code === 'E_ARG',
      `expected E_ARG for m=${String(badM)}`,
    );
  }

  assert.throws(
    () => elgamalEncrypt(IDENTITY, 0, r),
    (err: unknown) => err instanceof QvCryptoError && err.code === 'E_IDENTITY',
  );

  // General non-bit m >= 2 (number and bigint) remains supported.
  for (const m of [2, 7, 5000, 2n, 123456n]) {
    const ct = elgamalEncrypt(K, m, r);
    assert.ok(elgamalDecryptToPoint(ct, x).equals(baseMul(BigInt(m))), `m=${String(m)}`);
  }
});

test('elgamalEncrypt & cdsProve: branchless vote-bit execution (identical Point ops for m=0 and m=1)', (t) => {
  const rng = streamRng('ct-op-counts');
  const K = baseMul(scalarRandomNonZero(rng));
  const r = scalarRandomNonZero(rng);
  const ctx = h256('manifest', utf8('ct-ctx'));
  const binder = h256('manifest', utf8('ct-binder'));
  const xi = rng.bytes(64);

  const wrapPoint = (p: typeof G, counts: { mul: number; add: number; sub: number; toBytes: number }): typeof G =>
    new Proxy(p, {
      get(target, prop) {
        const v = Reflect.get(target, prop, target);
        if (prop === 'multiply') {
          return (...args: Parameters<typeof G.multiply>) => {
            counts.mul++;
            return wrapPoint(v.apply(target, args), counts);
          };
        }
        if (prop === 'add') {
          return (...args: Parameters<typeof G.add>) => {
            counts.add++;
            return v.apply(target, args);
          };
        }
        if (prop === 'subtract') {
          return (...args: Parameters<typeof G.subtract>) => {
            counts.sub++;
            return v.apply(target, args);
          };
        }
        if (prop === 'toBytes') {
          return () => {
            counts.toBytes++;
            return v.apply(target);
          };
        }
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });

  // 1. elgamalEncrypt: identical point ops and wiped 32-byte candidate buffers for m=0 and m=1
  const measureEnc = (m: 0 | 1): { mul: number; add: number; sub: number; toBytes: number; wiped32: number } => {
    const counts = { mul: 0, add: 0, sub: 0, toBytes: 0 };
    let wiped32 = 0;
    const origFill = Uint8Array.prototype.fill;
    const fillMock = t.mock.method(Uint8Array.prototype, 'fill', function (this: Uint8Array, val: number, start?: number, end?: number) {
      if (val === 0 && start === undefined && end === undefined && this.length === 32) wiped32++;
      return origFill.call(this, val, start, end);
    });
    try {
      elgamalEncrypt(wrapPoint(K, counts), m, r);
    } finally {
      fillMock.mock.restore();
    }
    return { ...counts, wiped32 };
  };
  const enc0 = measureEnc(0);
  const enc1 = measureEnc(1);
  assert.deepEqual(enc0, enc1, 'elgamalEncrypt must perform identical operations for m=0 and m=1');
  assert.equal(enc0.toBytes, 1, 'rK is encoded unconditionally on the constant-time bit path');
  assert.equal(enc0.wiped32, 3, 'candidate encodings b0, b1 and selected buffer sel are wiped');

  // 2. cdsProve: B.multiply and B.subtract counts must be identical for m=0 and m=1 (both simulated branches computed)
  const ct0 = elgamalEncrypt(K, 0, r);
  const ct1 = elgamalEncrypt(K, 1, r);
  const cds0 = { mul: 0, add: 0, sub: 0, toBytes: 0 };
  const cds1 = { mul: 0, add: 0, sub: 0, toBytes: 0 };
  cdsProve({ ctx, binder, cid: 'c', oid: 'o', K, ct: { A: ct0.A, B: wrapPoint(ct0.B, cds0) } }, 0, r, xi);
  cdsProve({ ctx, binder, cid: 'c', oid: 'o', K, ct: { A: ct1.A, B: wrapPoint(ct1.B, cds1) } }, 1, r, xi);
  assert.deepEqual(cds0, cds1, 'cdsProve must perform identical operations on ct.B for m=0 and m=1');
  assert.equal(cds0.mul, 1, 'cdsProve must unconditionally evaluate simulated branch 0 on B');
  assert.equal(cds0.sub, 1, 'cdsProve must unconditionally evaluate B - G for simulated branch 1');

  // 3. cdsProve rejects non-bit m with E_ARG
  for (const bad of [-1, 2, 1.5, NaN]) {
    assert.throws(
      () => cdsProve({ ctx, binder, cid: 'c', oid: 'o', K, ct: ct0 }, bad as 0 | 1, r, xi),
      (err: unknown) => err instanceof QvCryptoError && err.code === 'E_ARG',
      `cdsProve bad m=${String(bad)}`,
    );
  }
});

// ------------------------------------------------------------------ limitProve / limitVerify with L = 0 & DR-CRYPTO-001 A = IDENTITY

test('limitProve / limitVerify: L = 0 (all-zero selection contest) completeness, soundness, and field binding', () => {
  const rng = streamRng('limit-zero');
  const K = baseMul(scalarRandomNonZero(rng));
  const ctx = h256('manifest', utf8('limit0-ctx'));
  const binder = h256('manifest', utf8('limit0-binder'));
  const xi = rng.bytes(64);

  const rs = [0, 0, 0].map(() => scalarRandomNonZero(rng));
  const cts = rs.map((r) => elgamalEncrypt(K, 0, r));
  const sum = ctSum(cts);
  const R = rs.reduce((a, b) => scalarAdd(a, b), 0n);

  const st: LimitStatement = { ctx, binder, cid: 'empty-contest', L: 0, K, Asum: sum.A, Bsum: sum.B };
  const proof = limitProve(st, R, xi);
  assert.equal(limitVerify(st, proof), true);
  assert.equal(limitVerify({ ...st, L: 1 }, proof), false, 'wrong L=1 must fail');
  assert.equal(limitVerify({ ...st, cid: 'other' }, proof), false, 'wrong cid must fail');

  // Sum = 1 with claimed L = 0 must fail even when proved with true randomness R
  const badCts = [elgamalEncrypt(K, 1, rs[0]!), elgamalEncrypt(K, 0, rs[1]!), elgamalEncrypt(K, 0, rs[2]!)];
  const badSum = ctSum(badCts);
  const badSt: LimitStatement = { ...st, Asum: badSum.A, Bsum: badSum.B };
  const badProof = limitProve(badSt, R, xi);
  assert.equal(limitVerify(badSt, badProof), false, 'plaintext sum 1 must fail L=0 verification');
});

test('decVerify & spoilDecVerify: preserve DR-CRYPTO-001 A = IDENTITY semantics as-is', () => {
  const rng = streamRng('dr-crypto-001');
  const ctx = h256('manifest', utf8('dec-id-ctx'));
  const sj = scalarRandomNonZero(rng);
  const Yj = baseMul(sj);

  // Empty tally aggregate has A = IDENTITY, B = IDENTITY -> honest M = [s_j]O = O verifies.
  const baseDec = { ctx, cid: 'c', oid: 'o', j: 1, Yj, A: IDENTITY, B: IDENTITY };
  const dec = decProve(baseDec, sj, rng);
  assert.ok(dec.M.equals(IDENTITY));
  assert.equal(decVerify({ ...baseDec, M: dec.M }, dec.proof), true);
  assert.equal(decVerify({ ...baseDec, M: G }, dec.proof), false);
  assert.equal(decVerify({ ...baseDec, Yj: IDENTITY, M: dec.M }, dec.proof), false);

  const baseSpoil = { ctx, ballotCode: h256('ballot-code', utf8('b')), cid: 'c', oid: 'o', j: 1, Yj, alpha: IDENTITY, beta: IDENTITY };
  const spoil = spoilDecProve(baseSpoil, sj, rng);
  assert.ok(spoil.M.equals(IDENTITY));
  assert.equal(spoilDecVerify({ ...baseSpoil, M: spoil.M }, spoil.proof), true);
  assert.equal(spoilDecVerify({ ...baseSpoil, M: G }, spoil.proof), false);
  assert.equal(spoilDecVerify({ ...baseSpoil, Yj: IDENTITY, M: spoil.M }, spoil.proof), false);
});

// ------------------------------------------------------------------ Functional zeroization tests

test('share-cipher: roundtrip, tamper refusal, and zeroization of internal keys and plaintext buffers', async (t) => {
  const rng = streamRng('share-zeroize');
  const mh = h256('manifest', utf8('share-mh'));
  const ej = scalarRandomNonZero(rng);
  const Ej = baseMul(ej);
  const y = scalarRandomNonZero(rng);

  const subtle = globalThis.crypto.subtle;
  const origImport = subtle.importKey.bind(subtle);
  const origEncrypt = subtle.encrypt.bind(subtle);
  const origDecrypt = subtle.decrypt.bind(subtle);

  const importedKeys: Uint8Array[] = [];
  const encryptedPts: Uint8Array[] = [];
  const decryptedPts: Uint8Array[] = [];

  t.mock.method(subtle, 'importKey', async (...args: Parameters<typeof origImport>) => {
    if (args[1] instanceof Uint8Array) importedKeys.push(args[1]);
    return origImport(...args);
  });
  t.mock.method(subtle, 'encrypt', async (...args: Parameters<typeof origEncrypt>) => {
    if (args[2] instanceof Uint8Array) encryptedPts.push(args[2]);
    return origEncrypt(...args);
  });
  t.mock.method(subtle, 'decrypt', async (...args: Parameters<typeof origDecrypt>) => {
    const ab = await origDecrypt(...args);
    decryptedPts.push(new Uint8Array(ab));
    return ab;
  });

  const pkg = await encryptShare(mh, 1, 2, Ej, y, rng);
  assert.equal(importedKeys.length, 1);
  assert.ok(isAllZero(importedKeys[0]!), 'encryptShare: importKey raw copy must be wiped');
  assert.equal(encryptedPts.length, 1);
  assert.ok(isAllZero(encryptedPts[0]!), 'encryptShare: plaintext scalar buffer must be wiped');

  const recovered = await decryptShare(mh, 1, 2, ej, pkg);
  assert.equal(recovered, y);
  assert.equal(importedKeys.length, 2);
  assert.ok(isAllZero(importedKeys[1]!), 'decryptShare: importKey raw copy must be wiped');
  assert.equal(decryptedPts.length, 1);
  assert.ok(isAllZero(decryptedPts[0]!), 'decryptShare: decrypted plaintext buffer pt must be wiped');

  // Tamper refusal
  const tampered = { ...pkg, tag: pkg.tag.slice() };
  tampered.tag[0] = tampered.tag[0]! ^ 0x80;
  await assert.rejects(decryptShare(mh, 1, 2, ej, tampered), { code: 'E_AEAD' });
  assert.equal(importedKeys.length, 3);
  assert.ok(isAllZero(importedKeys[2]!), 'decryptShare failure: importKey raw copy must be wiped');

  // Error path when decrypted plaintext is a non-canonical scalar (>= ORDER): pt must STILL be wiped!
  const R = pointFromBytes(pkg.R);
  const S = pointMul(R, ej);
  // Encrypt a non-canonical 32-byte value (all 0xff >= ORDER) using the same key derivation via decryptShareWithDh error path
  t.mock.method(subtle, 'decrypt', async () => {
    const badBuf = new Uint8Array(32).fill(0xff);
    decryptedPts.push(badBuf);
    return badBuf.buffer;
  });
  await assert.rejects(decryptShareWithDh(mh, 1, 2, S, pkg), { code: 'E_SCALAR_RANGE' });
  assert.ok(isAllZero(decryptedPts[decryptedPts.length - 1]!), 'decryptShareWithDh E_SCALAR_RANGE path: pt must be wiped');
});

test('share-cipher: wipes key and plaintext buffers when WebCrypto importKey or encrypt rejects', async (t) => {
  const rng = streamRng('share-zeroize-fail');
  const mh = h256('manifest', utf8('share-mh-fail'));
  const Ej = baseMul(scalarRandomNonZero(rng));
  const y = scalarRandomNonZero(rng);
  const subtle = globalThis.crypto.subtle;
  const origImport = subtle.importKey.bind(subtle);

  const importedKeys: Uint8Array[] = [];
  const encryptedPts: Uint8Array[] = [];
  const boom = new Error('injected webcrypto failure');

  t.mock.method(subtle, 'importKey', async (...args: Parameters<typeof origImport>) => {
    if (args[1] instanceof Uint8Array) importedKeys.push(args[1]);
    throw boom;
  });
  await assert.rejects(encryptShare(mh, 1, 2, Ej, y, rng), boom);
  assert.equal(importedKeys.length, 1);
  assert.ok(isAllZero(importedKeys[0]!), 'importKey rejection must still wipe raw key copy');

  t.mock.restoreAll();
  t.mock.method(subtle, 'encrypt', async (...args: Parameters<typeof subtle.encrypt>) => {
    if (args[2] instanceof Uint8Array) encryptedPts.push(args[2]);
    throw boom;
  });
  await assert.rejects(encryptShare(mh, 1, 2, Ej, y, rng), boom);
  assert.equal(encryptedPts.length, 1);
  assert.ok(isAllZero(encryptedPts[0]!), 'encrypt rejection must still wipe plaintext buffer');
});

test('bundle-cipher: wipes aesKey raw copies and plaintext copy while preserving caller plaintext', async (t) => {
  const rng = streamRng('bundle-zeroize');
  const plaintext = utf8('trustee-secret-bundle-payload-42');
  const plaintextSnapshot = plaintext.slice();
  const passphrase = 'correct-horse-battery-staple';
  const aad = utf8('election-2026');

  const subtle = globalThis.crypto.subtle;
  const origImport = subtle.importKey.bind(subtle);
  const origEncrypt = subtle.encrypt.bind(subtle);

  const importedCopies: Uint8Array[] = [];
  const encryptedCopies: Uint8Array[] = [];

  t.mock.method(subtle, 'importKey', async (...args: Parameters<typeof origImport>) => {
    if (args[1] instanceof Uint8Array) importedCopies.push(args[1]);
    return origImport(...args);
  });
  t.mock.method(subtle, 'encrypt', async (...args: Parameters<typeof origEncrypt>) => {
    if (args[2] instanceof Uint8Array) encryptedCopies.push(args[2]);
    return origEncrypt(...args);
  });

  const sealed = await sealWithPassphrase(plaintext, passphrase, rng, { logN: 4, allowWeak: true, aad });
  assert.deepEqual(plaintext, plaintextSnapshot, 'caller-owned plaintext must not be corrupted');
  assert.equal(importedCopies.length, 2, 'seal imports wrapKey and payloadKey');
  for (const buf of importedCopies) assert.ok(isAllZero(buf), 'aesKey copy in seal must be wiped');
  assert.equal(encryptedCopies.length, 2, 'seal encrypts fileKey copy and plaintext copy');
  for (const buf of encryptedCopies) assert.ok(isAllZero(buf), 'encrypt plaintext/fileKey copy in seal must be wiped');

  const opened = await openWithPassphrase(sealed, passphrase, { allowWeak: true, aad });
  assert.deepEqual(opened, plaintextSnapshot);
  assert.equal(importedCopies.length, 4, 'open imports wrapKey and payloadKey');
  for (const buf of importedCopies) assert.ok(isAllZero(buf), 'aesKey copy in open must be wiped');

  // Tamper refusal
  const bad = sealed.slice();
  bad[bad.length - 1] = bad[bad.length - 1]! ^ 1;
  await assert.rejects(openWithPassphrase(bad, passphrase, { allowWeak: true, aad }), { code: 'E_AEAD' });
  for (const buf of importedCopies) assert.ok(isAllZero(buf), 'aesKey copy after tamper failure must be wiped');
});

test('ristretto, proofs, and transcript: temporary secret/nonce/preimage buffers are wiped without mutating caller inputs', (t) => {
  const baseRng = streamRng('temp-wipe-audit');
  const trackedRng = (): { rng: Rng; drawn: Uint8Array[] } => {
    const drawn: Uint8Array[] = [];
    return {
      drawn,
      rng: {
        bytes(n: number): Uint8Array {
          const b = baseRng.bytes(n);
          drawn.push(b);
          return b;
        },
      },
    };
  };

  // 1. scalarRandomNonZero wipes rng.bytes(64) on both normal and error paths
  {
    const tr = trackedRng();
    const s = scalarRandomNonZero(tr.rng);
    assert.ok(s > 0n && s < ORDER);
    assert.ok(tr.drawn.length >= 1);
    for (const b of tr.drawn) assert.ok(isAllZero(b), 'scalarRandomNonZero must wipe rng.bytes(64)');

    const badBuf = new Uint8Array(32).fill(0xaa);
    assert.throws(() => scalarRandomNonZero({ bytes: () => badBuf }), { code: 'E_LENGTH' });
    assert.ok(isAllZero(badBuf), 'scalarRandomNonZero must wipe rng buffer on length-error path');
  }

  // 2. pokProve, shareKeyProve, dhProve, decProve, spoilDecProve wipe rand32(rng) and sc(secret) even if rng throws
  const mh = h256('manifest', utf8('mh-wipe'));
  const ctx = h256('manifest', utf8('ctx-wipe'));
  const sj = scalarRandomNonZero(baseRng);
  const Yj = baseMul(sj);
  const R = baseMul(scalarRandomNonZero(baseRng));
  const S = pointMul(R, sj);
  const ct = elgamalEncrypt(Yj, 1, scalarRandomNonZero(baseRng));
  const sjExpected = scalarToBytes(sj);

  const wipedSnapshots: Uint8Array[] = [];
  const origFill = Uint8Array.prototype.fill;
  t.mock.method(Uint8Array.prototype, 'fill', function (this: Uint8Array, value: number, start?: number, end?: number) {
    if (value === 0 && start === undefined && end === undefined) {
      wipedSnapshots.push(this.slice());
    }
    return origFill.call(this, value, start, end);
  });
  const sawWiped = (needle: Uint8Array): boolean =>
    wipedSnapshots.some((snap) => snap.length === needle.length && snap.every((v, idx) => v === needle[idx]));

  const failingRng: Rng = {
    bytes(): Uint8Array {
      throw new Error('injected rng failure');
    },
  };

  for (const [label, run] of [
    ['pokProve', (r: Rng) => pokProve(mh, 1, 0, sj, Yj, r)],
    ['shareKeyProve', (r: Rng) => shareKeyProve(ctx, 1, Yj, sj, r)],
    ['dhProve', (r: Rng) => dhProve(mh, 1, 2, Yj, R, S, sj, r)],
    ['decProve', (r: Rng) => decProve({ ctx, cid: 'c', oid: 'o', j: 1, Yj, A: ct.A, B: ct.B }, sj, r)],
    ['spoilDecProve', (r: Rng) => spoilDecProve({ ctx, ballotCode: h256('ballot-code', utf8('bc')), cid: 'c', oid: 'o', j: 1, Yj, alpha: ct.A, beta: ct.B }, sj, r)],
  ] as const) {
    wipedSnapshots.length = 0;
    const tr = trackedRng();
    run(tr.rng);
    assert.equal(tr.drawn.length, 1, `${label}: expected one rand32 call`);
    assert.ok(isAllZero(tr.drawn[0]!), `${label}: rand32 buffer must be wiped`);
    assert.ok(sawWiped(sjExpected), `${label}: sc(secret) buffer must be wiped`);

    wipedSnapshots.length = 0;
    assert.throws(() => run(failingRng), /injected rng failure/);
    assert.ok(sawWiped(sjExpected), `${label}: sc(secret) buffer must be wiped when rng throws`);
  }

  // 3. transcript h256 / h512 / hs / hsNz wipe internal framed preimages while preserving caller inputs and returned digests
  const secretField = utf8('super-secret-ballot-seed-material');
  const secretSnapshot = secretField.slice();
  const expectedPreH256 = framedPreimage('voter-nonce-key', secretField);
  const expectedPreH512 = framedPreimage('ballot-seed', secretField);
  const expectedPreHs = framedPreimage('proof-csim', secretField);
  const expectedPreHsNz = framedPreimage('enc-nonce', secretField, u32(0));

  wipedSnapshots.length = 0;
  const d256 = h256('voter-nonce-key', secretField);
  const d512 = h512('ballot-seed', secretField);
  const sHs = hs('proof-csim', secretField);
  const sNz = hsNz('enc-nonce', secretField);
  const returnedFrame = frame('manifest', [secretField]);

  assert.deepEqual(secretField, secretSnapshot, 'transcript functions must not mutate caller fields');
  assert.ok(!isAllZero(d256), 'h256 returned digest must remain intact');
  assert.ok(!isAllZero(d512), 'h512 returned digest must remain intact');
  assert.ok(sHs >= 0n && sHs < ORDER);
  assert.ok(sNz > 0n && sNz < ORDER);
  assert.ok(!isAllZero(returnedFrame), 'frame() returned preimage must remain intact');

  assert.ok(sawWiped(expectedPreH256), 'h256 must wipe temporary framed preimage');
  assert.ok(sawWiped(expectedPreH512), 'h512 must wipe temporary framed preimage');
  assert.ok(sawWiped(expectedPreHs), 'hs must wipe temporary framed preimage');
  assert.ok(sawWiped(expectedPreHsNz), 'hsNz must wipe temporary framed preimage');
});
