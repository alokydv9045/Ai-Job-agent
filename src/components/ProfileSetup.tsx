'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AlertTriangle,
  Award,
  BadgeCheck,
  Briefcase,
  CheckCircle2,
  FileText,
  FolderGit2,
  GraduationCap,
  Languages,
  LayoutDashboard,
  Loader2,
  LogOut,
  Mail,
  MapPin,
  Phone,
  Plus,
  Save,
  Sparkles,
  Target,
  Trash2,
  Upload,
  User,
  Wand2,
  Wrench,
  X
} from 'lucide-react';
import AuthGate from './AuthGate';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader } from './ui/card';
import { Badge } from './ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { AuthSkeleton, ProfileFormSkeleton, Skeleton } from './ui/skeleton';

interface ExperienceItem {
  role: string;
  company: string;
  period: string;
  points: string[];
}

interface ProjectItem {
  name: string;
  desc: string;
  tech?: string[];
  link?: string;
  highlights?: string[];
}

interface CertificationItem {
  name: string;
  issuer: string;
  year?: string;
}

interface EducationItem {
  degree: string;
  institution: string;
  period: string;
  score?: string;
}

interface ProfileData {
  name: string;
  title: string;
  email: string;
  phone: string;
  github: string;
  linkedin: string;
  portfolio?: string;
  education: string;
  experienceYears: string;
  location: string;
  experience: ExperienceItem[];
  projects: ProjectItem[];
  achievements: string[];
  certifications: CertificationItem[];
  educationDetails: EducationItem[];
  languages: string[];
  skills: Record<string, string>;
  roles: Record<string, { match: string[]; order: string[]; focus: string }>;
}

export default function ProfileSetup() {
  const [token, setToken] = useState('');
  const [authReady, setAuthReady] = useState(false);
  const [authErr, setAuthErr] = useState('');

  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [uploadedResume, setUploadedResume] = useState<{ filename: string; size: number; uploadedAt: string } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [toast, setToast] = useState<{ msg: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [newSkill, setNewSkill] = useState('');
  const [newSkillCat, setNewSkillCat] = useState('backend');
  const [newAchievement, setNewAchievement] = useState('');
  const [newLanguage, setNewLanguage] = useState('');
  const [smartContent, setSmartContent] = useState('');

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

  const loadProfile = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/profile', {
        headers: { Authorization: 'Bearer ' + token }
      });
      if (res.status === 401) {
        sessionStorage.removeItem('t');
        setToken('');
        setAuthErr('Invalid or missing admin token.');
        return;
      }
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Failed to load profile');
      const p = json.data.profile as ProfileData;
      setProfile({
        ...p,
        portfolio: p.portfolio || '',
        achievements: p.achievements || [],
        certifications: p.certifications || [],
        educationDetails: p.educationDetails || [],
        languages: p.languages || []
      });
      setWarnings(json.data.warnings || []);
      setUploadedResume(json.data.uploadedResume || null);
    } catch (e) {
      setToast({ msg: (e as Error).message, error: true });
    }
  }, [token]);

  useEffect(() => {
    if (token) loadProfile();
  }, [token, loadProfile]);

  async function handleResumeUpload(file: File | null) {
    if (!file || !profile) return;
    setBusy('extract');
    setToast({ msg: `Extracting details from ${file.name}…` });
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/profile/extract-resume', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
        body: form
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Extraction failed');

      const ex = json.data.extracted as Partial<ProfileData>;
      setProfile(prev =>
        prev
          ? {
              ...prev,
              name: ex.name || prev.name,
              title: ex.title || prev.title,
              email: ex.email || prev.email,
              phone: ex.phone || prev.phone,
              location: ex.location || prev.location,
              github: ex.github || prev.github,
              linkedin: ex.linkedin || prev.linkedin,
              portfolio: ex.portfolio || prev.portfolio || '',
              education: ex.education || prev.education,
              experienceYears: ex.experienceYears || prev.experienceYears,
              skills: ex.skills ? { ...prev.skills, ...ex.skills } : prev.skills,
              experience: ex.experience?.length ? ex.experience : prev.experience,
              projects: ex.projects?.length ? ex.projects : prev.projects,
              achievements: ex.achievements?.length ? ex.achievements : prev.achievements,
              certifications: ex.certifications?.length ? ex.certifications : prev.certifications,
              educationDetails: ex.educationDetails?.length ? ex.educationDetails : prev.educationDetails,
              languages: ex.languages?.length ? ex.languages : prev.languages
            }
          : prev
      );
      if (json.data.uploadedResume) setUploadedResume(json.data.uploadedResume);
      const countMsg = [
        ex.skills ? `${Object.keys(ex.skills).length} skills` : '',
        ex.experience?.length ? `${ex.experience.length} exp` : '',
        ex.projects?.length ? `${ex.projects.length} projects` : '',
        ex.achievements?.length ? `${ex.achievements.length} achievements` : '',
        ex.certifications?.length ? `${ex.certifications.length} certs` : ''
      ]
        .filter(Boolean)
        .join(', ');
      setToast({
        msg: `${json.message}${countMsg ? ` (${countMsg})` : ''}. Review below and click Save Profile.`
      });
    } catch (e) {
      setToast({ msg: (e as Error).message, error: true });
    } finally {
      setBusy(null);
    }
  }

  async function handleSmartContentExtract() {
    if (!smartContent.trim() || !profile) {
      setToast({ msg: 'Paste your bio, LinkedIn text, projects, or resume content first.', error: true });
      return;
    }
    setBusy('extract-text');
    setToast({ msg: 'Gemini AI extracting profile details from your content…' });
    try {
      const res = await fetch('/api/profile/extract-text', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({ content: smartContent })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Extraction failed');

      const ex = json.data.extracted as Partial<ProfileData>;
      setProfile(prev =>
        prev
          ? {
              ...prev,
              name: ex.name || prev.name,
              title: ex.title || prev.title,
              email: ex.email || prev.email,
              phone: ex.phone || prev.phone,
              location: ex.location || prev.location,
              github: ex.github || prev.github,
              linkedin: ex.linkedin || prev.linkedin,
              portfolio: ex.portfolio || prev.portfolio || '',
              education: ex.education || prev.education,
              experienceYears: ex.experienceYears || prev.experienceYears,
              skills: ex.skills ? { ...prev.skills, ...ex.skills } : prev.skills,
              experience: ex.experience?.length ? ex.experience : prev.experience,
              projects: ex.projects?.length ? ex.projects : prev.projects,
              achievements: ex.achievements?.length ? ex.achievements : prev.achievements,
              certifications: ex.certifications?.length ? ex.certifications : prev.certifications,
              educationDetails: ex.educationDetails?.length ? ex.educationDetails : prev.educationDetails,
              languages: ex.languages?.length ? ex.languages : prev.languages
            }
          : prev
      );
      setSmartContent('');
      const countMsg = [
        ex.skills ? `${Object.keys(ex.skills).length} skills` : '',
        ex.experience?.length ? `${ex.experience.length} exp` : '',
        ex.projects?.length ? `${ex.projects.length} projects` : '',
        ex.achievements?.length ? `${ex.achievements.length} achievements` : '',
        ex.certifications?.length ? `${ex.certifications.length} certs` : ''
      ]
        .filter(Boolean)
        .join(', ');
      setToast({
        msg: `${json.message}${countMsg ? ` (${countMsg})` : ''}. Review below and click Save Profile.`
      });
    } catch (e) {
      setToast({ msg: (e as Error).message, error: true });
    } finally {
      setBusy(null);
    }
  }

  async function previewUploadedPdf() {
    try {
      const r = await fetch('/api/profile/resume', {
        headers: { Authorization: 'Bearer ' + token }
      });
      if (!r.ok) throw new Error('Uploaded resume not available');
      const url = URL.createObjectURL(await r.blob());
      window.open(url, '_blank', 'noopener');
    } catch (e) {
      setToast({ msg: (e as Error).message, error: true });
    }
  }

  async function clearUploadedPdf() {
    setBusy('clear-pdf');
    try {
      const r = await fetch('/api/profile/resume', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ' + token }
      });
      const json = await r.json();
      if (!r.ok || !json.success) throw new Error(json.message || 'Failed to remove');
      setUploadedResume(null);
      setToast({ msg: json.message });
    } catch (e) {
      setToast({ msg: (e as Error).message, error: true });
    } finally {
      setBusy(null);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setBusy('save');
    try {
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify(profile)
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Save failed');
      setProfile(json.data.profile);
      setWarnings(json.data.warnings || []);
      setToast({ msg: 'Profile saved! All resumes and AI emails will use these details immediately.' });
    } catch (e) {
      setToast({ msg: (e as Error).message, error: true });
    } finally {
      setBusy(null);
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

  return (
    <div className="min-h-screen pb-20">
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/80 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/80">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div>
            <h1 className="text-xl font-bold tracking-tight">Profile &amp; Resume Studio</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload your PDF resume to attach it to every application and auto-extract all profile sections.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <LayoutDashboard className="h-4 w-4" /> Dashboard
            </Link>
            <Link
              href="/profile"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-600/30 bg-emerald-50 px-3 text-sm font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/50 dark:text-emerald-300"
            >
              <User className="h-4 w-4" /> Profile
            </Link>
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

      <main className="mx-auto max-w-5xl space-y-5 px-4 pt-6 sm:px-6">
        <AnimatePresence>
          {warnings.length ? (
            <motion.div
              key="profile-warnings"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200"
              role="status"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                <b>Incomplete fields:</b> {warnings.join(' · ')}
              </span>
            </motion.div>
          ) : profile && !uploadedResume ? (
            <motion.div
              key="profile-missing-pdf"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-200"
              role="status"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                <b>Resume PDF required:</b> Upload your PDF resume in the <b>Resume PDF &amp; Extraction</b> box below before drafting or sending applications.
              </span>
            </motion.div>
          ) : profile ? (
            <motion.div
              key="profile-complete"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-200"
              role="status"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>Profile &amp; PDF Resume ({uploadedResume?.filename}) are ready for AI outreach.</span>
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
            >
              <span>{toast.msg}</span>
              <button type="button" onClick={() => setToast(null)} className="ml-3 opacity-70 hover:opacity-100">
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {!profile ? (
          <ProfileFormSkeleton />
        ) : (
          <form onSubmit={handleSave} className="space-y-5">
            {/* Profile Hero Summary */}
            <Card className="overflow-hidden border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.06] via-white to-sky-500/[0.05] dark:from-emerald-500/[0.08] dark:via-slate-950 dark:to-sky-500/[0.06]">
              <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-4">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/15 text-lg font-bold text-emerald-700 dark:text-emerald-300">
                    {(profile.name || 'U')
                      .split(/\s+/)
                      .filter(Boolean)
                      .slice(0, 2)
                      .map(w => w[0]?.toUpperCase())
                      .join('')}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                        {profile.name || 'Your Name'}
                      </h2>
                      <Badge tone={uploadedResume ? 'success' : 'warning'}>
                        {uploadedResume ? `PDF: ${uploadedResume.filename}` : 'No PDF uploaded'}
                      </Badge>
                    </div>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      {profile.title || 'Add your primary title'} · {profile.experienceYears || '0'} yrs exp ·{' '}
                      {profile.education || 'Education'}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                      {profile.location ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" /> {profile.location}
                        </span>
                      ) : null}
                      {profile.email ? (
                        <span className="inline-flex items-center gap-1">
                          <Mail className="h-3.5 w-3.5" /> {profile.email}
                        </span>
                      ) : null}
                      {profile.phone ? (
                        <span className="inline-flex items-center gap-1">
                          <Phone className="h-3.5 w-3.5" /> {profile.phone}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="hidden text-right text-xs text-slate-500 sm:block dark:text-slate-400">
                    <div>
                      <b>{Object.keys(profile.skills).length}</b> skills · <b>{profile.experience.length}</b> roles
                    </div>
                    <div>
                      <b>{profile.projects.length}</b> projects · <b>{profile.certifications.length}</b> certs
                    </div>
                  </div>
                  <Button type="submit" disabled={busy === 'save'}>
                    {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    {busy === 'save' ? 'Saving…' : 'Save Profile'}
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Tabs defaultValue="basics" className="space-y-5">
              <TabsList className="w-full justify-start">
                <TabsTrigger value="basics">
                  <User className="h-4 w-4" /> Resume &amp; Basics
                </TabsTrigger>
                <TabsTrigger value="skills">
                  <Wrench className="h-4 w-4" /> Skills &amp; Roles ({Object.keys(profile.skills).length})
                </TabsTrigger>
                <TabsTrigger value="work">
                  <Briefcase className="h-4 w-4" /> Experience &amp; Projects ({profile.experience.length + profile.projects.length})
                </TabsTrigger>
                <TabsTrigger value="education">
                  <GraduationCap className="h-4 w-4" /> Education &amp; Extras
                </TabsTrigger>
              </TabsList>

              {/* Tab 1: Resume Upload + AI Smart Fill + Identity */}
              <TabsContent value="basics" className="space-y-5">
                <div className="grid gap-5 lg:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <div className="flex items-center gap-2">
                        <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        <h2 className="text-base font-semibold">Resume PDF &amp; Extraction</h2>
                      </div>
                      {uploadedResume ? (
                        <Badge tone="success">
                          {uploadedResume.filename} ({Math.max(1, Math.round(uploadedResume.size / 1024))} KB)
                        </Badge>
                      ) : (
                        <Badge tone="neutral">Required for sending</Badge>
                      )}
                    </CardHeader>
                    <CardContent className="space-y-4">
                      <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/70 p-6 text-center transition hover:border-emerald-500 hover:bg-emerald-50/40 dark:border-slate-700 dark:bg-slate-900/50 dark:hover:border-emerald-500">
                        {busy === 'extract' ? (
                          <Loader2 className="h-7 w-7 animate-spin text-emerald-600" />
                        ) : (
                          <Upload className="h-7 w-7 text-emerald-600 dark:text-emerald-400" />
                        )}
                        <span className="text-sm font-medium">
                          {busy === 'extract' ? 'Extracting resume details…' : 'Upload Resume (.pdf, .txt, .md)'}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Attached to every application and auto-fills all sections.
                        </span>
                        <input
                          type="file"
                          accept=".pdf,.txt,.md"
                          hidden
                          disabled={busy === 'extract'}
                          onChange={e => {
                            const f = e.target.files?.[0] || null;
                            void handleResumeUpload(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {uploadedResume ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button type="button" variant="outline" size="sm" onClick={previewUploadedPdf}>
                            <FileText className="h-4 w-4" /> Preview PDF
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            disabled={busy === 'clear-pdf'}
                            onClick={clearUploadedPdf}
                          >
                            <Trash2 size={14} /> Remove PDF
                          </Button>
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <div className="flex items-center gap-2">
                        <Wand2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        <h2 className="text-base font-semibold">AI Smart Content Fill</h2>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Paste your LinkedIn About, bio, projects, or notes—Gemini AI extracts and merges all fields.
                      </p>
                      <textarea
                        rows={5}
                        value={smartContent}
                        onChange={e => setSmartContent(e.target.value)}
                        placeholder="Paste your bio, contact info, skills, experience, projects, achievements, certifications…"
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy === 'extract-text'}
                        onClick={handleSmartContentExtract}
                      >
                        {busy === 'extract-text' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Wand2 className="h-4 w-4" />
                        )}
                        {busy === 'extract-text' ? 'Extracting…' : 'AI Extract & Fill Profile'}
                      </Button>
                      {busy === 'extract' || busy === 'extract-text' ? (
                        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                          <Skeleton className="h-3.5 w-48" />
                          <Skeleton className="h-4 w-3/4" />
                        </div>
                      ) : null}
                    </CardContent>
                  </Card>
                </div>

                {/* Identity & Contact */}
                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <User className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <h2 className="text-base font-semibold">Identity &amp; Contact</h2>
                    </div>
                  </CardHeader>
                  <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {[
                      ['Full Name', 'name', 'text', true],
                      ['Primary Title', 'title', 'text', true],
                      ['Email', 'email', 'email', true],
                      ['Phone', 'phone', 'text', true],
                      ['Location', 'location', 'text', true],
                      ['Experience Years', 'experienceYears', 'text', true],
                      ['Primary Education Label', 'education', 'text', true],
                      ['GitHub URL', 'github', 'text', false],
                      ['LinkedIn URL', 'linkedin', 'text', false],
                      ['Portfolio / Website', 'portfolio', 'text', false]
                    ].map(([label, key, type, req]) => (
                      <div key={String(key)} className="space-y-1">
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {label}
                        </label>
                        <input
                          type={String(type)}
                          value={String((profile as unknown as Record<string, unknown>)[String(key)] || '')}
                          onChange={e => setProfile({ ...profile, [String(key)]: e.target.value })}
                          required={Boolean(req)}
                        />
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Tab 2: Skills & Target Roles */}
              <TabsContent value="skills" className="space-y-5">
                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <Wrench className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <h2 className="text-base font-semibold">
                        Verified Skills ({Object.keys(profile.skills).length})
                      </h2>
                    </div>
                    <span className="text-xs text-slate-500">AI guardrails only allow skills listed here</span>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex flex-wrap gap-2">
                      <input
                        className="w-full sm:max-w-xs"
                        placeholder="Add skill (press Enter or click Add)"
                        value={newSkill}
                        onChange={e => setNewSkill(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const s = newSkill.trim();
                            if (!s) return;
                            setProfile({ ...profile, skills: { ...profile.skills, [s]: newSkillCat } });
                            setNewSkill('');
                          }
                        }}
                      />
                      <select
                        className="w-full sm:w-auto sm:min-w-[130px]"
                        value={newSkillCat}
                        onChange={e => setNewSkillCat(e.target.value)}
                      >
                        <option value="frontend">frontend</option>
                        <option value="backend">backend</option>
                        <option value="db">db</option>
                        <option value="tools">tools</option>
                      </select>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          const s = newSkill.trim();
                          if (!s) return;
                          setProfile({ ...profile, skills: { ...profile.skills, [s]: newSkillCat } });
                          setNewSkill('');
                        }}
                      >
                        <Plus className="h-4 w-4" /> Add Skill
                      </Button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(profile.skills).map(([skill, cat]) => (
                        <span
                          key={skill}
                          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
                        >
                          <span>{skill}</span>
                          <span className="text-slate-400">({cat})</span>
                          <button
                            type="button"
                            aria-label={`Remove ${skill}`}
                            className="ml-0.5 cursor-pointer text-slate-400 hover:text-rose-600"
                            onClick={() => {
                              const next = { ...profile.skills };
                              delete next[skill];
                              setProfile({ ...profile, skills: next });
                            }}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <Target className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <h2 className="text-base font-semibold">Target Role Profiles ({Object.keys(profile.roles || {}).length})</h2>
                    </div>
                    <span className="text-xs text-slate-500">Used to match job titles &amp; tailor summaries</span>
                  </CardHeader>
                  <CardContent className="grid gap-3 sm:grid-cols-2">
                    {Object.entries(profile.roles || {}).map(([roleKey, cfg]) => (
                      <div
                        key={roleKey}
                        className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold capitalize text-slate-900 dark:text-white">{roleKey}</span>
                          <Badge tone="info">{cfg.match.length} keywords</Badge>
                        </div>
                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{cfg.focus}</p>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {cfg.match.map(kw => (
                            <span
                              key={kw}
                              className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                              {kw}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </TabsContent>

              {/* Tab 3: Experience & Projects */}
              <TabsContent value="work" className="space-y-5">

            {/* Experience */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Briefcase className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-base font-semibold">Experience ({profile.experience.length})</h2>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setProfile({
                      ...profile,
                      experience: [...profile.experience, { role: '', company: '', period: '', points: [''] }]
                    })
                  }
                >
                  <Plus className="h-4 w-4" /> Add Experience
                </Button>
              </CardHeader>
              <CardContent className="divide-y divide-slate-100 p-0 dark:divide-slate-800">
                {profile.experience.map((exp, idx) => (
                  <div key={idx} className="space-y-3 p-5">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <input
                        placeholder="Role"
                        value={exp.role}
                        onChange={e => {
                          const next = [...profile.experience];
                          next[idx] = { ...exp, role: e.target.value };
                          setProfile({ ...profile, experience: next });
                        }}
                        required
                      />
                      <input
                        placeholder="Company"
                        value={exp.company}
                        onChange={e => {
                          const next = [...profile.experience];
                          next[idx] = { ...exp, company: e.target.value };
                          setProfile({ ...profile, experience: next });
                        }}
                        required
                      />
                      <input
                        placeholder="Period (e.g. Jan 2024 – Present)"
                        value={exp.period}
                        onChange={e => {
                          const next = [...profile.experience];
                          next[idx] = { ...exp, period: e.target.value };
                          setProfile({ ...profile, experience: next });
                        }}
                        required
                      />
                    </div>
                    <textarea
                      rows={3}
                      placeholder="Bullet points (one per line)"
                      value={exp.points.join('\n')}
                      onChange={e => {
                        const next = [...profile.experience];
                        next[idx] = { ...exp, points: e.target.value.split('\n').filter(Boolean) };
                        setProfile({ ...profile, experience: next });
                      }}
                    />
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() =>
                        setProfile({ ...profile, experience: profile.experience.filter((_, i) => i !== idx) })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove Experience
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Projects */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <FolderGit2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-base font-semibold">Projects ({profile.projects.length})</h2>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setProfile({
                      ...profile,
                      projects: [...profile.projects, { name: '', desc: '', tech: [], link: '', highlights: [] }]
                    })
                  }
                >
                  <Plus className="h-4 w-4" /> Add Project
                </Button>
              </CardHeader>
              <CardContent className="divide-y divide-slate-100 p-0 dark:divide-slate-800">
                {profile.projects.map((proj, idx) => (
                  <div key={idx} className="space-y-3 p-5">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <input
                        placeholder="Project name"
                        value={proj.name}
                        onChange={e => {
                          const next = [...profile.projects];
                          next[idx] = { ...proj, name: e.target.value };
                          setProfile({ ...profile, projects: next });
                        }}
                        required
                      />
                      <input
                        placeholder="Tech stack (comma-separated)"
                        value={(proj.tech || []).join(', ')}
                        onChange={e => {
                          const next = [...profile.projects];
                          next[idx] = {
                            ...proj,
                            tech: e.target.value
                              .split(',')
                              .map(s => s.trim())
                              .filter(Boolean)
                          };
                          setProfile({ ...profile, projects: next });
                        }}
                      />
                      <input
                        placeholder="Project / GitHub link (optional)"
                        value={proj.link || ''}
                        onChange={e => {
                          const next = [...profile.projects];
                          next[idx] = { ...proj, link: e.target.value };
                          setProfile({ ...profile, projects: next });
                        }}
                      />
                    </div>
                    <textarea
                      rows={2}
                      placeholder="Project summary description"
                      value={proj.desc}
                      onChange={e => {
                        const next = [...profile.projects];
                        next[idx] = { ...proj, desc: e.target.value };
                        setProfile({ ...profile, projects: next });
                      }}
                      required
                    />
                    <textarea
                      rows={2}
                      placeholder="Key highlights / impact bullets (one per line, optional)"
                      value={(proj.highlights || []).join('\n')}
                      onChange={e => {
                        const next = [...profile.projects];
                        next[idx] = { ...proj, highlights: e.target.value.split('\n').filter(Boolean) };
                        setProfile({ ...profile, projects: next });
                      }}
                    />
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() =>
                        setProfile({ ...profile, projects: profile.projects.filter((_, i) => i !== idx) })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove Project
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
              </TabsContent>

              {/* Tab 4: Education, Certifications, Achievements & Languages */}
              <TabsContent value="education" className="space-y-5">
            {/* Achievements & Awards */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Award className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-base font-semibold">Achievements &amp; Awards ({profile.achievements.length})</h2>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <input
                    className="w-full sm:flex-1 sm:min-w-[220px]"
                    placeholder="Add achievement (e.g. Winner of Smart India Hackathon 2024)"
                    value={newAchievement}
                    onChange={e => setNewAchievement(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const a = newAchievement.trim();
                        if (!a) return;
                        setProfile({ ...profile, achievements: [...profile.achievements, a] });
                        setNewAchievement('');
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      const a = newAchievement.trim();
                      if (!a) return;
                      setProfile({ ...profile, achievements: [...profile.achievements, a] });
                      setNewAchievement('');
                    }}
                  >
                    <Plus className="h-4 w-4" /> Add Achievement
                  </Button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {profile.achievements.map((ach, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                      <span>{ach}</span>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() =>
                          setProfile({ ...profile, achievements: profile.achievements.filter((_, i) => i !== idx) })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Certifications */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <BadgeCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h2 className="text-base font-semibold">Certifications ({profile.certifications.length})</h2>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setProfile({
                      ...profile,
                      certifications: [...profile.certifications, { name: '', issuer: '', year: '' }]
                    })
                  }
                >
                  <Plus className="h-4 w-4" /> Add Certification
                </Button>
              </CardHeader>
              <CardContent className="divide-y divide-slate-100 p-0 dark:divide-slate-800">
                {profile.certifications.map((cert, idx) => (
                  <div key={idx} className="grid gap-3 p-4 sm:grid-cols-3">
                    <input
                      placeholder="Certification name"
                      value={cert.name}
                      onChange={e => {
                        const next = [...profile.certifications];
                        next[idx] = { ...cert, name: e.target.value };
                        setProfile({ ...profile, certifications: next });
                      }}
                      required
                    />
                    <input
                      placeholder="Issuer (e.g. Meta, AWS)"
                      value={cert.issuer}
                      onChange={e => {
                        const next = [...profile.certifications];
                        next[idx] = { ...cert, issuer: e.target.value };
                        setProfile({ ...profile, certifications: next });
                      }}
                      required
                    />
                    <div className="flex items-center gap-2">
                      <input
                        placeholder="Year"
                        value={cert.year || ''}
                        onChange={e => {
                          const next = [...profile.certifications];
                          next[idx] = { ...cert, year: e.target.value };
                          setProfile({ ...profile, certifications: next });
                        }}
                      />
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() =>
                          setProfile({
                            ...profile,
                            certifications: profile.certifications.filter((_, i) => i !== idx)
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            {/* Education History & Languages */}
            <div className="grid gap-5 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <GraduationCap className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <h2 className="text-base font-semibold">Education ({profile.educationDetails.length})</h2>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setProfile({
                        ...profile,
                        educationDetails: [
                          ...profile.educationDetails,
                          { degree: '', institution: '', period: '', score: '' }
                        ]
                      })
                    }
                  >
                    <Plus className="h-4 w-4" /> Add
                  </Button>
                </CardHeader>
                <CardContent className="divide-y divide-slate-100 p-0 dark:divide-slate-800">
                  {profile.educationDetails.map((ed, idx) => (
                    <div key={idx} className="space-y-2.5 p-4">
                      <input
                        placeholder="Degree (e.g. BCA)"
                        value={ed.degree}
                        onChange={e => {
                          const next = [...profile.educationDetails];
                          next[idx] = { ...ed, degree: e.target.value };
                          setProfile({ ...profile, educationDetails: next });
                        }}
                        required
                      />
                      <input
                        placeholder="Institution"
                        value={ed.institution}
                        onChange={e => {
                          const next = [...profile.educationDetails];
                          next[idx] = { ...ed, institution: e.target.value };
                          setProfile({ ...profile, educationDetails: next });
                        }}
                        required
                      />
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <input
                          placeholder="Period"
                          value={ed.period}
                          onChange={e => {
                            const next = [...profile.educationDetails];
                            next[idx] = { ...ed, period: e.target.value };
                            setProfile({ ...profile, educationDetails: next });
                          }}
                          required
                        />
                        <input
                          placeholder="Score / CGPA"
                          value={ed.score || ''}
                          onChange={e => {
                            const next = [...profile.educationDetails];
                            next[idx] = { ...ed, score: e.target.value };
                            setProfile({ ...profile, educationDetails: next });
                          }}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() =>
                          setProfile({
                            ...profile,
                            educationDetails: profile.educationDetails.filter((_, i) => i !== idx)
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Remove
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center gap-2">
                    <Languages className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <h2 className="text-base font-semibold">Languages ({profile.languages.length})</h2>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex gap-2">
                    <input
                      placeholder="Add language (e.g. English)"
                      value={newLanguage}
                      onChange={e => setNewLanguage(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const l = newLanguage.trim();
                          if (!l) return;
                          setProfile({ ...profile, languages: [...profile.languages, l] });
                          setNewLanguage('');
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        const l = newLanguage.trim();
                        if (!l) return;
                        setProfile({ ...profile, languages: [...profile.languages, l] });
                        setNewLanguage('');
                      }}
                    >
                      <Plus className="h-4 w-4" /> Add
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {profile.languages.map((lang, idx) => (
                      <span
                        key={`${lang}-${idx}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
                      >
                        <span>{lang}</span>
                        <button
                          type="button"
                          aria-label={`Remove ${lang}`}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          onClick={() =>
                            setProfile({ ...profile, languages: profile.languages.filter((_, i) => i !== idx) })
                          }
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>
              </TabsContent>
            </Tabs>

            <div className="sticky bottom-4 z-20 flex justify-end">
              <Button type="submit" size="lg" disabled={busy === 'save'} className="shadow-lg">
                {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {busy === 'save' ? 'Saving Profile…' : 'Save Profile'}
              </Button>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}
