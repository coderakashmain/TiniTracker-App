import { toPublicHospital } from '@/lib/utils/hospital';
import { careScope, getUserPermissions } from '@/lib/utils/rbac';
import { hasLivePlan } from '@/lib/utils/subscriptions';

/** What the screens know about the signed-in person. `user` comes with its Hospital. */
export async function sessionUser(user) {
  return {
    id:                    user.id,
    name:                  user.name,
    email:                 user.email,
    role:                  user.role,
    hospital_id:           user.hospital_id,
    hospital:              user.Hospital?.name,
    hospital_name:         user.Hospital?.name,
    hospital_address:      user.Hospital?.address,
    hospital_phone:        user.Hospital?.phone,
    Hospital:              toPublicHospital(user.Hospital),
    force_password_change: user.force_password_change ?? false,
    subscription_expired:  !(await hasLivePlan(user.hospital_id)),
    permissions:           await getUserPermissions(user),
    care_scope:            await careScope(user), // 'pregnancy', 'immunization' or null for all patients
  };
}
