'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { Button } from './ui/button';
import { Card, CardContent } from './ui/card';

interface AuthGateProps {
  error: string;
  onSignIn: (token: string) => void;
}

export default function AuthGate({ error, onSignIn }: AuthGateProps) {
  const [token, setToken] = useState('');
  const [localErr, setLocalErr] = useState('');
  const [serverMissingAdmin, setServerMissingAdmin] = useState(false);

  useEffect(() => {
    fetch('/api/health')
      .then(r => r.json())
      .then((j: { data?: { adminConfigured?: boolean } }) => {
        if (j?.data && j.data.adminConfigured === false) {
          setServerMissingAdmin(true);
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) return;
    if (/[^\x21-\x7E]/.test(trimmed)) {
      setLocalErr('Token contains invalid/non-ASCII characters. Paste only the ADMIN_TOKEN from .env.');
      return;
    }
    setLocalErr('');
    onSignIn(trimmed);
  };

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="w-full max-w-md"
      >
        <Card className="p-2 shadow-lg">
          <CardContent className="space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-sm dark:bg-emerald-500 dark:text-slate-950">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight">AI Job Agent</h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">Real-Time Application Studio</p>
              </div>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-300">
              Enter your <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-800">ADMIN_TOKEN</code> from{' '}
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs dark:bg-slate-800">.env</code> to unlock the dashboard.
            </p>

            <form onSubmit={handleSubmit} className="space-y-3">
              {serverMissingAdmin ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200" role="alert">
                  Server <code>ADMIN_TOKEN</code> is not configured. Add <code>ADMIN_TOKEN</code> in Vercel → Settings → Environment Variables and Redeploy.
                </div>
              ) : null}
              <div className="relative">
                <input
                  type="password"
                  value={token}
                  onChange={e => setToken(e.target.value)}
                  placeholder="Enter admin token…"
                  autoComplete="current-password"
                  required
                />
              </div>
              {localErr || error ? (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300" role="alert">
                  {localErr || error}
                </div>
              ) : null}
              <Button type="submit" className="w-full" size="lg">
                <KeyRound className="h-4 w-4" /> Unlock Dashboard
              </Button>
            </form>
          </CardContent>
        </Card>
      </motion.div>
    </main>
  );
}
