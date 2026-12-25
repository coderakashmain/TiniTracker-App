'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRightLeft } from 'lucide-react';
import api from '@/lib/api';

const TYPE_LABEL = {
  pregnant: 'Pregnancy',
  immunization: 'Child immunization',
  both: 'Pregnancy + immunization',
};
const STATUS_TEXT = {
  pending: 'waiting for the other hospital',
  approved: 'approved, now in your patient list',
  declined: 'declined by the other hospital',
};

/** Transfer requests between hospitals: the ones to answer and the ones we sent. */
export default function TransferRequests({ onChanged }) {
  const [data, setData] = useState({ incoming: [], outgoing: [] });
  const [picked, setPicked] = useState({});
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/patients/transfers');
      setData(res.data);
    } catch { /* the patient list itself still works */ }
  }, []);

  useEffect(() => {
    const timer = setTimeout(load, 0);
    window.addEventListener('transfer-requested', load);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('transfer-requested', load);
    };
  }, [load]);

  async function answer(req, action, patient) {
    if (action === 'approve' && !window.confirm(
      `Transfer ${patient.name} to ${req.hospital_name}? You will no longer see this patient or their visits.`
    )) return;
    setBusy(req.id);
    setError('');
    try {
      await api.patch(`/patients/transfers/${req.id}`, { action, patient_id: patient?.id });
      if (action === 'approve') onChanged?.();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save your answer');
    } finally {
      await load();
      setBusy(null);
    }
  }

  if (!data.incoming.length && !data.outgoing.length && !error) return null;

  return (
    <section className="transfer-box" aria-label="Patient transfers">
      <h2 className="transfer-title"><ArrowRightLeft size={15} /> Patient transfers</h2>
      {error && <div className="rpm-error-banner" role="alert">{error}</div>}

      {data.incoming.map((req) => {
        const chosen = req.matches.find((m) => m.id === picked[req.id]) || (req.matches.length === 1 ? req.matches[0] : null);
        return (
          <div key={req.id} className="transfer-row">
            <div className="transfer-text">
              <strong>{req.hospital_name}</strong> asks for <strong>{req.patient_name}</strong> ({TYPE_LABEL[req.patient_type]}), {req.whatsapp_number}
              {req.matches.length > 1 && (
                <select
                  className="transfer-select"
                  aria-label="Patient to transfer"
                  value={picked[req.id] || ''}
                  onChange={(e) => setPicked((p) => ({ ...p, [req.id]: Number(e.target.value) }))}
                >
                  <option value="">Choose the patient…</option>
                  {req.matches.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}{m.child_name ? ` (child: ${m.child_name})` : ''} · {TYPE_LABEL[m.patient_type]}
                    </option>
                  ))}
                </select>
              )}
              {req.matches.length === 1 && (
                <div className="transfer-sub">
                  Your patient: <Link href={`/patients/${req.matches[0].id}`}>{req.matches[0].name}</Link> · {TYPE_LABEL[req.matches[0].patient_type]}
                </div>
              )}
              {req.matches.length === 0 && <div className="transfer-sub">You no longer have a patient with this number.</div>}
            </div>
            <div className="transfer-actions">
              <button type="button" className="rpm-btn-cancel" disabled={busy === req.id} onClick={() => answer(req, 'decline')}>Decline</button>
              <button type="button" className="rpm-btn-submit" disabled={busy === req.id || !chosen} onClick={() => answer(req, 'approve', chosen)}>Approve</button>
            </div>
          </div>
        );
      })}

      {data.outgoing.map((req) => (
        <div key={req.id} className="transfer-row">
          <div className="transfer-text">
            You asked for <strong>{req.patient_name}</strong>, {req.whatsapp_number}: {STATUS_TEXT[req.status]}
          </div>
          <div className="transfer-actions">
            {req.status === 'pending' && (
              <button type="button" className="rpm-btn-cancel" disabled={busy === req.id} onClick={() => answer(req, 'cancel')}>Cancel request</button>
            )}
            {req.patient_id && <Link className="rpm-dup-link" href={`/patients/${req.patient_id}`}>Open →</Link>}
          </div>
        </div>
      ))}
    </section>
  );
}
