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

/** True if user is staff (sees all data, no admin settings) */
export function isStaff(user) {
  return user?.role === ROLES.STAFF;
}

export const CARE_TYPES = ['pregnancy', 'immunization'];

const BUILT_IN_CARE_TYPES = {
  [ROLES.DR_PREGNANCY]:    'pregnancy',
  [ROLES.DR_IMMUNIZATION]: 'immunization',
};

/**
 * The care department of a role: 'pregnancy', 'immunization', or null for a role
 * that works with every patient. `role` is { key, care_type }.
 */
export function roleCareType(role) {
  return BUILT_IN_CARE_TYPES[role?.key] || role?.care_type || null;
}

/** The care department of this person's role. Looked up once per request. */
async function userCareType(user) {
  if (!user || isAdmin(user)) return null;
  if (user.careType === undefined) {
    let role = { key: user.role };
    if (!DEFAULT_ROLES.some((r) => r.key === user.role)) {
      const { Role } = await import('../db/models/index.js');
      role = await Role.findOne({ where: { hospital_id: user.hospital_id, key: user.role } }) || role;
    }
    user.careType = roleCareType(role);
  }
  return user.careType;
}

/**
 * What this person is limited to: 'pregnancy' or 'immunization', or null when they
 * see everything. A role with a department is limited to it, unless it was given
 * `patients.view_all_types`; a role without one always sees every patient.
 */
export async function careScope(user) {
  const careType = await userCareType(user);
  if (!careType || (await hasPermission(user, 'patients.view_all_types'))) return null;
  return careType;
}

/** The patient types that belong to a care scope, or null for all of them. */
export function scopePatientTypes(scope) {
  if (scope === 'pregnancy')    return ['pregnant', 'both'];
  if (scope === 'immunization') return ['immunization', 'both'];
  return null;
}

/** Does a patient of this type belong to the care scope? */
export function inScope(scope, patientType) {
  const types = scopePatientTypes(scope);
  return !types || types.includes(patientType);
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

/** May this user open a patient of this type? */
export async function canAccessPatientAsync(user, patientType) {
  return inScope(await careScope(user), patientType);
}

/**
 * May this user record, skip or move a visit of this kind ('pregnancy' or
 * 'immunization')? A mother with a baby has both, but each department only does
 * its own.
 */
export async function canChangeStageAsync(user, stageType) {
  const scope = await careScope(user);
  return !scope || scope === stageType;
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
