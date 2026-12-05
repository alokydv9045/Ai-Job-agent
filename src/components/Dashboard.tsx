'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  Edit3,
  FileText,
  LogOut,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import AuthGate from './AuthGate';
import Pager, { type PageMeta } from './Pager';

interface StatsData {
  byStatus: Record<string, number>;
  sentToday: number;
  replies: number;
  recipients: number;
  limit: number;
  mode: string;
  gmail: boolean;
  warnings: string[];
}

interface ApplicationItem {
  id: number;
  kind: string;
  status: string;
  subject: string;
  body: string;
  error: string | null;
  email: string;
  company: string;
  hasResume: boolean;
}

interface RecipientItem {
  id: number;
  email: string;
  company: string;
  role: string;
  status: string;
  auto: number;
}

interface JobItem {
  id: number;
  source: string;
  title: string;
  company: string;
  location: string;
  url: string;
  score: number;
  status: string;
}

interface AuditItem {
  id: number;
  ts: string;
  action: string;
  detail: string;
}

interface LiveEventItem {
  id: number;
  type: string;
  payload: Record<string, unknown>;
  ts: string;
}

export default function Dashboard() {
  const [token, setToken] = useState<string>('');
  const [authReady, setAuthReady] = useState(false);
  const [authErr, setAuthErr] = useState('');

  const [stats, setStats] = useState<StatsData | null>(null);
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [appsMeta, setAppsMeta] = useState<PageMeta | null>(null);
  const [appsPage, setAppsPage] = useState(1);
  const [appsStatus, setAppsStatus] = useState('ALL');
  const [appsQ, setAppsQ] = useState('');

  const [recs, setRecs] = useState<RecipientItem[]>([]);
  const [recsMeta, setRecsMeta] = useState<PageMeta | null>(null);
  const [recPage, setRecPage] = useState(1);

  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [jobsMeta, setJobsMeta] = useState<PageMeta | null>(null);
  const [jobsPage, setJobsPage] = useState(1);

  const [audit, setAudit] = useState<AuditItem[]>([]);
  const [auditMeta, setAuditMeta] = useState<PageMeta | null>(null);
  const [auditPage, setAuditPage] = useState(1);

  const [liveOnline, setLiveOnline] = useState(false);
  const [liveLabel, setLiveLabel] = useState('Offline');
  const [liveFeed, setLiveFeed] = useState<LiveEventItem[]>([]);

  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [recText, setRecText] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editSub, setEditSub] = useState('');
  const [editBod, setEditBod] = useState('');

  const sseAbortRef = useRef<AbortController | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const saved = sessionStorage.getItem('t') || '';
    setToken(saved);
    setAuthReady(true);
  }, []);

  const apiFetch = useCallback(
    async <T,>(path: string, method = 'GET', body?: unknown): Promise<{ data: T; meta: PageMeta | null; message: string }> => {
      const res = await fetch('/api' + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: body ? JSON.stringify(body) : undefined
      });
      if (res.status === 401) {
        sessionStorage.removeItem('t');
        setToken('');
        setAuthErr('Invalid or missing admin token.');
        throw new Error('unauthorized');
      }
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || `Request failed (${res.status})`);
      }
      return json;
    },
    [token]
  );

  const loadAll = useCallback(async () => {
    if (!token) return;
    try {
      const appQuery = new URLSearchParams({
        page: String(appsPage),
        limit: '15',
        status: appsStatus,
        q: appsQ
      });
      const [sRes, aRes, jRes, rRes, auRes] = await Promise.all([
        apiFetch<StatsData>('/stats'),
        apiFetch<ApplicationItem[]>(`/applications?${appQuery}`),
        apiFetch<JobItem[]>(`/jobs?status=manual&page=${jobsPage}&limit=10`),
        apiFetch<RecipientItem[]>(`/recipients?page=${recPage}&limit=15`),
        apiFetch<AuditItem[]>(`/audit?page=${auditPage}&limit=15`)
      ]);
      setAuthErr('');
      setStats(sRes.data);
      setApps(aRes.data);
      setAppsMeta(aRes.meta);
      setJobs(jRes.data);
      setJobsMeta(jRes.meta);
      setRecs(rRes.data);
      setRecsMeta(rRes.meta);
      setAudit(auRes.data);
      setAuditMeta(auRes.meta);
    } catch (e) {
      if ((e as Error).message !== 'unauthorized') {
        setToast({ msg: (e as Error).message, error: true });
      }
    }
  }, [token, appsPage, appsStatus, appsQ, jobsPage, recPage, auditPage, apiFetch]);

  useEffect(() => {
    if (token) loadAll();
  }, [token, loadAll]);

  // Real-time SSE connection coupled to backend event bus
  useEffect(() => {
    if (!token) {
      sseAbortRef.current?.abort();
      setLiveOnline(false);
      setLiveLabel('Offline');
      return;
    }

    let cancelled = false;
    let delay = 1000;

    async function connect() {
      if (cancelled) return;
      const ctrl = new AbortController();
      sseAbortRef.current = ctrl;
      try {
        const res = await fetch('/api/events', {
          headers: { Authorization: 'Bearer ' + token },
          signal: ctrl.signal
        });
        if (!res.ok || !res.body) {
          setLiveOnline(false);
          setLiveLabel('Offline');
          return;
        }
        setLiveOnline(true);
        setLiveLabel('Live');
        delay = 1000;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = buf.indexOf('\n\n')) !== -1) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const dataLines = block
              .split('\n')
              .filter(l => l.startsWith('data:'))
              .map(l => l.slice(5).trim());
            if (!dataLines.length) continue;
            try {
              const evt = JSON.parse(dataLines.join('\n')) as LiveEventItem;
              if (evt.type) {
                setLiveFeed(prev => [evt, ...prev].slice(0, 30));
                if (evt.type === 'send:progress') {
                  const p = evt.payload;
                  setToast({ msg: `Sending ${Number(p.sent) + Number(p.failed)}/${p.total}: ${p.email} (${p.status})` });
                } else if (evt.type === 'send:done') {
                  setToast({ msg: `Send queue finished: ${evt.payload.sent} sent, ${evt.payload.failed} failed` });
                } else if (evt.type === 'draft:progress') {
                  setToast({ msg: `Drafted ${evt.payload.email} (${evt.payload.status})` });
                } else if (evt.type === 'discover:done') {
                  setToast({ msg: `Discovery: ${evt.payload.added} new, ${evt.payload.queued} queued, ${evt.payload.manual} manual` });
                } else if (evt.type === 'reply:detected') {
                  setToast({ msg: `Reply detected — recipient #${evt.payload.recipientId} auto-blocked` });
                }
                if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
                refreshTimerRef.current = setTimeout(() => {
                  loadAll();
                }, 150);
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }

      if (!cancelled) {
        setLiveOnline(false);
        setLiveLabel('Reconnecting…');
        setTimeout(() => {
          delay = Math.min(delay * 2, 10000);
          connect();
        }, delay);
      }
    }

    connect();

    return () => {
      cancelled = true;
      sseAbortRef.current?.abort();
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [token, loadAll]);

  async function runAction(path: string, label: string, key: string, method: 'POST' | 'DELETE' = 'POST', confirmMsg?: string) {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setBusyKey(key);
    setToast({ msg: label });
    try {
      const res = await apiFetch(path, method);
      setToast({ msg: res.message && res.message !== 'OK' ? res.message : JSON.stringify(res.data) });
      await loadAll();
    } catch (e) {
      if ((e as Error).message !== 'unauthorized') {
        setToast({ msg: (e as Error).message, error: true });
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddRecipients(e: FormEvent) {
    e.preventDefault();
    if (!recText.trim()) {
      setToast({ msg: 'Enter at least one recipient line.', error: true });
      return;
    }
    setBusyKey('add-rec');
    try {
      const res = await apiFetch('/recipients', 'POST', { text: recText });
      setRecText('');
      setToast({ msg: res.message });
      await loadAll();
    } catch (err) {
      setToast({ msg: (err as Error).message, error: true });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveEdit(id: number) {
    setBusyKey(`save-${id}`);
    try {
      const res = await apiFetch<{ status: string; error: string | null }>(`/applications/${id}`, 'PATCH', {
        subject: editSub,
        body: editBod
      });
      setToast({ msg: res.message, error: res.data?.status === 'BLOCKED' });
      setEditingId(null);
      await loadAll();
    } catch (err) {
      setToast({ msg: (err as Error).message, error: true });
    } finally {
      setBusyKey(null);
    }
  }

  async function previewPdf(id: number) {
    try {
      const r = await fetch(`/api/applications/${id}/resume`, {
        headers: { Authorization: 'Bearer ' + token }
      });
      if (!r.ok) throw new Error('Resume not available');
      const url = URL.createObjectURL(await r.blob());
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setToast({ msg: (err as Error).message, error: true });
    }
  }

  if (!authReady) return null;
  if (!token) {
    return (
      <AuthGate
        error={authErr}
        onSignIn={tok => {
          sessionStorage.setItem('t', tok);
          setToken(tok);
        }}
      />
    );
  }

  const kpis = stats
    ? [
        ['Sent today', `${stats.sentToday}/${stats.limit}`],
        ['Drafts', stats.byStatus?.DRAFT || 0],
        ['Approved', stats.byStatus?.APPROVED || 0],
        ['Blocked', stats.byStatus?.BLOCKED || 0],
        ['Replies', stats.replies || 0],
        ['Recipients', stats.recipients || 0]
      ]
    : [];

  return (
    <main>
      <header className="topbar">
        <div>
          <div className="title-row">
            <h1>AI Job Agent</h1>
            <span className={`live ${liveOnline ? 'on' : 'off'}`}>
              <span className="dot" />
              <span>{liveLabel}</span>
            </span>
          </div>
          <div className="mut">
            {stats ? (
              <>
                Sent today {stats.sentToday}/{stats.limit} · mode {stats.mode} · Gmail{' '}
                {stats.gmail ? (
                  'connected'
                ) : (
                  <a href={`/auth/google?t=${encodeURIComponent(token)}`}>connect</a>
                )}
              </>
            ) : (
              'Loading…'
            )}
          </div>
        </div>
        <div className="actions">
          <button type="button" className="g" onClick={() => loadAll()}>
            <RefreshCw size={15} /> Refresh
          </button>
          <button
            type="button"
            className="g"
            onClick={() => {
              sessionStorage.removeItem('t');
              setToken('');
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </header>

      {stats?.warnings?.length ? (
        <div className="banner" role="status">
          <ShieldAlert size={16} />
          <span>
            <b>Profile setup incomplete:</b> {stats.warnings.join(' · ')}
          </span>
        </div>
      ) : null}

      {toast ? (
        <div className={`toast ${toast.error ? 'error' : ''}`} role="status" aria-live="polite">
          {toast.msg}
        </div>
      ) : null}

      <section className="kpis" aria-label="Application metrics">
        {kpis.map(([k, v]) => (
          <div className="kpi" key={String(k)}>
            <div className="v">{v}</div>
            <div className="k">{k}</div>
          </div>
        ))}
      </section>

      <nav className="bar" aria-label="Pipeline actions">
        <button type="button" disabled={busyKey === 'discover'} onClick={() => runAction('/discover', 'Discovering jobs…', 'discover')}>
          <Sparkles size={15} /> Find jobs
        </button>
        <button type="button" disabled={busyKey === 'draft'} onClick={() => runAction('/draft', 'Drafting applications…', 'draft')}>
          Draft today&apos;s applications
        </button>
        <button type="button" disabled={busyKey === 'replies'} onClick={() => runAction('/check-replies', 'Checking replies…', 'replies')}>
          Check replies
        </button>
        <button type="button" disabled={busyKey === 'followups'} onClick={() => runAction('/followups', 'Drafting follow-ups…', 'followups')}>
          Draft follow-ups
        </button>
        <button type="button" disabled={busyKey === 'approve-all'} onClick={() => runAction('/applications/approve-all', 'Approving drafts…', 'approve-all')}>
          <Check size={15} /> Approve all drafts
        </button>
        <button
          type="button"
          disabled={busyKey === 'send'}
          onClick={() => runAction('/send', 'Starting send queue…', 'send', 'POST', 'Start sending all APPROVED applications?')}
        >
          <Send size={15} /> Send approved
        </button>
      </nav>

      <details className="card">
        <summary>Add recipients</summary>
        <p className="mut">
          One per line: <code>email, company, role[, 1 for auto-send]</code>
        </p>
        <form onSubmit={handleAddRecipients} className="stack">
          <textarea
            value={recText}
            onChange={e => setRecText(e.target.value)}
            placeholder="hr@acme.com, Acme, MERN Stack Developer"
          />
          <div>
            <button type="submit" disabled={busyKey === 'add-rec'}>
              Save recipients
            </button>
          </div>
        </form>
      </details>

      <details className="card">
        <summary>Recipients ({recsMeta?.total ?? recs.length})</summary>
        {recs.length ? (
          recs.map(x => (
            <div className="row" key={x.id}>
              <b>{x.email}</b>{' '}
              <span className="mut">
                {x.company} · {x.role}
              </span>
              <span className="st">{x.status}</span>
              <span className="st">{x.auto ? 'auto' : 'manual'}</span>
              <div className="actions">
                <button
                  type="button"
                  className="g"
                  onClick={() =>
                    runAction(
                      `/recipients/${x.id}/${x.status === 'blocked' ? 'unblock' : 'block'}`,
                      'Updating recipient…',
                      `rec-st-${x.id}`
                    )
                  }
                >
                  {x.status === 'blocked' ? 'Unblock' : 'Block'}
                </button>
                <button
                  type="button"
                  className="g"
                  onClick={() => runAction(`/recipients/${x.id}/toggle-auto`, 'Toggling auto…', `rec-au-${x.id}`)}
                >
                  Toggle auto
                </button>
                <button
                  type="button"
                  className="g danger"
                  onClick={() =>
                    runAction(
                      `/recipients/${x.id}`,
                      'Deleting recipient…',
                      `rec-del-${x.id}`,
                      'DELETE',
                      'Delete this recipient and their applications?'
                    )
                  }
                >
                  <Trash2 size={14} /> Delete
                </button>
              </div>
            </div>
          ))
        ) : (
          <p className="mut">No recipients yet.</p>
        )}
        <Pager meta={recsMeta} onPage={setRecPage} />
      </details>

      <details className="card">
        <summary>Recent audit log</summary>
        {audit.length ? (
          audit.map(x => (
            <div className="row" key={x.id}>
              <span className="mut">{x.ts}</span> <b>{x.action}</b> {x.detail}
            </div>
          ))
        ) : (
          <p className="mut">No audit entries yet.</p>
        )}
        <Pager meta={auditMeta} onPage={setAuditPage} />
      </details>

      <details className="card">
        <summary>Live activity ({liveFeed.length})</summary>
        {liveFeed.length ? (
          liveFeed.map((x, idx) => (
            <div className="row" key={`${x.id}-${idx}`}>
              <span className="mut">{x.ts}</span> <b>{x.type}</b> {JSON.stringify(x.payload)}
            </div>
          ))
        ) : (
          <p className="mut">Waiting for real-time events…</p>
        )}
      </details>

      <section aria-labelledby="jobsHeading">
        <h2 id="jobsHeading">Jobs to apply manually</h2>
        <p className="mut">No recruiter email found. Open the link, apply, then mark applied.</p>
        {jobs.length ? (
          jobs.map(x => (
            <div className="row" key={x.id}>
              <b>{x.title}</b>{' '}
              <span className="mut">
                {x.company} {x.location} · {x.source} · score {x.score}
              </span>
              <div className="actions">
                <a href={x.url} target="_blank" rel="noopener noreferrer">
                  Open job
                </a>
                <button
                  type="button"
                  className="g"
                  onClick={() => runAction(`/jobs/${x.id}/applied`, 'Marking applied…', `job-${x.id}`)}
                >
                  Mark applied
                </button>
              </div>
            </div>
          ))
        ) : (
          <p className="mut">No manual jobs pending.</p>
        )}
        <Pager meta={jobsMeta} onPage={setJobsPage} />
      </section>

      <section aria-labelledby="appsHeading">
        <div className="section-head">
          <h2 id="appsHeading">Email applications</h2>
          <div className="filters">
            <input
              type="search"
              value={appsQ}
              onChange={e => {
                setAppsQ(e.target.value);
                setAppsPage(1);
              }}
              placeholder="Search email, company, subject…"
              aria-label="Search applications"
            />
            <select
              value={appsStatus}
              onChange={e => {
                setAppsStatus(e.target.value);
                setAppsPage(1);
              }}
              aria-label="Filter by status"
            >
              <option value="ALL">All statuses</option>
              <option value="DRAFT">DRAFT</option>
              <option value="APPROVED">APPROVED</option>
              <option value="SENT">SENT</option>
              <option value="BLOCKED">BLOCKED</option>
              <option value="FAILED">FAILED</option>
              <option value="REJECTED">REJECTED</option>
            </select>
          </div>
        </div>

        {apps.length ? (
          apps.map(x => (
            <div className="row" key={x.id}>
              <b>{x.company || x.email}</b> <span className="mut">{x.email}</span>
              <span className={`st ${x.status}`}>
                {x.status}
                {x.kind === 'followup' ? ' follow-up' : ''}
              </span>
              <div>{x.subject}</div>
              {x.error ? <div className="BLOCKED">{x.error}</div> : null}
              <pre>{x.body}</pre>
              <div className="actions">
                {x.hasResume ? (
                  <button type="button" className="g" onClick={() => previewPdf(x.id)}>
                    <FileText size={14} /> Preview PDF
                  </button>
                ) : null}
                {x.status === 'DRAFT' ? (
                  <button
                    type="button"
                    onClick={() => runAction(`/applications/${x.id}/approve`, 'Approving…', `app-${x.id}`)}
                  >
                    <Check size={14} /> Approve
                  </button>
                ) : null}
                {x.status === 'DRAFT' || x.status === 'BLOCKED' ? (
                  <button
                    type="button"
                    className="g"
                    onClick={() => {
                      if (editingId === x.id) {
                        setEditingId(null);
                      } else {
                        setEditingId(x.id);
                        setEditSub(x.subject);
                        setEditBod(x.body);
                      }
                    }}
                  >
                    <Edit3 size={14} /> Edit
                  </button>
                ) : null}
                {x.status === 'FAILED' ? (
                  <button
                    type="button"
                    onClick={() => runAction(`/applications/${x.id}/retry`, 'Retrying…', `retry-${x.id}`)}
                  >
                    <RotateCcw size={14} /> Retry
                  </button>
                ) : null}
                {['DRAFT', 'APPROVED', 'BLOCKED', 'FAILED'].includes(x.status) ? (
                  <button
                    type="button"
                    className="g danger"
                    onClick={() =>
                      runAction(
                        `/applications/${x.id}/reject`,
                        'Rejecting…',
                        `rej-${x.id}`,
                        'POST',
                        'Reject this application?'
                      )
                    }
                  >
                    <X size={14} /> Reject
                  </button>
                ) : null}
              </div>
              {editingId === x.id ? (
                <div className="editbox">
                  <input type="text" value={editSub} onChange={e => setEditSub(e.target.value)} />
                  <textarea value={editBod} onChange={e => setEditBod(e.target.value)} />
                  <div>
                    <button type="button" disabled={busyKey === `save-${x.id}`} onClick={() => handleSaveEdit(x.id)}>
                      Save &amp; Validate
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ))
        ) : (
          <p className="mut">No matching applications found.</p>
        )}
        <Pager meta={appsMeta} onPage={setAppsPage} />
      </section>
    </main>
  );
}
