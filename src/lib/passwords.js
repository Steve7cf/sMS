import bcrypt from 'bcrypt';

const COST = 12;

// Compared against when the account does not exist, so response time doesn't reveal valid emails.
const dummyHash = bcrypt.hash('timing-equaliser-not-a-real-password', COST);

export const hashPassword = (plain) => bcrypt.hash(plain, COST);

export async function verifyPassword(plain, hash) {
  const ok = await bcrypt.compare(plain, hash ?? (await dummyHash));
  return Boolean(hash) && ok;
}
