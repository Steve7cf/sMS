import { AppError } from '../middleware/errorHandler.js';
import { RESERVED, tenantCache } from '../middleware/tenant.js';
import { School } from '../models/School.js';
import { GradingScale } from '../models/assessment.js';
import { SchoolSettings, User } from '../models/system.js';
import { hashPassword } from '../lib/passwords.js';
import { PRESETS } from '../presets/index.js';

/**
 * Creates a school with its settings, default grading scale and first admin account.
 * (No transaction: standalone MongoDB doesn't support them, so we clean up on failure.)
 */
export async function provisionSchool({ name, subdomain, plan, features, preset, admin }) {
  if (RESERVED.has(subdomain)) throw new AppError(422, `"${subdomain}" is reserved`, { code: 'RESERVED_SUBDOMAIN' });
  if (await School.exists({ subdomain })) throw new AppError(409, 'That subdomain is already taken', { code: 'DUPLICATE' });

  const chosen = PRESETS[preset];
  const school = await School.create({ name, subdomain, plan, features });
  const schoolId = school._id;

  try {
    await SchoolSettings.create({ schoolId, displayName: name, ...chosen.settings });
    await GradingScale.create({ schoolId, ...chosen.grading, isDefault: true });
    await User.create({
      schoolId,
      name: admin.name,
      email: admin.email,
      role: 'admin',
      passwordHash: await hashPassword(admin.password),
      mustChangePassword: true,
    });
  } catch (err) {
    await Promise.allSettled([
      SchoolSettings.deleteMany({ schoolId }),
      GradingScale.deleteMany({ schoolId }),
      User.deleteMany({ schoolId }),
      School.deleteOne({ _id: schoolId }),
    ]);
    throw err;
  }

  tenantCache.delete(subdomain); // clear any cached "not found" for this subdomain
  return school.toObject();
}
