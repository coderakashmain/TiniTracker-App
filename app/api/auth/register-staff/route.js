import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { withAuth } from '@/lib/middleware/withAuth';
import { sequelize, Hospital, User } from '@/lib/db/models/index';
import { hasPermission, canManageRole, isValidHospitalRole } from '@/lib/utils/rbac';
import { emailProblem, passwordProblem } from '@/lib/utils/validation';
import { nameProblem } from '@/lib/utils/patientRules';
import { planLimitProblem } from '@/lib/utils/subscriptions';

export async function POST(request) {
  const { user, errorResponse } = await withAuth(request);
  if (errorResponse) return errorResponse;

  if (!(await hasPermission(user, 'staff.create'))) {
    return NextResponse.json({ error: 'Access denied: you do not have permission to register new staff' }, { status: 403 });
  }

  try {
    const { name, email, password, role: assignedRole = 'staff' } = await request.json();
    const problem = nameProblem(name, 'Name', 100) || emailProblem(email) || passwordProblem(password);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    if (!(await isValidHospitalRole(assignedRole, user.hospital_id))) {
      return NextResponse.json({ error: 'Choose a role from the list' }, { status: 400 });
    }

    if (!(await canManageRole(user, assignedRole))) {
      return NextResponse.json({ error: 'You cannot give someone a role with more access than your own' }, { status: 403 });
    }

    const hashed = await bcrypt.hash(password, 12);
    const { staff, planProblem } = await sequelize.transaction(async (t) => {
      if (assignedRole !== 'admin') {
        await Hospital.findByPk(user.hospital_id, { transaction: t, lock: t.LOCK.UPDATE });
        const problem = await planLimitProblem(user.hospital_id, 'staff', { transaction: t });
        if (problem) return { planProblem: problem };
      }
      return {
        staff: await User.create({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password_hash: hashed,
          role:          assignedRole,
          hospital_id:   user.hospital_id,
          force_password_change: true, // the password typed here is temporary
        }, { transaction: t }),
      };
    });
    if (planProblem) {
      return NextResponse.json({ error: planProblem, code: 'plan_limit' }, { status: 409 });
    }

    return NextResponse.json(
      { id: staff.id, name: staff.name, email: staff.email, role: staff.role },
      { status: 201 }
    );
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError')
      return NextResponse.json({ error: 'Email already in use' }, { status: 409 });
    console.error('Register staff error:', err);
    return NextResponse.json({ error: 'Registration failed' }, { status: 500 });
  }
}
