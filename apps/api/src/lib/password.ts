import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
const params = { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 };
function derive(
  password: string,
  salt: Buffer,
  options = params,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, 64, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `scrypt$${params.N}$${params.r}$${params.p}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  encoded: string,
): Promise<boolean> {
  const [algorithm, n, r, p, salt, expected] = encoded.split("$");
  if (algorithm !== "scrypt" || !n || !r || !p || !salt || !expected)
    return false;
  const expectedBytes = Buffer.from(expected, "hex");
  if (expectedBytes.length !== 64) return false;
  const hash = await derive(password, Buffer.from(salt, "hex"), {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 32 * 1024 * 1024,
  });
  return timingSafeEqual(hash, expectedBytes);
}
