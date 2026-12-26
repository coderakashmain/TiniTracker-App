'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, UserPlus, Baby, CheckCircle, SkipForward,
  Calendar, Bell, ChevronLeft, ChevronRight, Search,
  X, RefreshCw, User,
} from 'lucide-react';
import Link from 'next/link';
import api from '@/lib/api';

const TYPE_CFG = {
  mother_registered:  { icon: UserPlus,    category: 'registration', label: 'Mother Registered' },
  child_registered:   { icon: Baby,        category: 'registration', label: 'Child Registered' },
  delivery_recorded:  { icon: Baby,        category: 'delivery',     label: 'Delivery Recorded' },
  stage_visited:      { icon: CheckCircle, category: 'stage',        label: 'Visit Completed' },
  stage_skipped:      { icon: SkipForward, category: 'stage',        label: 'Stage Skipped' },
  stage_rescheduled:  { icon: Calendar,    category: 'stage',        label: 'Rescheduled' },
  reminder_7d:        { icon: Bell,        category: 'notification', label: 'Reminder (7d)' },
  reminder_1d:        { icon: Bell,        category: 'notification', label: 'Reminder (1d)' },
  reminder_today:     { icon: Bell,        category: 'notification', label: 'Reminder Today' },
  missed:             { icon: Bell,        category: 'notification', label: 'Missed Visit' },
  edd_updated:        { icon: Calendar,    category: 'patient',        label: 'EDD Updated' },
  patient_edited:     { icon: User,        category: 'patient',        label: 'Patient Edited' },
  hospital_transferred:{ icon: Activity,   category: 'patient',        label: 'Hospital Transfer' },
  patient_status_changed:{ icon: User,     category: 'patient',        label: 'Status Changed' },
  manual:             { icon: Bell,        category: 'notification', label: 'Manual Message' },
};

const MESSAGE_CFG = { icon: Bell, category: 'notification', label: 'WhatsApp Message' };

/** Messages have types with the same names as events, such as stage_skipped. */
function configFor(log) {
  const cfg = TYPE_CFG[log.subtype];
  if (log.type === 'notification') return cfg?.category === 'notification' ? cfg : MESSAGE_CFG;
  return cfg || { category: 'all', label: 'Activity', icon: Activity };
}

const FILTER_TABS = [
  { key: 'all',          label: 'All',           category: 'all' },
  { key: 'registration', label: 'Registrations', category: 'registration' },
  { key: 'delivery',     label: 'Deliveries',    category: 'delivery' },
  { key: 'stage',        label: 'Stage Actions', category: 'stage' },
  { key: 'patient',      label: 'Patient Records', category: 'patient' },
  { key: 'notification', label: 'Notifications', category: 'notification' },
];

function formatDay(date) {
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, now)) return 'Today';
  if (sameDay(date, yesterday)) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

function formatLongDate(date) {
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function dayKey(value) {
  return new Date(value).toLocaleDateString('en-CA'); // same clock as the times shown
}

function LogIcon({ category }) {
  const cfg = Object.values(TYPE_CFG).find((item) => item.category === category);
  const Icon = cfg?.icon || Activity;
  return (
    <span className={`audit-icon cat-${category || 'all'}`} aria-hidden="true">
      <Icon size={16} />
    </span>
  );
}

export default function ActivityLogsTab() {
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [typeFilter, setTypeFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const latest = useRef(0);

  async function load(p = 1) {
    const request = ++latest.current; // a late answer to an older request is ignored
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(p), limit: '20', type: typeFilter });
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      if (search) params.set('search', search);
      const res = await api.get(`/activity?${params}`);
      if (request !== latest.current) return;
      setLogs(res.data.logs || []);
      setTotal(res.data.total || 0);
      setPages(res.data.pages || 1);
      setPage(p);
    } catch {
      if (request === latest.current) setError('Failed to load activity logs. Please try again.');
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }

  // Search only after typing pauses, not on every key press.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = setTimeout(() => load(1), 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeFilter, fromDate, toDate, search]);

  const groups = useMemo(() => {
    const result = [];
    logs.forEach((log) => {
      const key = dayKey(log.time);
      let group = result[result.length - 1];
      if (!group || group.key !== key) {
        group = { key, date: new Date(log.time), items: [] };
        result.push(group);
      }
      group.items.push(log);
    });
    return result;
  }, [logs]);

  function clearFilters() {
    setTypeFilter('all');
    setFromDate('');
    setToDate('');
    setSearchInput('');
    setSearch('');
  }

  const hasFilters = Boolean(fromDate || toDate || searchInput || typeFilter !== 'all');

  return (
    <section className="setting-panel" aria-labelledby="logs-title">
      <div className="panel-head">
        <div>
          <h2 className="setting-title" id="logs-title">Activity logs</h2>

        </div>
        <div className="panel-actions">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => load(page)} disabled={loading}>
            <RefreshCw size={15} style={loading ? { animation: 'spin 1s linear infinite' } : undefined} />
            Refresh
          </button>
        </div>
      </div>

      <div className="audit-toolbar">
        <div className="tool-search">
          <Search size={14} />
          <input
            type="search"
            placeholder="Search activity"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            autoComplete="off"
            aria-label="Search activity by patient, action or staff"
          />
        </div>

        <div className="date-range">
          <label htmlFor="audit-from">From</label>
          <input id="audit-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <label htmlFor="audit-to">to</label>
          <input id="audit-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>

        <span className="result-count">
          Showing <b>{logs.length}</b> of {total} events
        </span>

        {hasFilters && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
            <X size={13} />
            Clear
          </button>
        )}
      </div>

      <div className="audit-cats" role="group" aria-label="Filter activity by category">
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className="chipfilter"
            data-cat={tab.category}
            aria-pressed={typeFilter === tab.key}
            onClick={() => setTypeFilter(tab.key)}
          >
            {tab.label}
            {tab.key === typeFilter && <span className="n">{total}</span>}
          </button>
        ))}
      </div>

      {error && <div style={{ padding: '12px 16px' }}><div className="form-summary">{error}</div></div>}

      <div>
        {loading ? (
          <div className="loading-block">
            <RefreshCw size={26} style={{ animation: 'spin 1s linear infinite' }} />
            <p>Loading activity logs...</p>
          </div>
        ) : logs.length === 0 ? (
          <div className="empty">
            <Activity size={28} />
            <strong>No activity matches</strong>
            <span>Try a different category, date range or search term.</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={clearFilters}>
              Reset filters
            </button>
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.key} className="audit-day">
              <div className="audit-day-head">
                <span><b>{formatDay(group.date)}</b> · {formatLongDate(group.date)}</span>
                <span>{group.items.length} event{group.items.length === 1 ? '' : 's'}</span>
              </div>
              {group.items.map((log) => {
                const cfg = configFor(log);
                return (
                  <div key={log.id} className={`audit-event cat-${cfg.category}`}>
                    <LogIcon category={cfg.category} />
                    <div className="audit-main">
                      <div className="audit-line">
                        <span className="audit-action">{cfg.label}</span>
                        <span className={`cat-tag cat-${cfg.category}`}>{FILTER_TABS.find((t) => t.category === cfg.category)?.label || 'Activity'}</span>
                      </div>
                      <p className="audit-detail">{log.description}</p>
                      <div className="audit-meta">
                        {log.patient && log.patient !== '—' && (
                          <span>
                            <Baby size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                            {log.patientId ? (
                              <Link href={`/patients/${log.patientId}`}>{log.patient}</Link>
                            ) : (
                              log.patient
                            )}
                          </span>
                        )}
                        {log.performedBy && (
                          <>
                            <span className="sep">·</span>
                            <span>
                              <User size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                              {log.performedBy}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <span className="audit-time">{formatTime(log.time)}</span>
                  </div>
                );
              })}
            </section>
          ))
        )}
      </div>

      <div className="audit-foot">
        <span>
          {logs.length
            ? <>Newest activity first · <b>{logs.length}</b> event{logs.length === 1 ? '' : 's'} on this page</>
            : 'Newest activity first · all times clinic local'}
        </span>
        {pages > 1 && (
          <div className="pagination">
            <button type="button" className="page-btn" onClick={() => load(page - 1)} disabled={page <= 1} aria-label="Previous page">
              <ChevronLeft size={13} />
            </button>
            {Array.from({ length: Math.min(pages, 5) }, (_, i) => {
              const p = Math.max(1, Math.min(pages - 4, page - 2)) + i;
              return (
                <button
                  key={p}
                  type="button"
                  className={`page-btn${p === page ? ' active' : ''}`}
                  onClick={() => load(p)}
                >
                  {p}
                </button>
              );
            })}
            <button type="button" className="page-btn" onClick={() => load(page + 1)} disabled={page >= pages} aria-label="Next page">
              <ChevronRight size={13} />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
