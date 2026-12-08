/**
 * Default role -> permission map. Permissions look like "<resource>:<action>".
 * "*" grants everything and "<resource>:*" grants every action on that resource.
 * (Per-school custom roles can later override this from the database.)
 */
export const ROLE_PERMISSIONS = Object.freeze({
  admin: ['*'],
  headteacher: [
    'dashboard:read', 'students:*', 'staff:*', 'academic-years:*', 'terms:*', 'classes:*', 'subjects:*',
    'class-subjects:*', 'attendance:*', 'grading-scales:read', 'exams:*', 'results:*', 'fee-structures:read',
    'invoices:read', 'payments:read', 'announcements:*', 'settings:read', 'users:read', 'audit:read',
  ],
  teacher: [
    'dashboard:read', 'students:read', 'staff:read', 'academic-years:read', 'terms:read', 'classes:read',
    'subjects:read', 'class-subjects:read', 'attendance:*', 'grading-scales:read', 'exams:read', 'results:*',
    'announcements:read', 'settings:read',
  ],
  accountant: [
    'dashboard:read', 'students:read', 'classes:read', 'terms:read', 'academic-years:read', 'fee-structures:*',
    'invoices:*', 'payments:*', 'announcements:read', 'settings:read',
  ],
  parent: ['announcements:read', 'settings:read'],
  student: ['announcements:read', 'settings:read'],
  superadmin: ['*'],
});

export function can(role, required) {
  const granted = ROLE_PERMISSIONS[role];
  if (!granted) return false;
  return required.every((perm) =>
    granted.some((g) => g === '*' || g === perm || (g.endsWith(':*') && perm.startsWith(g.slice(0, -1)))),
  );
}
