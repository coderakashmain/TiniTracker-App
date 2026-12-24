import { NextResponse } from 'next/server';
import { withProviderAuth } from '@/lib/middleware/withProviderAuth';
import {
  sequelize,
  Hospital,
  User,
  Patient,
  PatientStage,
  Subscription,
  Payment,
} from '@/lib/db/models/index';
import { normalizePlanKey } from '@/lib/utils/plans';
import { currentPlan, daysBetween, isPlanLive, todayStr } from '@/lib/utils/subscriptions';

// GET /api/provider/reports/summary — consolidated cross-tenant executive intelligence
export async function GET(request) {
  const { errorResponse } = await withProviderAuth(request);
  if (errorResponse) return errorResponse;

  try {
    const today = todayStr();

    // 1. Overall Platform KPIs
    const [
      totalHospitals,
      activeHospitals,
      totalUsers,
      totalPatients,
      totalStages,
      completedStages,
      totalRevenueResult,
    ] = await Promise.all([
      Hospital.count(),
      Hospital.count({ where: { is_blocked: false } }),
      User.count({ where: { is_blocked: false } }),
      Patient.count(),
      PatientStage.count(),
      PatientStage.count({ where: { status: 'visited' } }),
      Payment.findOne({
        attributes: [[sequelize.fn('COALESCE', sequelize.fn('SUM', sequelize.col('amount')), 0), 'totalRevenue']],
        where: { currency: 'INR' },
        raw: true,
      }),
    ]);

    const totalRevenue = Number(totalRevenueResult?.totalRevenue || 0);

    // 2. Hospital Tenant Performance & Adoption Breakdown
    const hospitals = await Hospital.findAll({
      attributes: ['id', 'name', 'address', 'phone', 'is_blocked', 'createdAt'],
      include: [
        {
          model: Subscription,
          attributes: ['id', 'plan', 'is_active', 'starts_at', 'ends_at'],
          required: false,
        },
      ],
      order: [['createdAt', 'DESC']],
    });

    // Query counts per hospital
    const [patientCounts, [stageCounts], userCounts, revenueCounts] = await Promise.all([
      Patient.findAll({
        attributes: ['hospital_id', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
        group: ['hospital_id'],
        raw: true,
      }),
      sequelize.query(`
        SELECT p.hospital_id,
               COUNT(ps.id) AS total_stages,
               COALESCE(SUM(CASE WHEN ps.status = 'visited' THEN 1 ELSE 0 END), 0) AS completed_stages
        FROM patient_stages ps
        JOIN patients p ON ps.patient_id = p.id
        GROUP BY p.hospital_id
      `),
      User.findAll({
        attributes: ['hospital_id', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
        group: ['hospital_id'],
        raw: true,
      }),
      Payment.findAll({
        attributes: ['hospital_id', [sequelize.fn('COALESCE', sequelize.fn('SUM', sequelize.col('amount')), 0), 'total_paid']],
        where: { currency: 'INR' },
        group: ['hospital_id'],
        raw: true,
      }),
    ]);

    const patientMap = Object.fromEntries(patientCounts.map(p => [p.hospital_id, Number(p.count)]));
    const stageTotalMap = Object.fromEntries(stageCounts.map(s => [s.hospital_id, Number(s.total_stages || 0)]));
    const stageCompletedMap = Object.fromEntries(stageCounts.map(s => [s.hospital_id, Number(s.completed_stages || 0)]));
    const userMap = Object.fromEntries(userCounts.map(u => [u.hospital_id, Number(u.count)]));
    const revenueMap = Object.fromEntries(revenueCounts.map(r => [r.hospital_id, Number(r.total_paid || 0)]));

    const hospitalPerformance = hospitals.map(h => {
      const sub = currentPlan(h.Subscriptions);
      const daysRemaining = sub ? daysBetween(today, sub.ends_at) : null;
      const computedStatus = !sub ? 'none' : isPlanLive(sub) ? 'active' : 'expired';

      const totalP = patientMap[h.id] || 0;
      const totalS = stageTotalMap[h.id] || 0;
      const compS = stageCompletedMap[h.id] || 0;
      const completionRate = totalS > 0 ? Math.round((compS / totalS) * 100) : 0;

      return {
        id: h.id,
        name: h.name,
        address: h.address,
        phone: h.phone,
        is_blocked: Boolean(h.is_blocked),
        createdAt: h.createdAt,
        plan: sub?.plan ? sub.plan.toUpperCase() : 'NO PLAN',
        subscriptionStatus: computedStatus,
        daysRemaining,
        endDate: sub?.ends_at || null,
        patientCount: totalP,
        totalStages: totalS,
        completedStages: compS,
        stageCompletionRate: completionRate,
        staffCount: userMap[h.id] || 0,
        totalRevenuePaid: revenueMap[h.id] || 0,
      };
    });

    // 3. Payment Methods Breakdown
    const paymentMethodsResult = await Payment.findAll({
      attributes: [
        'method',
        [sequelize.fn('COUNT', sequelize.col('id')), 'transaction_count'],
        [sequelize.fn('COALESCE', sequelize.fn('SUM', sequelize.col('amount')), 0), 'total_amount'],
      ],
      where: { currency: 'INR' },
      group: ['method'],
      raw: true,
    });

    // 4. Plan Distribution: each hospital once, by the plan it is on now
    const planCounts = {};
    for (const h of hospitals) {
      const sub = currentPlan(h.Subscriptions);
      const key = isPlanLive(sub) ? normalizePlanKey(sub.plan) : 'no_active_plan';
      planCounts[key] = (planCounts[key] || 0) + 1;
    }

    const livePlans = hospitalPerformance.filter(h => h.subscriptionStatus === 'active');

    return NextResponse.json({
      kpis: {
        totalRevenue,
        totalHospitals,
        activeHospitals,
        suspendedHospitals: totalHospitals - activeHospitals,
        totalUsers,
        totalPatients,
        totalStages,
        completedStages,
        stageCompletionRate: totalStages > 0 ? Math.round((completedStages / totalStages) * 100) : 0,
        activeSubscriptions: livePlans.length,
        expiringSoonSubscriptions: livePlans.filter(h => h.daysRemaining <= 30).length,
        expiredSubscriptions: hospitalPerformance.length - livePlans.length,
      },
      hospitalPerformance,
      paymentMethods: paymentMethodsResult.map(pm => ({
        method: pm.method || 'other',
        count: Number(pm.transaction_count),
        total: Number(pm.total_amount),
      })),
      planDistribution: Object.entries(planCounts).map(([plan, count]) => ({
        plan: plan.replace(/_/g, ' ').toUpperCase(),
        count,
      })),
    });
  } catch (error) {
    console.error('Error compiling reports summary:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
