'use client';
import '@/app/settings/settings.css';
import SubscriptionTab from '@/components/settings/SubscriptionTab';

/** Shown instead of the app when the hospital's plan has ended. */
export default function PlanEndedScreen({ isAdmin, onRetry, onLogout }) {
  return (
    <div className="settings-v2" style={{ minHeight: '100vh', padding: '1.5rem 1rem' }}>
      <div style={{ maxWidth: 1100, margin: '0 auto' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
          <div>
            <h1 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0, color: 'var(--s-ink)' }}>Your plan has ended</h1>
            <p style={{ margin: '0.3rem 0 0', fontSize: '0.9rem', color: 'var(--s-ink-2)' }}>
              Your patient records are safe.{' '}
              {isAdmin
                ? 'Choose a plan below to ask for a renewal; everything opens again once it is approved.'
                : 'Please ask your hospital admin to renew the plan.'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button type="button" className="btn btn-outline" onClick={onRetry}>Check again</button>
            <button type="button" className="btn btn-outline" onClick={onLogout}>Log out</button>
          </div>
        </div>
        {isAdmin && <SubscriptionTab />}
      </div>
    </div>
  );
}
