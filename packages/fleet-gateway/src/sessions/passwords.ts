/**
 * How a user's password is kept: its scrypt hash, with its own salt, and the
 * work it takes said beside it, so that the work can grow and the passwords
 * kept before still match.
 *
 * A hash takes about 128 MB and a fifth of a second, so they are made one at a
 * time, which is also how fast anyone can guess.
 * @module @sleepymug/fleet-gateway/sessions/passwords
 */

import {
  randomBytes,
  scrypt,
  type ScryptOptions,
  timingSafeEqual,
} from 'node:crypto';
import {promisify} from 'node:util';
import {Queue} from '../util/queue.ts';

const scryptOf: (
  password: string,
  salt: Buffer,
  length: number,
  options: ScryptOptions,
) => Promise<Buffer> = promisify(scrypt);

/** The work a new hash takes, as OWASP advises for scrypt. */
const WORK = {n: 2 ** 17, r: 8, p: 1} as const;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

/** The work a hash takes. */
interface Work {
  readonly n: number;
  readonly r: number;
  readonly p: number;
}

/** Hashes passwords, one at a time. */
export class Passwords {
  private readonly queue = new Queue();

  /** What is kept of `password`: `scrypt$<n>$<r>$<p>$<salt>$<hash>`. */
  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES);
    const hash = await this.derive(password, salt, WORK);
    const {n, r, p} = WORK;
    const encoded = [salt, hash].map(bytes => bytes.toString('base64url'));
    return ['scrypt', n, r, p, ...encoded].join('$');
  }

  /**
   * Whether `password` is the one `kept` is of. For none kept it is not, after
   * as long, so that the time does not tell which users have a password.
   */
  async matches(password: string, kept: string | undefined): Promise<boolean> {
    if (kept === undefined) {
      await this.derive(password, Buffer.alloc(SALT_BYTES), WORK);
      return false;
    }
    const {work, salt, hash} = parsed(kept);
    return timingSafeEqual(hash, await this.derive(password, salt, work));
  }

  private derive(
    password: string,
    salt: Buffer,
    {n, r, p}: Work,
  ): Promise<Buffer> {
    const maxmem = 256 * n * r;
    // One password may be typed as different characters that look the same.
    const text = password.normalize('NFKC');
    return this.queue.run(() =>
      scryptOf(text, salt, HASH_BYTES, {N: n, r, p, maxmem}),
    );
  }
}

/** The parts of what is kept of a password. */
function parsed(kept: string): {work: Work; salt: Buffer; hash: Buffer} {
  const [scheme, n, r, p, salt, hash] = kept.split('$');
  if (scheme !== 'scrypt' || salt === undefined || hash === undefined) {
    throw new Error('fleet: a password is kept in a form not known');
  }
  return {
    work: {n: Number(n), r: Number(r), p: Number(p)},
    salt: Buffer.from(salt, 'base64url'),
    hash: Buffer.from(hash, 'base64url'),
  };
}
