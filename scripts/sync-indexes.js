/**
 * Builds/updates every collection's indexes, including the UNIQUE ones that protect data integrity
 * (emails, student numbers, invoice numbers, ...). Run once after deploy and after changing a schema:
 *
 *   npm run sync-indexes
 *
 * `autoIndex` is disabled in production on purpose (building indexes on boot can stall a busy database),
 * so without this script those unique constraints would not exist.
 */
import mongoose from 'mongoose';
import { connectDB, disconnectDB } from '../src/config/db.js';
import '../src/models/School.js';
import '../src/models/system.js';
import '../src/models/academic.js';
import '../src/models/people.js';
import '../src/models/assessment.js';
import '../src/models/finance.js';

await connectDB();
try {
  for (const model of Object.values(mongoose.models)) {
    const dropped = await model.syncIndexes();
    console.log(`${model.modelName.padEnd(16)} ok${dropped.length ? ` (dropped: ${dropped.join(', ')})` : ''}`);
  }
} finally {
  await disconnectDB();
}
