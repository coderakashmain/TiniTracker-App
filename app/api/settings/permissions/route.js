import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/middleware/withAuth';
import { Role, RolePermission } from '@/lib/db/models/index';
import { PERMISSION_GROUPS, ALL_PERMISSIONS, DEFAULT_ROLES, DEFAULT_ROLE_PERMISSIONS, ROLES, hasPermission, permissionChangeProblem, roleCareType } from '@/lib/utils/rbac';
import { seedRolesAndPermissionsForHospital } from '@/lib/seeders/roles.seed.js';

// GET /api/settings/permissions — Fetch full permission matrix
export async function GET(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'settings.manage_roles'))) {
    return NextResponse.json({ error: 'Access denied: settings.manage_roles required' }, { status: 403 });
  }

  try {
    // 1. Fetch all roles for this hospital (auto-seed if missing)
    let roles = await Role.findAll({
      where: { hospital_id: user.hospital_id },
      order: [['is_system', 'DESC'], ['createdAt', 'ASC']],
    });

    if (roles.length === 0) {
      await seedRolesAndPermissionsForHospital(user.hospital_id);
      roles = await Role.findAll({
        where: { hospital_id: user.hospital_id },
        order: [['is_system', 'DESC'], ['createdAt', 'ASC']],
      });
    }

    // 2. Fetch all role_permissions for this hospital
    const dbPerms = await RolePermission.findAll({
      where: { hospital_id: user.hospital_id },
    });

    // Build map: { [roleKey]: { [permKey]: boolean } }
    const matrix = {};

    for (const r of roles) {
      matrix[r.key] = {};
      const fallback = DEFAULT_ROLE_PERMISSIONS[r.key] || {};
      for (const p of ALL_PERMISSIONS) {
        // Admin always has true
        if (r.key === ROLES.ADMIN) {
          matrix[r.key][p] = true;
        } else {
          matrix[r.key][p] = fallback[p] ?? false;
        }
      }
    }

    // Override with DB values
    for (const p of dbPerms) {
      if (matrix[p.role_key] && ALL_PERMISSIONS.includes(p.permission_key)) {
        // Keep admin locked to true
        if (p.role_key === ROLES.ADMIN) {
          matrix[p.role_key][p.permission_key] = true;
        } else {
          matrix[p.role_key][p.permission_key] = Boolean(p.enabled);
        }
      }
    }

    // A role without a department always sees every patient.
    for (const r of roles) {
      if (!roleCareType(r)) matrix[r.key]['patients.view_all_types'] = true;
    }

    return NextResponse.json({
      groups: PERMISSION_GROUPS,
      roles: roles.map(r => ({
        id: r.id,
        key: r.key,
        name: r.name,
        dept: r.dept,
        care_type: roleCareType(r),
        color: r.color,
        bg: r.bg,
        border: r.border,
        is_system: r.is_system,
      })),
      matrix,
    });
  } catch (err) {
    console.error('Fetch permissions error:', err);
    return NextResponse.json({ error: 'Failed to fetch permissions' }, { status: 500 });
  }
}

// PUT /api/settings/permissions — Update permissions for one or multiple roles
export async function PUT(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'settings.manage_roles'))) {
    return NextResponse.json({ error: 'Access denied: settings.manage_roles required' }, { status: 403 });
  }

  try {
    const { role_key, permissions, bulkMatrix } = await request.json();

    // Support single role update or full matrix update
    let wanted;
    if (role_key && permissions) {
      if (role_key === ROLES.ADMIN) {
        return NextResponse.json({ error: 'Admin permissions are permanently enabled and cannot be altered.' }, { status: 400 });
      }
      wanted = { [role_key]: permissions };
    } else if (bulkMatrix) {
      wanted = bulkMatrix;
    } else {
      return NextResponse.json({ error: 'Invalid update payload' }, { status: 400 });
    }

    const [hospitalRoles, saved] = await Promise.all([
      Role.findAll({ where: { hospital_id: user.hospital_id }, attributes: ['key', 'care_type'] }),
      RolePermission.findAll({ where: { hospital_id: user.hospital_id } }),
    ]);
    const roleKeys = new Set([...DEFAULT_ROLES, ...hospitalRoles].map((r) => r.key));
    const withoutDepartment = new Set([...DEFAULT_ROLES, ...hospitalRoles].filter((r) => !roleCareType(r)).map((r) => r.key));
    const rows = new Map(saved.map((r) => [`${r.role_key}|${r.permission_key}`, r]));

    // The page sends every checkbox, so pick out what is really different.
    const changes = [];
    for (const [rKey, permObj] of Object.entries(wanted)) {
      if (rKey === ROLES.ADMIN) continue; // always has everything
      if (!roleKeys.has(rKey)) {
        return NextResponse.json({ error: 'Role not found' }, { status: 404 });
      }
      for (const [permKey, isEnabled] of Object.entries(permObj || {})) {
        if (!ALL_PERMISSIONS.includes(permKey)) {
          return NextResponse.json({ error: `Unknown permission: ${permKey}` }, { status: 400 });
        }
        if (permKey === 'patients.view_all_types' && withoutDepartment.has(rKey)) continue; // always on, see GET
        const row = rows.get(`${rKey}|${permKey}`);
        const current = Boolean(row ? row.enabled : DEFAULT_ROLE_PERMISSIONS[rKey]?.[permKey]);
        if (current !== Boolean(isEnabled)) {
          changes.push({ role_key: rKey, permission_key: permKey, enabled: Boolean(isEnabled) });
        }
      }
    }

    const problem = await permissionChangeProblem(user, changes);
    if (problem) return NextResponse.json({ error: problem }, { status: 403 });

    for (const { role_key: roleKey, permission_key, enabled } of changes) {
      const where = { hospital_id: user.hospital_id, role_key: roleKey, permission_key };
      const [record] = await RolePermission.findOrCreate({ where, defaults: { ...where, enabled } });
      if (record.enabled !== enabled) await record.update({ enabled });
    }

    return NextResponse.json({ message: 'Permissions updated successfully' });
  } catch (err) {
    console.error('Update permissions error:', err);
    return NextResponse.json({ error: 'Failed to update permissions' }, { status: 500 });
  }
}
