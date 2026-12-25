/**
 * RBAC Utility — Role-Based Access Control & Permission Management
 * Used across API routes and UI components.
 */

export const ROLES = {
  ADMIN:          'admin',
  STAFF:          'staff',
  DR_PREGNANCY:   'doctor_pregnancy',
  DR_IMMUNIZATION:'doctor_immunization',
};

export const DEFAULT_ROLES = [
  {
    key: ROLES.ADMIN,
    name: 'Hospital Admin',
    dept: 'Staff & Hospital Administration',
    description: 'Full administrative control over hospital settings, staff, roles, and patients',
    color: '#7e22ce',
    bg: '#f3e8ff',
    border: '#e9d5ff',
    is_system: true,
  },
  {
    key: ROLES.STAFF,
    name: 'Clinical Staff',
    dept: 'Outreach & Care Coordination',
    description: 'Patient registration, visit tracking, and WhatsApp reminder coordination',
    color: '#00857c',
    bg: '#e8f7f2',
    border: '#c4e9de',
    is_system: true,
  },
  {
    key: ROLES.DR_PREGNANCY,
    name: 'Doctor – Pregnancy',
    dept: 'Maternal & Antenatal Care',
    description: 'Specialized access for antenatal mothers and pregnancy stage care',
    color: '#e11d48',
    bg: '#fff1f2',
    border: '#fecdd3',
    is_system: true,
  },
  {
    key: ROLES.DR_IMMUNIZATION,
    name: 'Doctor – Immunization',
    dept: 'Pediatric Immunization',
    description: 'Specialized access for infants and childhood vaccination tracking',
    color: '#1d4ed8',
    bg: '#eff6ff',
    border: '#bfdbfe',
    is_system: true,
  },
];

export const PERMISSION_GROUPS = [
  {
    group: 'Patients',
    permissions: [
      { key: 'patients.view', label: 'View Patients', description: 'Can view patient list and directory' },
      { key: 'patients.create', label: 'Create Patient', description: 'Can register new mothers or children' },
      { key: 'patients.edit', label: 'Edit Patient', description: 'Can edit patient details and pregnancy/child information' },
      { key: 'patients.delete', label: 'Deactivate Patient', description: 'Can mark patient status as inactive/archived' },
      { key: 'patients.view_all_types', label: 'Access All Types', description: 'Can view all patients regardless of department' },
    ],
  },
  {
    group: 'Stages & Timeline',
    permissions: [
      { key: 'stages.mark_visit', label: 'Mark Visit Done', description: 'Can record completed visits' },
      { key: 'stages.skip', label: 'Skip Visit', description: 'Can skip appointments with medical reason' },
      { key: 'stages.reschedule', label: 'Reschedule Visit', description: 'Can override and change scheduled dates' },
      { key: 'stages.record_delivery', label: 'Record Delivery', description: 'Can record delivery dates and baby birth info' },
    ],
  },
  {
    group: 'WhatsApp & Notifications',
    permissions: [
      { key: 'notifications.view', label: 'View Notifications', description: 'Can access notifications history log' },
      { key: 'notifications.send_manual', label: 'Send Manual Message', description: 'Can resend or trigger individual reminders' },
      { key: 'notifications.trigger_batch', label: 'Trigger Batch Cron', description: 'Can manually run the daily reminder job' },
    ],
  },
  {
    group: 'Admin & System Settings',
    permissions: [
      { key: 'settings.view', label: 'Access Settings', description: 'Can view admin settings page' },
      { key: 'settings.manage_roles', label: 'Manage Roles & Access', description: 'Can create custom roles and modify permissions' },
      { key: 'settings.edit_system', label: 'System & Batch Config', description: 'Can change batch cron run time and reminders' },
      { key: 'settings.edit_hospital', label: 'Hospital Profile', description: 'Can update hospital details and WhatsApp API keys' },
    ],
  },
  {
    group: 'Activity Logs',
    permissions: [
      { key: 'activity.view', label: 'View Activity Logs', description: 'Can access hospital-wide audit trails' },
    ],
  },
  {
    group: 'Staff & Team',
    permissions: [
      { key: 'staff.view', label: 'View Staff List', description: 'Can view hospital staff directory' },
      { key: 'staff.create', label: 'Create Staff', description: 'Can add new hospital users/doctors' },
      { key: 'staff.edit', label: 'Edit Staff', description: 'Can edit staff details and update roles' },
    ],
  },
];

export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap(g => g.permissions.map(p => p.key));

export const DEFAULT_ROLE_PERMISSIONS = {
  [ROLES.ADMIN]: ALL_PERMISSIONS.reduce((acc, key) => { acc[key] = true; return acc; }, {}),
  [ROLES.STAFF]: {
    'patients.view': true,
    'patients.create': true,
    'patients.edit': true,
    'patients.delete': false,
    'patients.view_all_types': true,
    'stages.mark_visit': true,
    'stages.skip': true,
    'stages.reschedule': true,
    'stages.record_delivery': true,
    'notifications.view': true,
    'notifications.send_manual': true,
    'notifications.trigger_batch': true,
    'activity.view': true,
    'staff.view': true,
    'staff.create': false,
    'staff.edit': false,
    'settings.view': false,
    'settings.manage_roles': false,
    'settings.edit_system': false,
    'settings.edit_hospital': false,
  },
  [ROLES.DR_PREGNANCY]: {
    'patients.view': true,
    'patients.create': true,
    'patients.edit': true,
    'patients.delete': false,
    'patients.view_all_types': false,
    'stages.mark_visit': true,
    'stages.skip': true,
    'stages.reschedule': true,
    'stages.record_delivery': true,
    'notifications.view': true,
    'notifications.send_manual': false,
    'notifications.trigger_batch': false,
    'activity.view': true,
    'staff.view': false,
    'staff.create': false,
    'staff.edit': false,
    'settings.view': false,
    'settings.manage_roles': false,
    'settings.edit_system': false,
    'settings.edit_hospital': false,
  },
  [ROLES.DR_IMMUNIZATION]: {
    'patients.view': true,
    'patients.create': true,
    'patients.edit': true,
    'patients.delete': false,
    'patients.view_all_types': false,
    'stages.mark_visit': true,
    'stages.skip': true,
    'stages.reschedule': true,
    'stages.record_delivery': true,
    'notifications.view': true,
    'notifications.send_manual': false,
    'notifications.trigger_batch': false,
    'activity.view': true,
    'staff.view': false,
    'staff.create': false,
    'staff.edit': false,
    'settings.view': false,
    'settings.manage_roles': false,
    'settings.edit_system': false,
    'settings.edit_hospital': false,
  },
};

/** True if user is admin or superadmin (full hospital access) */
export function isAdmin(user) {
  return user?.role === ROLES.ADMIN || user?.role === 'superadmin';
}

/** True if user is a doctor of any type */
export function isDoctor(user) {
  return user?.role === ROLES.DR_PREGNANCY || user?.role === ROLES.DR_IMMUNIZATION;
}

/** True if user is staff (sees all data, no admin settings) */
export function isStaff(user) {
  return user?.role === ROLES.STAFF;
}

/**
 * Returns the doctor stage type ('pregnancy' or 'immunization').
 */
export function doctorStageType(user) {
  if (user?.role === ROLES.DR_PREGNANCY)    return 'pregnancy';
  if (user?.role === ROLES.DR_IMMUNIZATION) return 'immunization';
  return null;
}

/**
 * Returns the Sequelize patient_type filter for the given user.
 * null = no filter (see all types).
 */
export function doctorTypeFilter(user) {
  if (user?.role === ROLES.DR_PREGNANCY)    return ['pregnant', 'both'];
  if (user?.role === ROLES.DR_IMMUNIZATION) return ['immunization', 'both'];
  return null;  // admin/staff see all
}

/**
 * Checks if a patient's type is accessible to the user.
 * Returns true if allowed, false if forbidden.
 */
export function canAccessPatient(user, patientType) {
  const allowed = doctorTypeFilter(user);
  if (!allowed) return true;  // admin/staff — see all
  return allowed.includes(patientType);
}

/** True when the hospital already has a role with this name (capitals don't matter). */
export async function roleNameTaken(hospitalId, name, exceptId = null) {
  const wanted = name.trim().toLowerCase();
  const { Role } = await import('../db/models/index.js');
  const roles = await Role.findAll({ where: { hospital_id: hospitalId }, attributes: ['id', 'key', 'name'] });
  const names = roles.filter((r) => r.id !== exceptId).map((r) => r.name);
  // Built-in roles count even when the hospital's own rows are not created yet.
  const ownKeys = new Set(roles.map((r) => r.key));
  names.push(...DEFAULT_ROLES.filter((r) => !ownKeys.has(r.key)).map((r) => r.name));
  return names.some((n) => String(n).trim().toLowerCase() === wanted);
}

/**
 * Validates a role key against the built-in default roles and the hospital's
 * custom roles. Arbitrary strings are rejected.
 */
export async function isValidHospitalRole(role, hospitalId) {
  if (!role || typeof role !== 'string') return false;
  if (DEFAULT_ROLES.some((r) => r.key === role)) return true;

  try {
    const { Role } = await import('../db/models/index.js');
    const customRole = await Role.findOne({
      where: { hospital_id: hospitalId, key: role },
    });
    return Boolean(customRole);
  } catch (err) {
    console.error('Error validating role:', err.message);
    return false;
  }
}

/**
 * Async patient-type access check that honours the `patients.view_all_types`
 * permission. Doctors without it remain restricted to their department type;
 * a doctor explicitly granted it can access every patient type.
 */
export async function canAccessPatientAsync(user, patientType) {
  if (await hasPermission(user, 'patients.view_all_types')) return true;
  return canAccessPatient(user, patientType);
}

/**
 * May this user record, skip or move a visit of this kind ('pregnancy' or
 * 'immunization')? A mother with a baby has both, but each doctor only does
 * their own unless they were given `patients.view_all_types`.
 */
export async function canChangeStageAsync(user, stageType) {
  const own = doctorStageType(user);
  return !own || own === stageType || hasPermission(user, 'patients.view_all_types');
}

/**
 * Asynchronously checks if a user has a specific permission in their hospital.
 * Admin always returns true.
 * Checks DB `role_permissions` table; DEFAULT_ROLE_PERMISSIONS fills in when a
 * permission has no row there.
 */
export async function hasPermission(user, permissionKey) {
  if (!user) return false;
  if (isAdmin(user)) return true;

  try {
    const { RolePermission } = await import('../db/models/index.js');
    const record = await RolePermission.findOne({
      where: {
        hospital_id: user.hospital_id,
        role_key: user.role,
        permission_key: permissionKey,
      },
    });

    // The hospital's own setting wins, on or off. The built-in default only
    // applies when the hospital has no setting for this permission.
    const enabled = record
      ? record.enabled
      : DEFAULT_ROLE_PERMISSIONS[user.role]?.[permissionKey];
    if (enabled) return true;
  } catch (err) {
    console.error('Error checking permission from DB:', err.message);
    return false;
  }

  // Implied view permissions: write/manage implies view
  if (permissionKey === 'staff.view') {
    if (await hasPermission(user, 'staff.create') || await hasPermission(user, 'staff.edit')) {
      return true;
    }
  }
  if (permissionKey === 'patients.view') {
    if (await hasPermission(user, 'patients.create') || await hasPermission(user, 'patients.edit') || await hasPermission(user, 'patients.delete')) {
      return true;
    }
  }
  if (permissionKey === 'settings.view') {
    if (await hasPermission(user, 'settings.manage_roles') || await hasPermission(user, 'settings.edit_system') || await hasPermission(user, 'settings.edit_hospital')) {
      return true;
    }
  }

  return false;
}

/**
 * Returns a dictionary mapping all permission keys to boolean values for the user.
 * Admins get all permissions true.
 * Custom roles / system roles reflect the database role_permissions with defaults fallback.
 */
export async function getUserPermissions(user) {
  if (!user) return {};
  if (isAdmin(user)) {
    return ALL_PERMISSIONS.reduce((acc, key) => { acc[key] = true; return acc; }, {});
  }

  const roleDefaults = DEFAULT_ROLE_PERMISSIONS[user.role] || {};
  const perms = {};
  for (const key of ALL_PERMISSIONS) {
    perms[key] = roleDefaults[key] !== undefined ? Boolean(roleDefaults[key]) : false;
  }

  try {
    const { RolePermission } = await import('../db/models/index.js');
    const records = await RolePermission.findAll({
      where: {
        hospital_id: user.hospital_id,
        role_key: user.role,
      },
    });

    for (const rec of records) {
      perms[rec.permission_key] = Boolean(rec.enabled);
    }
  } catch (err) {
    console.error('Error fetching user permissions from DB:', err.message);
  }

  // Ensure implied permissions are reflected
  if (perms['staff.create'] || perms['staff.edit']) {
    perms['staff.view'] = true;
  }
  if (perms['patients.create'] || perms['patients.edit'] || perms['patients.delete']) {
    perms['patients.view'] = true;
  }
  if (perms['settings.manage_roles'] || perms['settings.edit_system'] || perms['settings.edit_hospital']) {
    perms['settings.view'] = true;
  }

  return perms;
}

/**
 * Why this user may not make these permission changes, or null when they may.
 * `changes` are the real changes only: [{ role_key, permission_key, enabled }].
 * Admins may change everything. Others can't change their own role or a role with
 * more access than theirs, and can only switch on what they have themselves.
 */
export async function permissionChangeProblem(user, changes) {
  if (isAdmin(user) || !changes.length) return null;
  if (changes.some((c) => c.role_key === user.role)) {
    return 'You cannot change the permissions of your own role. Ask an admin.';
  }
  const mine = await getUserPermissions(user);
  if (changes.some((c) => c.enabled && !mine[c.permission_key])) {
    return 'You can only switch on permissions that you have yourself';
  }
  for (const roleKey of new Set(changes.map((c) => c.role_key))) {
    if (!(await canManageRole(user, roleKey))) {
      return 'You cannot change a role that has more access than yours';
    }
  }
  return null;
}

/**
 * May this user hand out (or manage someone who has) the given role?
 * Only admins manage admins. Everyone else is limited to roles without any
 * settings or staff permission they lack themselves, so nobody can use a
 * colleague's account or role to get more control than they were given.
 */
export async function canManageRole(user, roleKey) {
  if (isAdmin(user)) return true;
  if (isAdmin({ role: roleKey })) return false;
  const [mine, theirs] = await Promise.all([
    getUserPermissions(user),
    getUserPermissions({ role: roleKey, hospital_id: user.hospital_id }),
  ]);
  return Object.keys(theirs)
    .filter((key) => /^(settings|staff)\./.test(key))
    .every((key) => !theirs[key] || mine[key]);
}
