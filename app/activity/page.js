'use client';
import '@/app/settings/settings.css';
import ActivityLogsTab from '@/components/settings/ActivityLogsTab';
import { useAuthStore, hasUserPermission } from '@/store/authStore';

// The activity log on its own page, for staff and doctors who can see it but
// have no access to Settings.
export default function ActivityPage() {
  const canView = useAuthStore((s) => hasUserPermission(s.user, 'activity.view'));

  return (
    <div className="settings-v2">
      {canView ? <ActivityLogsTab /> : (
        <section className="setting-panel">
          <div className="empty">
            <strong>Access restricted</strong>
            <span>You do not have permission to view the activity log. Please ask your hospital admin.</span>
          </div>
        </section>
      )}
    </div>
  );
}
