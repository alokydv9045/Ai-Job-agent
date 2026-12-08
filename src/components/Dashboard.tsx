'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Activity,
  BarChart3,
  Briefcase,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  History,
  LayoutDashboard,
  ListOrdered,
  Loader2,
  LogOut,
  MailCheck,
  Radio,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  User,
  Users,
  Wand2,
  X
} from 'lucide-react';
import AuthGate from './AuthGate';
import Pager, { type PageMeta } from './Pager';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader } from './ui/card';
import { Badge } from './ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';
import {
  ApplicationListSkeleton,
  AuthSkeleton,
  KpiGridSkeleton,
  RowListSkeleton,
  Skeleton
} from './ui/skeleton';

interface StatsData {
  byStatus: Record<string, number>;
  sentToday: number;
  replies: number;
  recipients: number;
  limit: number;
  mode: string;
  gmail: boolean;
  warnings: string[];
  uploadedResume: { filename: string; size: number; uploadedAt: string } | null;
  sending?: boolean;
  currentSending?: {
    id: number;
    email: string;
    company: string;
    subject: string;
    index: number;
    total: number;
  } | null;
}

interface ApplicationItem {
  id: number;
  kind: string;
  role_type?: string;
  status: string;
  subject: string;
  body: string;
  error: string | null;
  sent_at: string | null;
  replied: number;
  reply_category?: string | null;
  reply_snippet?: string | null;
  matchedSkills?: string[];
  fit_score?: number | null;
  email: string;
  company: string;
  hasResume: boolean;
}

interface AutomationSettingsData {
  mode: 'approval' | 'auto';
  dailyLimit: number;
  sendDelaySec: number;
  followupDays: number;
  followup2Days: number;
  domainCooldownDays: number;
  minScore: number;
  jobCity: string;
  autoHarvested: boolean;
}

interface RecipientItem {
  id: number;
  email: string;
  company: string;
  role: string;
  status: string;
  auto: number;
  sentCount?: number;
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
  matchedSkills?: string[];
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

interface AnalyticsData {
  sentToday: number;
  createdToday: number;
  totalApplications: number;
  totalSent: number;
  totalReplied: number;
  replyRate: number;
  awaitingReply: number;
  totalDrafts: number;
  totalApproved: number;
  totalFailed: number;
  totalBlocked: number;
  byRole: Array<{ role: string; total: number; sent: number; replied: number; pending: number; issues: number }>;
  byReplyCategory: Array<{ category: string; count: number }>;
  last7Days: Array<{ day: string; count: number }>;
}

function statusTone(status: string): 'neutral' | 'success' | 'warning' | 'danger' | 'info' {
  if (status === 'SENT' || status === 'approved') return 'success';
  if (status === 'APPROVED') return 'info';
  if (status === 'BLOCKED' || status === 'FAILED' || status === 'blocked') return 'danger';
  if (status === 'DRAFT') return 'warning';
  return 'neutral';
}

function companyInitials(company?: string, email?: string): string {
  const source = (company || email || 'AI').trim();
  const words = source.split(/[\s@._-]+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

export default function Dashboard() {
  const [token, setToken] = useState('');
  const [authReady, setAuthReady] = useState(false);
  const [authErr, setAuthErr] = useState('');

  const [stats, setStats] = useState<StatsData | null>(null);
  const [apps, setApps] = useState<ApplicationItem[]>([]);
  const [appsMeta, setAppsMeta] = useState<PageMeta | null>(null);
  const [appsPage, setAppsPage] = useState(1);
  const [appsStatus, setAppsStatus] = useState('ALL');
  const [appsKind, setAppsKind] = useState('ALL');
  const [appsRole, setAppsRole] = useState('ALL');
  const [appsReply, setAppsReply] = useState('ALL');
  const [appsQ, setAppsQ] = useState('');
  const [selectedApps, setSelectedApps] = useState<number[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [activeTab, setActiveTab] = useState('my-applications');

  const [recs, setRecs] = useState<RecipientItem[]>([]);
  const [recsMeta, setRecsMeta] = useState<PageMeta | null>(null);
  const [recPage, setRecPage] = useState(1);
  const [recsStatus, setRecsStatus] = useState('ALL');
  const [recsAuto, setRecsAuto] = useState('ALL');
  const [recsHideApplied, setRecsHideApplied] = useState(true);
  const [recsQ, setRecsQ] = useState('');
  const [selectedRecs, setSelectedRecs] = useState<number[]>([]);

  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [jobsMeta, setJobsMeta] = useState<PageMeta | null>(null);
  const [jobsPage, setJobsPage] = useState(1);
  const [jobsStatus, setJobsStatus] = useState('manual');
  const [jobsSource, setJobsSource] = useState('ALL');
  const [jobsQ, setJobsQ] = useState('');
  const [selectedJobs, setSelectedJobs] = useState<number[]>([]);

  const [audit, setAudit] = useState<AuditItem[]>([]);
  const [auditMeta, setAuditMeta] = useState<PageMeta | null>(null);
  const [auditPage, setAuditPage] = useState(1);

  const [liveOnline, setLiveOnline] = useState(false);
  const [liveLabel, setLiveLabel] = useState('Offline');
  const [liveFeed, setLiveFeed] = useState<LiveEventItem[]>([]);

  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [queueLoading, setQueueLoading] = useState(false);
  const [recText, setRecText] = useState('');
  const [smartContent, setSmartContent] = useState('');
  const [smartFile, setSmartFile] = useState<File | null>(null);
  const [smartResult, setSmartResult] = useState<{
    extracted: number;
    made: number;
    blocked: number;
    sentStarted: boolean;
    items: Array<{ id: number; email: string; company: string; role: string; status: string; aiGenerated: boolean }>;
  } | null>(null);

  const [isSendingActive, setIsSendingActive] = useState(false);
  const [sendingNow, setSendingNow] = useState<{
    id: number;
    email: string;
    company: string;
    subject: string;
    index: number;
    total: number;
  } | null>(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [queueData, setQueueData] = useState<{
    sending: boolean;
    current: typeof sendingNow;
    pending: Array<{ id: number; subject: string; kind: string; email: string; company: string }>;
    sentToday: number;
    limit: number;
  } | null>(null);

  const [editingApp, setEditingApp] = useState<ApplicationItem | null>(null);
  const [editSub, setEditSub] = useState('');
  const [editBod, setEditBod] = useState('');
  const [expandedBodies, setExpandedBodies] = useState<Record<number, boolean>>({});

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsForm, setSettingsForm] = useState<AutomationSettingsData>({
    mode: 'approval',
    dailyLimit: 20,
    sendDelaySec: 15,
    followupDays: 7,
    followup2Days: 14,
    domainCooldownDays: 14,
    minScore: 45,
    jobCity: '',
    autoHarvested: false
  });

  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    description: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const sseAbortRef = useRef<AbortController | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const saved = (sessionStorage.getItem('t') || '').trim();
    if (saved && /[^\x21-\x7E]/.test(saved)) {
      sessionStorage.removeItem('t');
      setAuthErr('Saved token contained invalid characters. Please sign in again.');
      setToken('');
    } else {
      setToken(saved);
    }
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
    setDataLoading(true);
    try {
      const appQuery = new URLSearchParams({
        page: String(appsPage),
        limit: '15',
        status: appsStatus,
        kind: appsKind,
        role: appsRole,
        reply: appsReply,
        q: appsQ
      });
      const jobQuery = new URLSearchParams({
        status: jobsStatus,
        source: jobsSource,
        q: jobsQ,
        page: String(jobsPage),
        limit: '10'
      });
      const recQuery = new URLSearchParams({
        status: recsStatus,
        auto: recsAuto,
        hideApplied: recsHideApplied ? '1' : '0',
        q: recsQ,
        page: String(recPage),
        limit: '15'
      });
      const [sRes, aRes, jRes, rRes, auRes, anRes] = await Promise.all([
        apiFetch<StatsData>('/stats'),
        apiFetch<ApplicationItem[]>(`/applications?${appQuery}`),
        apiFetch<JobItem[]>(`/jobs?${jobQuery}`),
        apiFetch<RecipientItem[]>(`/recipients?${recQuery}`),
        apiFetch<AuditItem[]>(`/audit?page=${auditPage}&limit=15`),
        apiFetch<AnalyticsData>('/analytics')
      ]);
      setAuthErr('');
      setStats(sRes.data);
      setIsSendingActive(Boolean(sRes.data.sending));
      setSendingNow(sRes.data.currentSending || null);
      setApps(aRes.data);
      setAppsMeta(aRes.meta);
      setJobs(jRes.data);
      setJobsMeta(jRes.meta);
      setRecs(rRes.data);
      setRecsMeta(rRes.meta);
      setAudit(auRes.data);
      setAuditMeta(auRes.meta);
      setAnalytics(anRes.data);
      setSelectedApps([]);
      setSelectedJobs([]);
      setSelectedRecs([]);
    } catch (e) {
      if ((e as Error).message !== 'unauthorized') {
        setToast({ msg: (e as Error).message, error: true });
      }
    } finally {
      setDataLoading(false);
    }
  }, [
    token,
    appsPage,
    appsStatus,
    appsKind,
    appsRole,
    appsReply,
    appsQ,
    jobsPage,
    jobsStatus,
    jobsSource,
    jobsQ,
    recPage,
    recsStatus,
    recsAuto,
    recsHideApplied,
    recsQ,
    auditPage,
    apiFetch
  ]);

  useEffect(() => {
    if (token) loadAll();
  }, [token, loadAll]);

  // Automatically review Gmail replies every 5 minutes when Gmail is connected
  useEffect(() => {
    if (!token || !stats?.gmail) return;
    const runReplyCheck = () => {
      void apiFetch('/check-replies', 'POST').catch(() => {});
    };
    const timer = setInterval(runReplyCheck, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [token, stats?.gmail, apiFetch]);

  const isAuthed = Boolean(token && stats);
  useEffect(() => {
    if (!isAuthed) {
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
                if (evt.type === 'send:started') {
                  setIsSendingActive(true);
                } else if (evt.type === 'send:sending') {
                  setIsSendingActive(true);
                  setSendingNow(evt.payload as typeof sendingNow);
                } else if (evt.type === 'send:progress') {
                  const p = evt.payload;
                  setToast({ msg: `Sending ${Number(p.sent) + Number(p.failed)}/${p.total}: ${p.email} (${p.status})` });
                } else if (evt.type === 'send:done') {
                  setIsSendingActive(false);
                  setSendingNow(null);
                  setToast({ msg: `Send queue finished: ${evt.payload.sent} sent, ${evt.payload.failed} failed` });
                } else if (evt.type === 'draft:progress') {
                  setToast({ msg: `Drafted ${evt.payload.email} (${evt.payload.status})` });
                } else if (evt.type === 'discover:done') {
                  setToast({ msg: `Discovery: ${evt.payload.added} new, ${evt.payload.queued} queued, ${evt.payload.manual} manual` });
                } else if (evt.type === 'reply:interview') {
                  setToast({
                    msg: `🎉 ${evt.payload.category} reply from ${evt.payload.from || 'Recruiter'}: ${evt.payload.snippet || ''}`
                  });
                } else if (evt.type === 'reply:detected') {
                  setToast({
                    msg: `Reply detected (${evt.payload.category || 'REPLY'}) — recipient #${evt.payload.recipientId} auto-blocked`
                  });
                } else if (evt.type === 'settings:updated') {
                  setToast({ msg: `Settings updated live (mode: ${evt.payload.mode}, limit: ${evt.payload.dailyLimit})` });
                } else if (evt.type === 'profile:updated') {
                  setToast({ msg: 'Profile updated — ready for next draft' });
                } else if (evt.type === 'ai:intake') {
                  setToast({
                    msg: `AI Intake: ${evt.payload.extracted} lead(s) extracted, ${evt.payload.made} drafted`
                  });
                } else if (evt.type === 'automation:done') {
                  setToast({ msg: 'Full daily 8 AM automation cycle finished' });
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
  }, [isAuthed, token, loadAll]);

  async function runAction(
    path: string,
    label: string,
    key: string,
    method: 'POST' | 'DELETE' = 'POST',
    body?: unknown
  ) {
    setBusyKey(key);
    setToast({ msg: label });
    try {
      const res = await apiFetch(path, method, body);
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

  async function handleSmartApply(sendNow: boolean) {
    if (!stats?.uploadedResume) {
      setToast({ msg: 'Upload your PDF resume on Profile Setup before applying.', error: true });
      return;
    }
    if (!smartContent.trim() && !smartFile) {
      setToast({ msg: 'Paste job details or attach a file containing a recruiter email.', error: true });
      return;
    }
    const key = sendNow ? 'smart-send' : 'smart-draft';
    setBusyKey(key);
    setToast({ msg: sendNow ? 'Gemini AI extracting, drafting & sending…' : 'Gemini AI extracting & drafting…' });
    try {
      let json: {
        success: boolean;
        message: string;
        data: {
          extracted: number;
          made: number;
          blocked: number;
          sentStarted: boolean;
          items: Array<{ id: number; email: string; company: string; role: string; status: string; aiGenerated: boolean }>;
        };
      };
      if (smartFile) {
        const form = new FormData();
        form.append('file', smartFile);
        form.append('content', smartContent);
        form.append('autoApprove', String(sendNow));
        form.append('sendNow', String(sendNow));
        const res = await fetch('/api/ai/smart-apply', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token },
          body: form
        });
        json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.message || 'Smart AI apply failed');
      } else {
        const res = await apiFetch<typeof json.data>('/ai/smart-apply', 'POST', {
          content: smartContent,
          autoApprove: sendNow,
          sendNow
        });
        json = { success: true, message: res.message, data: res.data };
      }
      setSmartResult(json.data);
      setSmartContent('');
      setSmartFile(null);
      setToast({ msg: json.message });
      await loadAll();
    } catch (err) {
      setToast({ msg: (err as Error).message, error: true });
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

  async function handleExcelUpload(file: File | null) {
    if (!file) return;
    setBusyKey('import-excel');
    setToast({ msg: `Importing ${file.name}…` });
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/recipients/import-excel', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
        body: form
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Excel import failed');
      setToast({ msg: json.message });
      await loadAll();
    } catch (err) {
      setToast({ msg: (err as Error).message, error: true });
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingApp) return;
    setBusyKey(`save-${editingApp.id}`);
    try {
      const res = await apiFetch<{ status: string; error: string | null }>(`/applications/${editingApp.id}`, 'PATCH', {
        subject: editSub,
        body: editBod
      });
      setToast({ msg: res.message, error: res.data?.status === 'BLOCKED' });
      setEditingApp(null);
      await loadAll();
    } catch (err) {
      setToast({ msg: (err as Error).message, error: true });
    } finally {
      setBusyKey(null);
    }
  }

  async function loadQueue(openModal = false) {
    if (openModal) setQueueOpen(true);
    setQueueLoading(true);
    try {
      const res = await apiFetch<NonNullable<typeof queueData>>('/send/queue');
      setQueueData(res.data);
      setIsSendingActive(Boolean(res.data.sending));
      setSendingNow(res.data.current || null);
    } catch (err) {
      if ((err as Error).message !== 'unauthorized') {
        setToast({ msg: (err as Error).message, error: true });
      }
    } finally {
      setQueueLoading(false);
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

  if (!authReady) return <AuthSkeleton />;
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
        {
          label: 'Sent Today',
          value: stats.sentToday,
          tone: 'text-emerald-700 dark:text-emerald-400'
        },
        { label: 'Drafts', value: stats.byStatus?.DRAFT || 0, tone: 'text-amber-700 dark:text-amber-400' },
        { label: 'Approved', value: stats.byStatus?.APPROVED || 0, tone: 'text-sky-700 dark:text-sky-400' },
        { label: 'Blocked', value: stats.byStatus?.BLOCKED || 0, tone: 'text-rose-700 dark:text-rose-400' },
        { label: 'Replies', value: stats.replies || 0, tone: 'text-slate-900 dark:text-white' },
        { label: 'Recipients', value: stats.recipients || 0, tone: 'text-slate-900 dark:text-white' }
      ]
    : [];

  return (
    <div className="min-h-screen pb-16">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/80 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/80">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight">AI Job Agent</h1>
              <Badge tone={liveOnline ? 'success' : 'neutral'}>
                <Radio className={`h-3 w-3 ${liveOnline ? 'animate-pulse' : ''}`} />
                {liveLabel}
              </Badge>
              <Badge tone="info">Daily 08:00 IST</Badge>
            </div>
            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {stats ? (
                <>
                  Mode <b className="text-slate-700 dark:text-slate-200">{stats.mode}</b> · Resume:{' '}
                  <b className="text-slate-700 dark:text-slate-200">
                    {stats.uploadedResume ? stats.uploadedResume.filename : 'auto-generated'}
                  </b>{' '}
                  · Gmail{' '}
                  {stats.gmail ? (
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">connected</span>
                  ) : (
                    <a
                      href={`/auth/google?t=${encodeURIComponent(token)}`}
                      className="font-semibold text-emerald-700 underline underline-offset-2 dark:text-emerald-400"
                    >
                      connect now
                    </a>
                  )}
                </>
              ) : (
                <Skeleton className="mt-1 h-3.5 w-60" />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-600/30 bg-emerald-50 px-3 text-sm font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/50 dark:text-emerald-300"
            >
              <LayoutDashboard className="h-4 w-4" /> Dashboard
            </Link>
            <Link
              href="/profile"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <User className="h-4 w-4" /> Profile
            </Link>
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                setSettingsOpen(true);
                setSettingsLoading(true);
                try {
                  const res = await apiFetch<AutomationSettingsData>('/settings');
                  if (res.data) setSettingsForm(res.data);
                } catch (e) {
                  setToast({ msg: (e as Error).message, error: true });
                } finally {
                  setSettingsLoading(false);
                }
              }}
            >
              <SlidersHorizontal className="h-4 w-4" /> Settings
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={refreshing}
              onClick={async () => {
                setRefreshing(true);
                try {
                  await loadAll();
                } finally {
                  setRefreshing(false);
                }
              }}
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                sessionStorage.removeItem('t');
                setToken('');
              }}
            >
              <LogOut className="h-4 w-4" /> Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6">
        <AnimatePresence>
          {isSendingActive ? (
            <motion.div
              key="live-sending"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="space-y-2 rounded-xl border border-emerald-300 bg-emerald-50/90 px-4 py-3 text-sm text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-100"
              role="status"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 font-medium">
                  <Loader2 className="h-4 w-4 animate-spin text-emerald-700 dark:text-emerald-400" />
                  <span>
                    {sendingNow
                      ? `Sending ${sendingNow.index}/${sendingNow.total}: ${sendingNow.email}${sendingNow.company ? ` (${sendingNow.company})` : ''} — ${sendingNow.subject}`
                      : 'Sending approved applications via Gmail…'}
                  </span>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => loadQueue(true)}>
                  <ListOrdered className="h-3.5 w-3.5" /> View Queue
                </Button>
              </div>
              {sendingNow ? (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-emerald-200 dark:bg-emerald-900">
                  <div
                    className="h-full bg-emerald-600 transition-all duration-300 dark:bg-emerald-400"
                    style={{ width: `${Math.min(100, Math.round((sendingNow.index / Math.max(1, sendingNow.total)) * 100))}%` }}
                  />
                </div>
              ) : null}
            </motion.div>
          ) : null}

          {stats && !stats.uploadedResume ? (
            <motion.div
              key="resume-required"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-200"
              role="alert"
            >
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  <b>Resume PDF required:</b> Upload your PDF resume before drafting or sending any applications. Once uploaded, it stays saved for every application until you update it.
                </span>
              </div>
              <Link href="/profile" className="font-semibold underline underline-offset-2">
                Upload Resume PDF →
              </Link>
            </motion.div>
          ) : null}

          {stats?.warnings?.length ? (
            <motion.div
              key="profile-warnings"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200"
              role="status"
            >
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  <b>Profile setup incomplete:</b> {stats.warnings.join(' · ')}
                </span>
              </div>
              <Link href="/profile" className="font-semibold underline underline-offset-2">
                Complete Profile →
              </Link>
            </motion.div>
          ) : null}

          {toast ? (
            <motion.div
              key={`toast-${toast.msg}`}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-sm font-medium ${
                toast.error
                  ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-200'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-200'
              }`}
              role="status"
              aria-live="polite"
            >
              <span>{toast.msg}</span>
              <button type="button" onClick={() => setToast(null)} className="ml-3 opacity-70 hover:opacity-100">
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* KPI Cards */}
        {!stats ? (
          <KpiGridSkeleton />
        ) : (
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Application metrics">
            {kpis.map(item => (
              <Card key={item.label} className="transition-shadow hover:shadow-sm">
                <CardContent className="p-4">
                  <div className={`text-2xl font-bold tracking-tight ${item.tone}`}>{item.value}</div>
                  <div className="mt-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {item.label}
                  </div>
                </CardContent>
              </Card>
            ))}
          </section>
        )}

        {/* Pipeline Command Bar */}
        <Card>
          <CardContent className="flex flex-wrap items-center gap-2.5 p-4">
            <Button
              type="button"
              disabled={busyKey === 'automation' || !stats?.uploadedResume}
              onClick={() => runAction('/automation/run', 'Running full 8 AM automation cycle…', 'automation')}
            >
              {busyKey === 'automation' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
              Run Full 8 AM Pipeline
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busyKey === 'discover'}
              onClick={() => runAction('/discover', 'Discovering last 24h jobs & LinkedIn posts…', 'discover')}
            >
              {busyKey === 'discover' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Find 24h Jobs
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busyKey === 'draft' || !stats?.uploadedResume}
              onClick={() => runAction('/draft', 'Drafting applications…', 'draft')}
            >
              {busyKey === 'draft' ? <Loader2 className="h-4 w-4 animate-spin" /> : <MailCheck className="h-4 w-4" />}
              Draft Today&apos;s Applications
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busyKey === 'replies'}
              onClick={() => runAction('/check-replies', 'Checking replies…', 'replies')}
            >
              <Reply className="h-4 w-4" /> Check Replies
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busyKey === 'followups'}
              onClick={() => runAction('/followups', 'Drafting follow-ups…', 'followups')}
            >
              <RotateCcw className="h-4 w-4" /> Draft Follow-ups
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busyKey === 'approve-all'}
              onClick={() => runAction('/applications/approve-all', 'Approving drafts…', 'approve-all')}
            >
              <CheckCheck className="h-4 w-4" /> Approve All Drafts
            </Button>
            <Button
              type="button"
              disabled={busyKey === 'send' || isSendingActive || !stats?.uploadedResume}
              onClick={() =>
                setConfirmDialog({
                  title: 'Send Approved Applications',
                  description: 'This will start sending all APPROVED applications via Gmail.',
                  onConfirm: async () => {
                    setIsSendingActive(true);
                    await runAction('/send', 'Starting send queue…', 'send');
                  }
                })
              }
            >
              {isSendingActive ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {isSendingActive ? 'Sending…' : 'Send Approved'}
            </Button>
            <Button type="button" variant="outline" onClick={() => loadQueue(true)}>
              <ListOrdered className={`h-4 w-4 ${isSendingActive ? 'text-emerald-600 animate-pulse' : ''}`} />
              Queue ({stats?.byStatus?.APPROVED || 0})
            </Button>
          </CardContent>
        </Card>

        {/* Smart AI Content Intake */}
        <Card className="border-emerald-500/25">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Wand2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-semibold">Smart AI Quick Apply (Paste Anything)</h2>
            </div>
            <Badge tone="info">Gemini AI Powered</Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Paste any WhatsApp/LinkedIn post, job description, or attach a file (<code>.pdf</code>, <code>.txt</code>, <code>.md</code>, <code>.csv</code>, <code>.xlsx</code>). Gemini AI extracts the email, company, role, and requirements, attaches your saved resume, and writes a tailored application email.
            </p>
            <textarea
              rows={4}
              value={smartContent}
              onChange={e => setSmartContent(e.target.value)}
              placeholder="Example: Hiring MERN Stack Developer at Acme Tech (Noida), 1-2 yrs exp, React, Node.js, MongoDB. Send CV to hr@acmetech.com"
            />
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800">
                <Upload className="h-3.5 w-3.5" />
                <span>Attach Job File (.pdf / .txt / .csv / .xlsx)</span>
                <input
                  type="file"
                  accept=".pdf,.txt,.md,.csv,.xlsx"
                  hidden
                  onChange={e => {
                    const f = e.target.files?.[0] || null;
                    setSmartFile(f);
                    e.target.value = '';
                  }}
                />
              </label>
              {smartFile ? (
                <Badge tone="info">
                  {smartFile.name}
                  <button type="button" onClick={() => setSmartFile(null)} className="ml-1 hover:text-rose-500 cursor-pointer">
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ) : null}
              <Button
                type="button"
                disabled={busyKey === 'smart-draft' || busyKey === 'smart-send' || !stats?.uploadedResume}
                onClick={() => handleSmartApply(false)}
              >
                {busyKey === 'smart-draft' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
                AI Extract &amp; Draft
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={busyKey === 'smart-draft' || busyKey === 'smart-send' || !stats?.uploadedResume}
                onClick={() =>
                  setConfirmDialog({
                    title: 'AI Extract, Draft & Send Now',
                    description:
                      'Gemini AI will extract the lead(s), attach your saved resume, generate tailored emails, and send them via Gmail immediately.',
                    onConfirm: () => handleSmartApply(true)
                  })
                }
              >
                {busyKey === 'smart-send' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                AI Extract, Draft &amp; Send
              </Button>
            </div>
            {busyKey === 'smart-draft' || busyKey === 'smart-send' ? (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                <Skeleton className="h-3.5 w-44" />
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ) : smartResult?.items?.length ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
                <div className="mb-1.5 font-semibold text-slate-700 dark:text-slate-200">
                  Processed {smartResult.items.length} lead(s):
                </div>
                <div className="space-y-1">
                  {smartResult.items.map(it => (
                    <div key={it.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{it.email}</span>
                      <span className="text-slate-500">
                        {it.company || 'Company'} · {it.role}
                      </span>
                      <Badge tone={statusTone(it.status)}>{it.status}</Badge>
                      {it.aiGenerated ? <Badge tone="info">Gemini AI</Badge> : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {/* Main Tabbed Workspace */}
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="jobs">
              <Briefcase className="h-4 w-4" /> Manual Jobs ({jobsMeta?.total ?? jobs.length})
            </TabsTrigger>
            <TabsTrigger value="recipients">
              <Users className="h-4 w-4" /> Recipients ({recsMeta?.total ?? recs.length})
            </TabsTrigger>
            <TabsTrigger value="import">
              <FileSpreadsheet className="h-4 w-4" /> Import Excel / CSV
            </TabsTrigger>
            <TabsTrigger value="activity">
              <Activity className="h-4 w-4" /> Live &amp; Audit
            </TabsTrigger>
            <TabsTrigger value="analytics">
              <BarChart3 className="h-4 w-4" /> Analytics
            </TabsTrigger>
            <TabsTrigger value="my-applications">
              <CheckCheck className="h-4 w-4" /> My Applications ({appsMeta?.total ?? apps.length})
            </TabsTrigger>
          </TabsList>

          {/* My Applications Tab (Unified Drafts, Approved, Sent, Replies) */}
          <TabsContent value="my-applications">
            <Card>
              <CardHeader className="gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-base font-semibold">My Applications</h2>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={apps.length > 0 && selectedApps.length === apps.length}
                      onChange={e => setSelectedApps(e.target.checked ? apps.map(a => a.id) : [])}
                    />
                    Select all
                  </label>
                  {selectedApps.length > 0 ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() =>
                        setConfirmDialog({
                          title: 'Delete Selected Applications',
                          description: `Permanently delete ${selectedApps.length} selected application(s)?`,
                          onConfirm: () =>
                            runAction(
                              '/applications/bulk-delete',
                              'Deleting selected applications…',
                              'bulk-del-apps',
                              'POST',
                              { ids: selectedApps }
                            )
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete Selected ({selectedApps.length})
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={() =>
                      setConfirmDialog({
                        title: 'Discard All Drafts',
                        description: 'Delete all DRAFT and BLOCKED applications? Sent and Approved applications are kept.',
                        onConfirm: () =>
                          runAction('/applications/discard-all', 'Discarding all drafts…', 'discard-all-apps')
                      })
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Discard All Drafts
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-auto sm:min-w-[220px]">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="search"
                      className="pl-9"
                      value={appsQ}
                      onChange={e => {
                        setAppsQ(e.target.value);
                        setAppsPage(1);
                      }}
                      placeholder="Search email, company, subject…"
                      aria-label="Search applications"
                    />
                  </div>
                  <select
                    className="w-full sm:w-auto sm:min-w-[140px]"
                    value={appsStatus}
                    onChange={e => {
                      setAppsStatus(e.target.value);
                      setAppsPage(1);
                    }}
                    aria-label="Filter by status"
                  >
                    <option value="ALL">All statuses</option>
                    <option value="SENT">SENT</option>
                    <option value="PENDING">Pending (Draft/Approved/Blocked)</option>
                    <option value="DRAFT">DRAFT</option>
                    <option value="APPROVED">APPROVED</option>
                    <option value="BLOCKED">BLOCKED</option>
                    <option value="FAILED">FAILED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                  <select
                    className="w-full sm:w-auto sm:min-w-[120px]"
                    value={appsKind}
                    onChange={e => {
                      setAppsKind(e.target.value);
                      setAppsPage(1);
                    }}
                    aria-label="Filter by kind"
                  >
                    <option value="ALL">All types</option>
                    <option value="apply">Initial apply</option>
                    <option value="followup">Follow-up</option>
                  </select>
                  <select
                    className="w-full sm:w-auto sm:min-w-[130px]"
                    value={appsRole}
                    onChange={e => {
                      setAppsRole(e.target.value);
                      setAppsPage(1);
                    }}
                    aria-label="Filter by role"
                  >
                    <option value="ALL">All roles</option>
                    {(analytics?.byRole || []).map(r => (
                      <option key={r.role} value={r.role}>
                        {r.role} ({r.total})
                      </option>
                    ))}
                  </select>
                  <select
                    className="w-full sm:w-auto sm:min-w-[140px]"
                    value={appsReply}
                    onChange={e => {
                      setAppsReply(e.target.value);
                      setAppsPage(1);
                    }}
                    aria-label="Filter by reply"
                  >
                    <option value="ALL">All replies</option>
                    <option value="replied">Replied only</option>
                    <option value="unreplied">Waiting for reply</option>
                    <option value="INTERVIEW">INTERVIEW</option>
                    <option value="ASSESSMENT">ASSESSMENT</option>
                    <option value="INFO_REQUESTED">INFO_REQUESTED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                  {(appsQ || appsStatus !== 'ALL' || appsKind !== 'ALL' || appsRole !== 'ALL' || appsReply !== 'ALL') ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setAppsQ('');
                        setAppsStatus('ALL');
                        setAppsKind('ALL');
                        setAppsRole('ALL');
                        setAppsReply('ALL');
                        setAppsPage(1);
                      }}
                    >
                      Clear
                    </Button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {dataLoading ? (
                  <ApplicationListSkeleton count={3} />
                ) : apps.length ? (
                  <div className="space-y-4 p-4 sm:p-5">
                    {apps.map(x => {
                      const isExpanded = Boolean(expandedBodies[x.id]);
                      const isLong = x.body.length > 280;
                      return (
                        <div
                          key={x.id}
                          className="group space-y-3.5 rounded-xl border border-slate-200/80 bg-white/80 p-4 shadow-sm transition-all hover:border-emerald-500/40 hover:shadow-md sm:p-5 dark:border-slate-800/90 dark:bg-slate-950/60 dark:hover:border-emerald-500/35"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="flex items-center gap-3">
                              <input
                                type="checkbox"
                                aria-label={`Select application ${x.id}`}
                                checked={selectedApps.includes(x.id)}
                                onChange={e =>
                                  setSelectedApps(prev =>
                                    e.target.checked ? [...prev, x.id] : prev.filter(id => id !== x.id)
                                  )
                                }
                              />
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-500/20 bg-gradient-to-br from-emerald-500/15 to-sky-500/15 text-xs font-bold tracking-wide text-emerald-700 dark:text-emerald-300">
                                {companyInitials(x.company, x.email)}
                              </div>
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-slate-900 dark:text-white">
                                    {x.company || x.email}
                                  </span>
                                  <Badge tone={statusTone(x.status)}>
                                    {x.status}
                                    {x.kind === 'followup' ? ' follow-up' : ''}
                                  </Badge>
                                  {x.replied ? (
                                    <Badge
                                      tone={
                                        x.reply_category === 'INTERVIEW'
                                          ? 'success'
                                          : x.reply_category === 'ASSESSMENT'
                                            ? 'info'
                                            : x.reply_category === 'REJECTED' || x.reply_category === 'OPT_OUT'
                                              ? 'danger'
                                              : 'warning'
                                      }
                                    >
                                      {x.reply_category || 'Replied'}
                                    </Badge>
                                  ) : x.status === 'SENT' ? (
                                    <Badge tone="neutral">Waiting reply</Badge>
                                  ) : null}
                                  {typeof x.fit_score === 'number' ? (
                                    <Badge tone={x.fit_score >= 70 ? 'success' : x.fit_score >= 45 ? 'info' : 'neutral'}>
                                      Fit {x.fit_score}%
                                    </Badge>
                                  ) : null}
                                </div>
                                <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{x.email}</div>
                              </div>
                            </div>
                            {x.sent_at ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 bg-slate-100/80 px-2.5 py-1 font-mono text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                                <Clock className="h-3 w-3" /> {x.sent_at}
                              </span>
                            ) : null}
                          </div>
                          {x.reply_snippet ? (
                            <div className="rounded-xl border border-sky-200/80 bg-sky-50/70 px-3.5 py-2.5 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
                              <span className="font-semibold">Reply summary:</span> {x.reply_snippet}
                            </div>
                          ) : null}
                          {x.matchedSkills && x.matchedSkills.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {x.matchedSkills.slice(0, 6).map(sk => (
                                <span
                                  key={sk}
                                  className="rounded-md border border-emerald-200/70 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                                >
                                  {sk}
                                </span>
                              ))}
                            </div>
                          ) : null}
                          <div className="text-[15px] font-semibold tracking-tight text-slate-800 dark:text-slate-100">
                            {x.subject}
                          </div>
                          {x.error ? (
                            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300">
                              {x.error}
                            </div>
                          ) : null}
                          <div className="rounded-xl border border-slate-200/70 bg-slate-50/70 p-4 dark:border-slate-800/80 dark:bg-slate-900/50">
                            <p
                              className={`break-words whitespace-pre-wrap font-sans text-[13px] leading-6 text-slate-600 dark:text-slate-300 ${
                                !isExpanded && isLong ? 'line-clamp-4' : ''
                              }`}
                            >
                              {x.body}
                            </p>
                            {isLong ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedBodies(prev => ({ ...prev, [x.id]: !prev[x.id] }))
                                }
                                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-600 dark:text-emerald-400 dark:hover:text-emerald-300"
                              >
                                {isExpanded ? (
                                  <>
                                    <ChevronUp className="h-3.5 w-3.5" /> Show less
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="h-3.5 w-3.5" /> Read full email
                                  </>
                                )}
                              </button>
                            ) : null}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {x.hasResume ? (
                              <Button type="button" variant="outline" size="sm" onClick={() => previewPdf(x.id)}>
                                <FileText className="h-3.5 w-3.5" /> Preview PDF
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                navigator.clipboard?.writeText(`Subject: ${x.subject}\n\n${x.body}`);
                                setToast({ msg: 'Email copied to clipboard' });
                              }}
                            >
                              <Copy className="h-3.5 w-3.5" /> Copy
                            </Button>
                        {x.status === 'DRAFT' ? (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => runAction(`/applications/${x.id}/approve`, 'Approving…', `app-${x.id}`)}
                          >
                            <Check className="h-3.5 w-3.5" /> Approve
                          </Button>
                        ) : null}
                        {x.status === 'DRAFT' || x.status === 'BLOCKED' || x.status === 'APPROVED' ? (
                          <>
                            {x.status !== 'APPROVED' ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={busyKey === `ai-${x.id}`}
                                onClick={() =>
                                  runAction(`/applications/${x.id}/ai-draft`, 'Regenerating with Gemini AI…', `ai-${x.id}`)
                                }
                              >
                                <Wand2 className="h-3.5 w-3.5" /> AI Regenerate
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setEditingApp(x);
                                setEditSub(x.subject);
                                setEditBod(x.body);
                              }}
                            >
                              <Edit3 className="h-3.5 w-3.5" /> Edit
                            </Button>
                          </>
                        ) : null}
                        {x.status === 'FAILED' ? (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => runAction(`/applications/${x.id}/retry`, 'Retrying…', `retry-${x.id}`)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Retry
                          </Button>
                        ) : null}
                        {['DRAFT', 'APPROVED', 'BLOCKED', 'FAILED'].includes(x.status) ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setConfirmDialog({
                                title: 'Reject Application',
                                description: `Reject application to ${x.email}?`,
                                onConfirm: () => runAction(`/applications/${x.id}/reject`, 'Rejecting…', `rej-${x.id}`)
                              })
                            }
                          >
                            <X className="h-3.5 w-3.5" /> Reject
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() =>
                            setConfirmDialog({
                              title: 'Delete Application',
                              description: `Permanently delete application to ${x.email}?`,
                              onConfirm: () =>
                                runAction(`/applications/${x.id}`, 'Deleting…', `del-app-${x.id}`, 'DELETE')
                            })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Delete
                        </Button>
                      </div>
                    </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No matching applications found. Adjust your filters or draft new applications.
                  </div>
                )}
              </CardContent>
              <div className="px-5 pb-4">
                <Pager meta={appsMeta} onPage={setAppsPage} />
              </div>
            </Card>
          </TabsContent>

          {/* Manual Jobs Tab */}
          <TabsContent value="jobs">
            <Card>
              <CardHeader className="gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div>
                    <h2 className="text-base font-semibold">Discovered Jobs</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Filter by source, status, or keyword; open links or bulk-delete.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={jobs.length > 0 && selectedJobs.length === jobs.length}
                      onChange={e => setSelectedJobs(e.target.checked ? jobs.map(j => j.id) : [])}
                    />
                    Select all
                  </label>
                  {selectedJobs.length > 0 ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() =>
                        setConfirmDialog({
                          title: 'Delete Selected Jobs',
                          description: `Delete ${selectedJobs.length} selected job(s)?`,
                          onConfirm: () =>
                            runAction('/jobs/bulk-delete', 'Deleting selected jobs…', 'bulk-del-jobs', 'POST', {
                              ids: selectedJobs
                            })
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete Selected ({selectedJobs.length})
                    </Button>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-auto sm:min-w-[200px]">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="search"
                      className="pl-9"
                      value={jobsQ}
                      onChange={e => {
                        setJobsQ(e.target.value);
                        setJobsPage(1);
                      }}
                      placeholder="Search title, company, city…"
                      aria-label="Search jobs"
                    />
                  </div>
                  <select
                    className="w-full sm:w-auto sm:min-w-[120px]"
                    value={jobsStatus}
                    onChange={e => {
                      setJobsStatus(e.target.value);
                      setJobsPage(1);
                    }}
                    aria-label="Filter jobs by status"
                  >
                    <option value="manual">Manual</option>
                    <option value="queued">Queued</option>
                    <option value="applied">Applied</option>
                    <option value="skipped">Skipped</option>
                    <option value="all">All</option>
                  </select>
                  <select
                    className="w-full sm:w-auto sm:min-w-[135px]"
                    value={jobsSource}
                    onChange={e => {
                      setJobsSource(e.target.value);
                      setJobsPage(1);
                    }}
                    aria-label="Filter jobs by source"
                  >
                    <option value="ALL">All sources</option>
                    <option value="remotive">Remotive</option>
                    <option value="remoteok">RemoteOK (24h)</option>
                    <option value="himalayas">Himalayas (24h)</option>
                    <option value="arbeitnow">Arbeitnow</option>
                    <option value="adzuna">Adzuna</option>
                    <option value="linkedin-post-24h">LinkedIn 24h Posts</option>
                    <option value="linkedin-alert">LinkedIn Alert</option>
                    <option value="indeed-alert">Indeed Alert</option>
                    <option value="glassdoor-alert">Glassdoor Alert</option>
                  </select>
                  {(jobsQ || jobsStatus !== 'manual' || jobsSource !== 'ALL') ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setJobsQ('');
                        setJobsStatus('manual');
                        setJobsSource('ALL');
                        setJobsPage(1);
                      }}
                    >
                      Clear
                    </Button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="divide-y divide-slate-100 p-0 dark:divide-slate-800">
                {dataLoading ? (
                  <RowListSkeleton count={4} />
                ) : jobs.length ? (
                  jobs.map(x => (
                    <div key={x.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          className="mt-1"
                          aria-label={`Select job ${x.id}`}
                          checked={selectedJobs.includes(x.id)}
                          onChange={e =>
                            setSelectedJobs(prev =>
                              e.target.checked ? [...prev, x.id] : prev.filter(id => id !== x.id)
                            )
                          }
                        />
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-900 dark:text-white">{x.title}</span>
                            <Badge tone="neutral">{x.status}</Badge>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {x.company} {x.location} · {x.source} · score {x.score}
                          </div>
                          {x.matchedSkills && x.matchedSkills.length > 0 ? (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {x.matchedSkills.slice(0, 5).map(sk => (
                                <span
                                  key={sk}
                                  className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                                >
                                  {sk}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <a
                          href={x.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                        >
                          Open Job <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                        {x.status !== 'applied' ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => runAction(`/jobs/${x.id}/applied`, 'Marking applied…', `job-${x.id}`)}
                          >
                            <Check className="h-3.5 w-3.5" /> Mark Applied
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No matching jobs found.
                  </div>
                )}
              </CardContent>
              <div className="px-5 pb-4">
                <Pager meta={jobsMeta} onPage={setJobsPage} />
              </div>
            </Card>
          </TabsContent>

          {/* Recipients Tab */}
          <TabsContent value="recipients">
            <Card>
              <CardHeader className="gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-base font-semibold">Recipients</h2>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={recs.length > 0 && selectedRecs.length === recs.length}
                      onChange={e => setSelectedRecs(e.target.checked ? recs.map(r => r.id) : [])}
                    />
                    Select all
                  </label>
                  {selectedRecs.length > 0 ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() =>
                        setConfirmDialog({
                          title: 'Delete Selected Recipients',
                          description: `Delete ${selectedRecs.length} selected recipient(s) and their applications?`,
                          onConfirm: () =>
                            runAction('/recipients/bulk-delete', 'Deleting selected recipients…', 'bulk-del-recs', 'POST', {
                              ids: selectedRecs
                            })
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete Selected ({selectedRecs.length})
                    </Button>
                  ) : null}
                  {recs.length > 0 ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() =>
                        setConfirmDialog({
                          title: 'Delete All Recipients',
                          description: 'Permanently delete ALL recipients and their applications?',
                          onConfirm: () =>
                            runAction('/recipients', 'Clearing all recipients…', 'clear-recs', 'DELETE')
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete All
                    </Button>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-auto sm:min-w-[200px]">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="search"
                      className="pl-9"
                      value={recsQ}
                      onChange={e => {
                        setRecsQ(e.target.value);
                        setRecPage(1);
                      }}
                      placeholder="Search email, company, role…"
                      aria-label="Search recipients"
                    />
                  </div>
                  <select
                    className="w-full sm:w-auto sm:min-w-[125px]"
                    value={recsStatus}
                    onChange={e => {
                      setRecsStatus(e.target.value);
                      setRecPage(1);
                    }}
                    aria-label="Filter recipients by status"
                  >
                    <option value="ALL">All statuses</option>
                    <option value="approved">Approved</option>
                    <option value="blocked">Blocked</option>
                  </select>
                  <select
                    className="w-full sm:w-auto sm:min-w-[120px]"
                    value={recsAuto}
                    onChange={e => {
                      setRecsAuto(e.target.value);
                      setRecPage(1);
                    }}
                    aria-label="Filter recipients by mode"
                  >
                    <option value="ALL">All modes</option>
                    <option value="1">Auto-send</option>
                    <option value="0">Manual</option>
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={recsHideApplied}
                      onChange={e => {
                        setRecsHideApplied(e.target.checked);
                        setRecPage(1);
                      }}
                    />
                    Hide applied
                  </label>
                  {(recsQ || recsStatus !== 'ALL' || recsAuto !== 'ALL' || !recsHideApplied) ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRecsQ('');
                        setRecsStatus('ALL');
                        setRecsAuto('ALL');
                        setRecsHideApplied(true);
                        setRecPage(1);
                      }}
                    >
                      Clear
                    </Button>
                  ) : null}
                </div>
              </CardHeader>
              <CardContent className="divide-y divide-slate-100 p-0 dark:divide-slate-800">
                {dataLoading ? (
                  <RowListSkeleton count={5} />
                ) : recs.length ? (
                  recs.map(x => (
                    <div key={x.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          className="mt-1"
                          aria-label={`Select recipient ${x.email}`}
                          checked={selectedRecs.includes(x.id)}
                          onChange={e =>
                            setSelectedRecs(prev =>
                              e.target.checked ? [...prev, x.id] : prev.filter(id => id !== x.id)
                            )
                          }
                        />
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-900 dark:text-white">{x.email}</span>
                            <Badge tone={statusTone(x.status)}>{x.status}</Badge>
                            <Badge tone={x.auto ? 'info' : 'neutral'}>{x.auto ? 'auto' : 'manual'}</Badge>
                            {x.sentCount ? <Badge tone="success">applied</Badge> : null}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {x.company} · {x.role}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            runAction(
                              `/recipients/${x.id}/${x.status === 'blocked' ? 'unblock' : 'block'}`,
                              'Updating recipient…',
                              `rec-st-${x.id}`
                            )
                          }
                        >
                          {x.status === 'blocked' ? 'Unblock' : 'Block'}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => runAction(`/recipients/${x.id}/toggle-auto`, 'Toggling auto…', `rec-au-${x.id}`)}
                        >
                          Toggle Auto
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() =>
                            setConfirmDialog({
                              title: 'Delete Recipient',
                              description: `Delete ${x.email} and all their applications?`,
                              onConfirm: () =>
                                runAction(`/recipients/${x.id}`, 'Deleting recipient…', `rec-del-${x.id}`, 'DELETE')
                            })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Delete
                        </Button>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">No matching recipients.</div>
                )}
              </CardContent>
              <div className="px-5 pb-4">
                <Pager meta={recsMeta} onPage={setRecPage} />
              </div>
            </Card>
          </TabsContent>

          {/* Import Excel / CSV Tab */}
          <TabsContent value="import">
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <h2 className="text-base font-semibold">Import Excel / CSV File</h2>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Upload an <code>.xlsx</code> or <code>.csv</code> file with columns:{' '}
                    <code>email, company, role, jd, auto</code>.
                  </p>
                  <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/70 p-8 text-center transition hover:border-emerald-500 hover:bg-emerald-50/40 dark:border-slate-700 dark:bg-slate-900/50 dark:hover:border-emerald-500">
                    <Upload className="h-7 w-7 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-sm font-medium">
                      {busyKey === 'import-excel' ? 'Importing spreadsheet…' : 'Click to upload .xlsx or .csv'}
                    </span>
                    <input
                      type="file"
                      accept=".xlsx,.csv"
                      hidden
                      disabled={busyKey === 'import-excel'}
                      onChange={e => {
                        const f = e.target.files?.[0] || null;
                        void handleExcelUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <h2 className="text-base font-semibold">Paste Recipients</h2>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleAddRecipients} className="space-y-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      One per line: <code>email, company, role[, 1 for auto-send]</code>
                    </p>
                    <textarea
                      rows={5}
                      value={recText}
                      onChange={e => setRecText(e.target.value)}
                      placeholder="hr@acme.com, Acme, MERN Stack Developer"
                    />
                    <Button type="submit" disabled={busyKey === 'add-rec'}>
                      Save Recipients
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* Live Activity & Audit Tab */}
          <TabsContent value="activity">
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <h2 className="text-base font-semibold">Live SSE Stream ({liveFeed.length})</h2>
                  </div>
                </CardHeader>
                <CardContent className="max-h-96 divide-y divide-slate-100 overflow-auto p-0 dark:divide-slate-800">
                  {liveFeed.length ? (
                    liveFeed.map((x, idx) => (
                      <div key={`${x.id}-${idx}`} className="break-words p-3 text-xs">
                        <span className="font-mono text-slate-400">{x.ts}</span>{' '}
                        <b className="text-emerald-700 dark:text-emerald-400">{x.type}</b>{' '}
                        <span className="break-all text-slate-600 dark:text-slate-300">{JSON.stringify(x.payload)}</span>
                      </div>
                    ))
                  ) : (
                    <div className="p-6 text-center text-xs text-slate-500">Waiting for real-time events…</div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-slate-500" />
                    <h2 className="text-base font-semibold">Audit Log</h2>
                  </div>
                </CardHeader>
                <CardContent className="max-h-96 divide-y divide-slate-100 overflow-auto p-0 dark:divide-slate-800">
                  {dataLoading ? (
                    <RowListSkeleton count={4} />
                  ) : audit.length ? (
                    audit.map(x => (
                      <div key={x.id} className="break-words p-3 text-xs">
                        <span className="font-mono text-slate-400">{x.ts}</span> <b>{x.action}</b>{' '}
                        <span className="break-words text-slate-600 dark:text-slate-300">{x.detail}</span>
                      </div>
                    ))
                  ) : (
                    <div className="p-6 text-center text-xs text-slate-500">No audit entries yet.</div>
                  )}
                </CardContent>
                <div className="px-4 pb-3">
                  <Pager meta={auditMeta} onPage={setAuditPage} />
                </div>
              </Card>
            </div>
          </TabsContent>
          {/* Analytics Tab */}
          <TabsContent value="analytics" className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Card>
                <CardContent className="p-4">
                  <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400">
                    {analytics?.sentToday ?? 0}
                  </div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Sent Today ({analytics?.createdToday ?? 0} created)
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="text-2xl font-bold text-slate-900 dark:text-white">
                    {analytics?.totalSent ?? 0}
                  </div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Total Sent ({analytics?.totalApplications ?? 0} total)
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="text-2xl font-bold text-sky-700 dark:text-sky-400">
                    {analytics?.totalReplied ?? 0} ({analytics?.replyRate ?? 0}%)
                  </div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Replies Received
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="text-2xl font-bold text-amber-700 dark:text-amber-400">
                    {analytics?.awaitingReply ?? 0}
                  </div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Waiting for Reply
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <h2 className="text-base font-semibold">Role-Wise Breakdown (Click to Filter)</h2>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {analytics?.byRole?.length ? (
                    analytics.byRole.map(r => (
                      <button
                        key={r.role}
                        type="button"
                        onClick={() => {
                          setAppsRole(r.role);
                          setAppsPage(1);
                          setActiveTab('my-applications');
                        }}
                        className="flex w-full items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-left text-xs transition hover:border-emerald-500/50 dark:border-slate-800 dark:bg-slate-900/50"
                      >
                        <div>
                          <span className="font-semibold capitalize text-slate-900 dark:text-white">{r.role}</span>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            Sent {r.sent} · Replied {r.replied} · Pending {r.pending}
                          </div>
                        </div>
                        <Badge tone="info">{r.total} total</Badge>
                      </button>
                    ))
                  ) : (
                    <div className="text-xs text-slate-500">No role data yet.</div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <h2 className="text-base font-semibold">Reply Outcomes &amp; Last 7 Days</h2>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex flex-wrap gap-2">
                    {analytics?.byReplyCategory?.length ? (
                      analytics.byReplyCategory.map(c => (
                        <Badge
                          key={c.category}
                          tone={
                            c.category === 'INTERVIEW'
                              ? 'success'
                              : c.category === 'ASSESSMENT'
                                ? 'info'
                                : c.category === 'REJECTED' || c.category === 'OPT_OUT'
                                  ? 'danger'
                                  : 'warning'
                          }
                        >
                          {c.category}: {c.count}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-xs text-slate-500">No replies classified yet.</span>
                    )}
                  </div>
                  <div className="space-y-1.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">Last 7 Days Sent</div>
                    {analytics?.last7Days?.length ? (
                      analytics.last7Days.map(d => (
                        <div key={d.day} className="flex items-center justify-between text-xs">
                          <span className="font-mono text-slate-500">{d.day}</span>
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">{d.count} sent</span>
                        </div>
                      ))
                    ) : (
                      <div className="text-xs text-slate-500">No emails sent in the last 7 days.</div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </main>

      {/* Send Queue Modal */}
      <Dialog open={queueOpen} onOpenChange={setQueueOpen}>
        <DialogContent>
          <div className="flex items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle>Live Send Queue</DialogTitle>
              <DialogDescription>
                Sent today: {queueData?.sentToday ?? stats?.sentToday ?? 0}
                {(queueData?.limit ?? stats?.limit ?? 0) > 0 ? `/${queueData?.limit ?? stats?.limit}` : ' · No daily limit'}
              </DialogDescription>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => loadQueue(false)}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </div>

          <div className="mt-4 space-y-4 max-h-[65vh] overflow-y-auto">
            {queueData?.current || sendingNow ? (
              <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 dark:border-emerald-800/60 dark:bg-emerald-950/50">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Currently Sending (
                  {(queueData?.current || sendingNow)!.index}/{(queueData?.current || sendingNow)!.total})
                </div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-white">
                  {(queueData?.current || sendingNow)!.email}
                  {(queueData?.current || sendingNow)!.company
                    ? ` · ${(queueData?.current || sendingNow)!.company}`
                    : ''}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  {(queueData?.current || sendingNow)!.subject}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950">
                No email is actively sending right now.
              </div>
            )}

            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Waiting in Queue ({queueData?.pending?.length ?? 0})
              </div>
              {queueLoading && !queueData ? (
                <RowListSkeleton count={3} />
              ) : queueData?.pending?.length ? (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {queueData.pending.map((item, idx) => (
                    <div key={item.id} className="flex items-center justify-between gap-2 p-3 text-xs">
                      <div>
                        <span className="mr-2 font-mono text-slate-400">#{idx + 1}</span>
                        <b className="text-slate-900 dark:text-white">{item.email}</b>
                        {item.company ? <span className="text-slate-500"> · {item.company}</span> : null}
                        <div className="mt-0.5 text-slate-600 dark:text-slate-400">{item.subject}</div>
                      </div>
                      <Badge tone={queueData.current?.id === item.id ? 'success' : 'info'}>
                        {queueData.current?.id === item.id ? 'sending' : 'queued'}
                      </Badge>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500">No approved applications waiting in queue.</p>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Draft Modal */}
      <Dialog open={Boolean(editingApp)} onOpenChange={open => !open && setEditingApp(null)}>
        <DialogContent>
          <DialogTitle>Edit Application Draft</DialogTitle>
          <DialogDescription>
            Changes are automatically validated against your verified skills and degree rules.
          </DialogDescription>
          <form onSubmit={handleSaveEdit} className="mt-4 space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">Subject</label>
              <input type="text" value={editSub} onChange={e => setEditSub(e.target.value)} required />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">Email Body</label>
              <textarea rows={10} value={editBod} onChange={e => setEditBod(e.target.value)} required />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setEditingApp(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={Boolean(editingApp && busyKey === `save-${editingApp.id}`)}>
                Save &amp; Validate
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Runtime Automation Settings Modal */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-lg">
          <DialogTitle>Automation Settings Studio</DialogTitle>
          <DialogDescription>
            Tune live pipeline limits, delays, follow-up cadence, and job filters without restarting the server.
          </DialogDescription>
          {settingsLoading ? (
            <div className="mt-4 space-y-3">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : (
            <form
              className="mt-4 space-y-3"
              onSubmit={async e => {
                e.preventDefault();
                setSettingsSaving(true);
                try {
                  const res = await apiFetch<AutomationSettingsData>('/settings', 'PUT', settingsForm);
                  if (res.data) setSettingsForm(res.data);
                  setSettingsOpen(false);
                  await loadAll();
                } catch (err) {
                  setToast({ msg: (err as Error).message, error: true });
                } finally {
                  setSettingsSaving(false);
                }
              }}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">Mode</label>
                  <select
                    value={settingsForm.mode}
                    onChange={e =>
                      setSettingsForm(f => ({ ...f, mode: e.target.value === 'auto' ? 'auto' : 'approval' }))
                    }
                  >
                    <option value="approval">approval (Manual review)</option>
                    <option value="auto">auto (Autonomous send)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                    Daily Limit (0 = Unlimited)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    value={settingsForm.dailyLimit}
                    onChange={e => setSettingsForm(f => ({ ...f, dailyLimit: Math.max(0, Number(e.target.value) || 0) }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                    Send Delay (sec)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={settingsForm.sendDelaySec}
                    onChange={e => setSettingsForm(f => ({ ...f, sendDelaySec: Math.max(0, Number(e.target.value) || 0) }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                    Min Job Score
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={150}
                    value={settingsForm.minScore}
                    onChange={e => setSettingsForm(f => ({ ...f, minScore: Math.max(0, Number(e.target.value) || 0) }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                    Follow-up #1 (days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={settingsForm.followupDays}
                    onChange={e => setSettingsForm(f => ({ ...f, followupDays: Number(e.target.value) || 7 }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                    Follow-up #2 (days)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={90}
                    value={settingsForm.followup2Days}
                    onChange={e => setSettingsForm(f => ({ ...f, followup2Days: Number(e.target.value) || 14 }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                    Domain Cooldown (days)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    value={settingsForm.domainCooldownDays}
                    onChange={e =>
                      setSettingsForm(f => ({ ...f, domainCooldownDays: Math.max(0, Number(e.target.value) || 0) }))
                    }
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">Job City Filter</label>
                  <input
                    type="text"
                    placeholder="e.g. Noida, Bengaluru"
                    value={settingsForm.jobCity}
                    onChange={e => setSettingsForm(f => ({ ...f, jobCity: e.target.value }))}
                  />
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settingsForm.autoHarvested}
                  onChange={e => setSettingsForm(f => ({ ...f, autoHarvested: e.target.checked }))}
                />
                Auto-approve harvested jobs with recruiter emails in auto mode
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setSettingsOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={settingsSaving}>
                  {settingsSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save Settings
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirmation Modal */}
      <Dialog open={Boolean(confirmDialog)} onOpenChange={open => !open && setConfirmDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogTitle>{confirmDialog?.title}</DialogTitle>
          <DialogDescription>{confirmDialog?.description}</DialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirmDialog(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={async () => {
                const fn = confirmDialog?.onConfirm;
                setConfirmDialog(null);
                if (fn) await fn();
              }}
            >
              Confirm
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
