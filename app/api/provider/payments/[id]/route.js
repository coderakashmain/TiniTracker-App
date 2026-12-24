import { NextResponse } from 'next/server';
import { withProviderAuth } from '@/lib/middleware/withProviderAuth';
import { Hospital, Payment } from '@/lib/db/models/index';
import { handleApiError } from '@/lib/utils/validation';
import { paymentProblem } from '@/lib/utils/payments';

// Changing or removing a receipt alters the revenue record, so only superadmins may.
async function loadPayment(request, params) {
  const { admin, errorResponse } = await withProviderAuth(request);
  if (errorResponse) return { errorResponse };

  if (admin.role !== 'superadmin') {
    return { errorResponse: NextResponse.json({ error: 'Only superadmins can change or delete payments' }, { status: 403 }) };
  }

  const { id } = await params;
  const payment = await Payment.findByPk(id);
  if (!payment) {
    return { errorResponse: NextResponse.json({ error: 'Payment not found' }, { status: 404 }) };
  }
  return { payment };
}

// PATCH /api/provider/payments/[id] — correct a recorded payment
export async function PATCH(request, { params }) {
  try {
    const { payment, errorResponse } = await loadPayment(request, params);
    if (errorResponse) return errorResponse;

    const body = await request.json();
    const updates = {};
    for (const key of ['hospital_id', 'amount', 'currency', 'payment_date', 'method', 'reference', 'notes']) {
      if (body[key] !== undefined) updates[key] = body[key];
    }

    const problem = paymentProblem({ ...payment.toJSON(), ...updates });
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    if (updates.hospital_id !== undefined && Number(updates.hospital_id) !== payment.hospital_id) {
      if (!(await Hospital.findByPk(updates.hospital_id))) {
        return NextResponse.json({ error: 'Hospital not found' }, { status: 404 });
      }
      updates.subscription_id = null; // the linked plan belongs to the previous hospital
    }

    await payment.update(updates);
    return NextResponse.json({ message: 'Payment updated', payment });
  } catch (err) {
    return handleApiError(err, 'Failed to update payment', '[PATCH /provider/payments/[id]]');
  }
}

// DELETE /api/provider/payments/[id] — remove a payment recorded by mistake
export async function DELETE(request, { params }) {
  try {
    const { payment, errorResponse } = await loadPayment(request, params);
    if (errorResponse) return errorResponse;

    await payment.destroy();
    return NextResponse.json({ message: 'Payment deleted' });
  } catch (err) {
    return handleApiError(err, 'Failed to delete payment', '[DELETE /provider/payments/[id]]');
  }
}
