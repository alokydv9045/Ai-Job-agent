'use client';

import { useState, type FormEvent } from 'react';

interface AuthGateProps {
  error: string;
  onSignIn: (token: string) => void;
}

export default function AuthGate({ error, onSignIn }: AuthGateProps) {
  const [token, setToken] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) return;
    onSignIn(trimmed);
  };

  return (
    <main>
      <section className="authbox" aria-label="Admin sign-in">
        <h1>AI Job Agent</h1>
        <p className="mut">
          Enter your <code>ADMIN_TOKEN</code> from <code>.env</code> to unlock the real-time dashboard.
        </p>
        <form onSubmit={handleSubmit} className="stack">
          <input
            type="password"
            value={token}
            onChange={e => setToken(e.target.value)}
            placeholder="Admin token"
            autoComplete="current-password"
            required
          />
          {error ? (
            <div className="err" role="alert">
              {error}
            </div>
          ) : null}
          <button type="submit">Sign in</button>
        </form>
      </section>
    </main>
  );
}
