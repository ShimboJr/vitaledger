/**
 * Lightweight, zero-dependency EIP-55 Ethereum address checksumming using pure-TS Keccak-256.
 * Eliminates static `ethers` imports from default UI bundles when external wallets are disabled.
 */

const RC: readonly bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const ROTATIONS: readonly number[] = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14,
];

const MASK64 = 0xffffffffffffffffn;

function rotl64(x: bigint, n: number): bigint {
  if (n === 0) return x;
  const shift = BigInt(n);
  return ((x << shift) | (x >> (64n - shift))) & MASK64;
}

function keccakF1600(state: bigint[]): void {
  const c = new Array<bigint>(5).fill(0n);
  const d = new Array<bigint>(5).fill(0n);
  const b = new Array<bigint>(25).fill(0n);

  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) {
      c[x] =
        (state[x] ?? 0n) ^
        (state[x + 5] ?? 0n) ^
        (state[x + 10] ?? 0n) ^
        (state[x + 15] ?? 0n) ^
        (state[x + 20] ?? 0n);
    }
    for (let x = 0; x < 5; x++) {
      d[x] = (c[(x + 4) % 5] ?? 0n) ^ rotl64(c[(x + 1) % 5] ?? 0n, 1);
    }
    for (let i = 0; i < 25; i++) {
      state[i] = (state[i] ?? 0n) ^ (d[i % 5] ?? 0n);
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        const idx = x + 5 * y;
        const newX = y;
        const newY = (2 * x + 3 * y) % 5;
        b[newX + 5 * newY] = rotl64(state[idx] ?? 0n, ROTATIONS[idx] ?? 0);
      }
    }
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        const idx = x + 5 * y;
        state[idx] =
          (b[idx] ?? 0n) ^ (~(b[((x + 1) % 5) + 5 * y] ?? 0n) & (b[((x + 2) % 5) + 5 * y] ?? 0n));
      }
    }
    state[0] = (state[0] ?? 0n) ^ (RC[round] ?? 0n);
  }
}

/** Computes Ethereum Keccak-256 hex digest of an ASCII string (e.g., lowercase hex address). */
export function keccak256AsciiHex(input: string): string {
  const rate = 136; // 1088 bits
  const msg = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i++) {
    msg[i] = input.charCodeAt(i) & 0xff;
  }

  const paddedLen = Math.ceil((msg.length + 1) / rate) * rate;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x01; // Original Keccak domain separator (Ethereum)
  padded[paddedLen - 1] = (padded[paddedLen - 1] ?? 0) | 0x80;

  const state = new Array<bigint>(25).fill(0n);
  for (let offset = 0; offset < padded.length; offset += rate) {
    for (let lane = 0; lane < rate / 8; lane++) {
      let val = 0n;
      for (let byte = 0; byte < 8; byte++) {
        val |= BigInt(padded[offset + lane * 8 + byte] ?? 0) << BigInt(byte * 8);
      }
      state[lane] = (state[lane] ?? 0n) ^ val;
    }
    keccakF1600(state);
  }

  let hex = '';
  for (let lane = 0; lane < 4; lane++) {
    const val = state[lane] ?? 0n;
    for (let byte = 0; byte < 8; byte++) {
      const b = Number((val >> BigInt(byte * 8)) & 0xffn);
      hex += b.toString(16).padStart(2, '0');
    }
  }
  return hex;
}

/** Returns EIP-55 checksummed EVM address, or the original string if not a valid 20-byte hex address. */
export function toChecksumAddress(address: string): string {
  const trimmed = address.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(trimmed)) {
    return address;
  }
  const lower = trimmed.slice(2).toLowerCase();
  const hash = keccak256AsciiHex(lower);
  let out = '0x';
  for (let i = 0; i < 40; i++) {
    const ch = lower[i] ?? '';
    const nibble = Number.parseInt(hash[i] ?? '0', 16);
    out += nibble >= 8 ? ch.toUpperCase() : ch;
  }
  return out;
}

