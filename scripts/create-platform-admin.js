/**
 * Creates (or resets the password of) a platform super admin.
 *
 *   PowerShell:  $env:ADMIN_NAME="You"; $env:ADMIN_EMAIL="you@example.com"; $env:ADMIN_PASSWORD="a-long-password"
 *                node --env-file=.env scripts/create-platform-admin.js
 *   bash:        ADMIN_NAME=You ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=... node --env-file=.env scripts/create-platform-admin.js
 *
 * Passwords come from the environment (not argv) so they don't end up in shell history or process lists.
 */
import { z } from 'zod';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { PlatformAdmin } from '../src/models/system.js';
import { hashPassword } from '../src/lib/passwords.js';
import { email, password, personName } from '../src/lib/validators.js';

const input = z.object({ name: personName, email, password }).safeParse({
  name: process.env.ADMIN_NAME,
  email: process.env.ADMIN_EMAIL,
  password: process.env.ADMIN_PASSWORD,
});

if (!input.success) {
  console.error(z.prettifyError(input.error));
  console.error('\nSet ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD (10+ characters).');
  process.exit(1);
}

await connectDB();
try {
  const { name, email: address, password: plain } = input.data;
  const existing = await PlatformAdmin.findOne({ email: address }).select('_id').lean();
  await PlatformAdmin.updateOne(
    { email: address },
    { $set: { name, passwordHash: await hashPassword(plain), status: 'active', failedLogins: 0, lockUntil: null } },
    { upsert: true },
  );
  console.log(existing ? `Updated platform admin ${address}` : `Created platform admin ${address}`);
} finally {
  await disconnectDB();
}
