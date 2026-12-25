import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import { withAuth } from '@/lib/middleware/withAuth';
import { sequelize, User, Hospital } from '@/lib/db/models/index';
import { signUserToken, setSessionCookie } from '@/lib/utils/session';
import { hasPermission, isValidHospitalRole, canManageRole } from '@/lib/utils/rbac';
import { emailProblem, passwordProblem } from '@/lib/utils/validation';
import { nameProblem } from '@/lib/utils/patientRules';
import { planLimitProblem } from '@/lib/utils/subscriptions';
import { BLOCKED_BY_HOSPITAL } from '@/lib/utils/accountStatus';

// GET /api/auth/staff/[id]
export async function GET(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'staff.view'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to view staff members' }, { status: 403 });
  }

  try {
    const { id } = await params;
    const targetUser = await User.findByPk(id, {
      attributes: { exclude: ['password_hash'] }
    });

    if (!targetUser) {
      return NextResponse.json({ error: 'Staff member not found' }, { status: 404 });
    }

    if (targetUser.hospital_id !== user.hospital_id) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    return NextResponse.json(targetUser);
  } catch (err) {
    console.error('Fetch staff member error:', err);
    return NextResponse.json({ error: 'Failed to fetch staff member' }, { status: 500 });
  }
}

// PUT /api/auth/staff/[id]
export async function PUT(request, { params }) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'staff.edit'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to edit staff members' }, { status: 403 });
  }

  try {
    const { id } = await params;
    const targetUser = await User.findByPk(id);

    if (!targetUser) {
      return NextResponse.json({ error: 'Staff member not found' }, { status: 404 });
    }

    // Hospital isolation — admin can only manage users in their own hospital
    if (targetUser.hospital_id !== user.hospital_id) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 });
    }

    // Managing someone with more access would be a way to take that access over.
    const isSelf = targetUser.id === user.id;
    if (!isSelf && !(await canManageRole(user, targetUser.role))) {
      return NextResponse.json({ error: 'You cannot edit someone who has more access than you' }, { status: 403 });
    }

    const { name, email, role, password, active } = await request.json();

    // Update name
    if (name !== undefined && name !== targetUser.name) {
      const problem = nameProblem(name, 'Name', 100);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      targetUser.name = name.trim();
    }

    // Update email
    if (email !== undefined) {
      const trimmedEmail = String(email ?? '').trim().toLowerCase();

      if (trimmedEmail !== targetUser.email.toLowerCase()) {
        const problem = emailProblem(trimmedEmail);
        if (problem) return NextResponse.json({ error: problem }, { status: 400 });
        const existing = await User.findOne({
          where: {
            email: trimmedEmail,
            id: { [Op.ne]: targetUser.id }
          }
        });
        if (existing) {
          return NextResponse.json({ error: 'Email is already in use by another account' }, { status: 409 });
        }
        targetUser.email = trimmedEmail;
      }
    }

    // Update role
    const previousRole = targetUser.role;
    if (role !== undefined && role !== previousRole) {
      if (!(await isValidHospitalRole(role, user.hospital_id))) {
        return NextResponse.json({ error: 'Invalid role specified' }, { status: 400 });
      }

      if (!(await canManageRole(user, role))) {
        return NextResponse.json({ error: 'You cannot give someone a role with more access than your own' }, { status: 403 });
      }

      targetUser.role = role;
    }

    // Switch the account off or on. Off ends every open session at once, and the
    // person's name stays on everything they recorded.
    const wasBlocked = Boolean(targetUser.is_blocked);
    if (active !== undefined && Boolean(active) === wasBlocked) {
      if (isSelf) {
        return NextResponse.json({ error: 'You cannot switch off your own account' }, { status: 409 });
      }
      if (wasBlocked && targetUser.blocked_by !== BLOCKED_BY_HOSPITAL) {
        return NextResponse.json({ error: 'TiniTraker suspended this account. Please contact support.' }, { status: 403 });
      }
      targetUser.is_blocked = !active;
      targetUser.blocked_by = active ? null : BLOCKED_BY_HOSPITAL;
    }

    // Update password (optional)
    if (password !== undefined && password !== null && password !== '') {
      const problem = passwordProblem(password);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
      const hashed = await bcrypt.hash(password, 12);
      targetUser.password_hash = hashed;
      targetUser.token_version += 1; // ends their open sessions
      if (!isSelf) targetUser.force_password_change = true;
    }

    // A hospital must always keep one admin who can sign in, and its plan limits
    // the staff accounts in use (admins are not counted). The hospital row is
    // locked so two changes at the same moment can't get around either rule.
    const isBlocked = Boolean(targetUser.is_blocked);
    const losesAdmin = previousRole === 'admin' && !wasBlocked && (targetUser.role !== 'admin' || isBlocked);
    const addsStaff = (targetUser.role !== 'admin' && !isBlocked) && (previousRole === 'admin' || wasBlocked);
    const problem = await sequelize.transaction(async (t) => {
      if (losesAdmin || addsStaff) {
        await Hospital.findByPk(user.hospital_id, { transaction: t, lock: t.LOCK.UPDATE });
      }
      if (losesAdmin) {
        const otherAdmins = await User.count({
          where: {
            hospital_id: user.hospital_id,
            role: 'admin',
            is_blocked: { [Op.not]: true },
            id: { [Op.ne]: targetUser.id },
          },
          transaction: t,
        });
        if (otherAdmins === 0) return 'This is the only admin of the hospital. Make someone else an admin first.';
      }
      if (addsStaff) {
        const planProblem = await planLimitProblem(user.hospital_id, 'staff', { transaction: t });
        if (planProblem) return planProblem;
      }
      await targetUser.save({ transaction: t });
      return null;
    });
    if (problem) return NextResponse.json({ error: problem }, { status: 409 });

    const res = NextResponse.json({
      id: targetUser.id,
      name: targetUser.name,
      email: targetUser.email,
      role: targetUser.role,
      is_blocked: isBlocked,
      hospital_id: targetUser.hospital_id,
      updatedAt: targetUser.updatedAt
    });
    // Changing your own password here keeps you signed in on this device.
    if (isSelf && password) {
      const remember = user.sessionRemembered;
      setSessionCookie(res, signUserToken(targetUser, { remember }), { remember });
    }
    return res;
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError') {
      return NextResponse.json({ error: 'Email is already in use' }, { status: 409 });
    }
    console.error('Update staff error:', err);
    return NextResponse.json({ error: 'Failed to update staff member' }, { status: 500 });
  }
}

// PATCH /api/auth/staff/[id]
export async function PATCH(request, context) {
  return PUT(request, context);
}
