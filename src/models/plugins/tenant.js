import mongoose from 'mongoose';

const { Schema } = mongoose;

const GUARDED_QUERY_OPS = [
  'find', 'findOne', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace',
  'countDocuments', 'updateOne', 'updateMany', 'deleteOne', 'deleteMany', 'replaceOne', 'distinct',
];

const missing = (model, op) =>
  new Error(`Tenant guard: ${model}.${op}() was called without a schoolId filter. Refusing to run a cross-tenant query.`);

/**
 * Adds a required, immutable `schoolId` (and optional soft delete), and FAILS CLOSED:
 * any query or aggregation that does not filter by schoolId throws instead of leaking another school's data.
 * Opt out deliberately with `.setOptions({ crossTenant: true })` (platform code only).
 */
export function tenantPlugin(schema, { softDelete = true } = {}) {
  schema.add({
    // No standalone index: every compound index starts with schoolId, so it already covers schoolId-only lookups.
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, immutable: true },
  });
  if (softDelete) schema.add({ deletedAt: { type: Date, default: null } });

  for (const op of GUARDED_QUERY_OPS) {
    schema.pre(op, { document: false, query: true }, function tenantGuard() {
      if (this.getFilter()?.schoolId === undefined && !this.getOptions().crossTenant) {
        throw missing(this.model.modelName, op);
      }
    });
  }

  schema.pre('aggregate', function tenantAggregateGuard() {
    const first = this.pipeline()[0];
    if (!first?.$match?.schoolId && !this.options?.crossTenant) throw missing(this.model().modelName, 'aggregate');
  });
}

/**
 * Defines a tenant-scoped model.
 * indexes: [{ keys: { field: 1 }, unique?: true }] (schoolId is prepended automatically).
 * Unique indexes ignore soft-deleted rows so a deleted name/number can be reused.
 */
export function tenantModel(name, definition, { indexes = [], softDelete = true } = {}) {
  if (mongoose.models[name]) return mongoose.models[name];

  const schema = new Schema(definition, { timestamps: true, versionKey: false });
  schema.plugin(tenantPlugin, { softDelete });

  for (const { keys, unique = false } of indexes) {
    schema.index(
      { schoolId: 1, ...keys },
      unique ? { unique: true, ...(softDelete && { partialFilterExpression: { deletedAt: { $type: 'null' } } }) } : {},
    );
  }

  return mongoose.model(name, schema);
}
