import { z } from 'zod';
import { ROLES } from '../../config/constants.js';
import { can } from '../../config/permissions.js';
import { Announcement } from '../../models/system.js';
import { createCrudRouter } from '../../lib/crudRouter.js';
import { T } from '../../lib/mongo.js';

export const mountPath = '/api/v1/announcements';

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  audience: z.array(z.enum(ROLES)).max(ROLES.length).optional(), // empty or omitted = everyone
  pinned: z.boolean().optional(),
  publishAt: z.coerce.date().optional(),
  expiresAt: z.coerce.date().optional(),
});

export default createCrudRouter({
  resource: 'announcements',
  label: 'Announcement',
  Model: Announcement,
  createSchema,
  searchFields: ['title'],
  sortable: ['createdAt', 'publishAt', 'title'],
  defaultSort: '-publishAt',
  hooks: {
    async beforeCreate({ req, data }) {
      return { ...data, createdBy: req.user.id };
    },
    // Staff who manage announcements see everything; everyone else sees only live ones meant for their role.
    buildFilter({ req }) {
      if (can(req.user.role, ['announcements:write'])) return {};
      const now = new Date();
      return {
        publishAt: T({ $lte: now }),
        $and: [
          { $or: [{ expiresAt: null }, { expiresAt: T({ $gt: now }) }] },
          { $or: [{ audience: T({ $size: 0 }) }, { audience: req.user.role }] },
        ],
      };
    },
  },
});
