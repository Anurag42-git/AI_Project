'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { allergenLabel } from '@/lib/guardrails';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];
const DIETS: Array<{ value: string; label: string }> = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'jain', label: 'Jain' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'nonveg', label: 'Non-vegetarian' },
];

type User = {
  id: string;
  email: string;
  name: string;
  address: string;
  city: string;
  diet: string;
  allergens: string[];
  budget: number;
};

type TokenRow = {
  id: string;
  prefix: string;
  label: string;
  created_at: string;
  revoked_at: string | null;
  active: boolean;
};

export default function SettingsPage() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState('veg');
  const [budget, setBudget] = useState('500');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [tokenLabel, setTokenLabel] = useState('Claude Desktop');
  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [origin, setOrigin] = useState('https://twiggy-genie-three-xi.vercel.app');

  const applyUser = (u: User) => {
    setUser(u);
    setName(u.name);
    setAddress(u.address);
    setCity(u.city);
    setDiet(u.diet);
    setBudget(String(u.budget));
    setAllergens(u.allergens ?? []);
  };

  const loadTokens = useCallback(async () => {
    const res = await fetch('/api/tokens', { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    setTokens(data.tokens ?? []);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const me = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
      if (me.status === 401) {
        setUnauthorized(true);
        return;
      }
      if (!me.ok) throw new Error(`Could not load your profile (HTTP ${me.status}).`);
      const data = await me.json();
      applyUser(data.user);
      await loadTokens();
    } catch (err) {
      setError((err as Error).message || 'Could not load your settings.');
    } finally {
      setLoading(false);
    }
  }, [loadTokens]);

  useEffect(() => {
    load();
    setOrigin(window.location.origin);
  }, [load]);

  const toggleAllergen = (value: string) => {
    setAllergens((prev) => (prev.includes(value) ? prev.filter((a) => a !== value) : [...prev, value]));
  };

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaveState('saving');
    setSaveError(null);
    try {
      const res = await fetch('/api/me', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          address: address.trim(),
          city,
          diet,
          allergens,
          budget: Number(budget) || 500,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveState('error');
        setSaveError(data.error || 'Could not save your profile.');
        return;
      }
      applyUser(data.user);
      setSaveState('saved');
      window.setTimeout(() => setSaveState('idle'), 2500);
    } catch (err) {
      setSaveState('error');
      setSaveError((err as Error).message || 'Could not save your profile.');
    }
  }

  async function createToken(e: React.FormEvent) {
    e.preventDefault();
    setTokenBusy(true);
    setTokenError(null);
    setNewToken(null);
    try {
      const res = await fetch('/api/tokens', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ label: tokenLabel.trim() || 'MCP token' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTokenError(data.error || 'Could not create a token.');
        return;
      }
      setNewToken(data.token);
      await loadTokens();
    } catch (err) {
      setTokenError((err as Error).message || 'Could not create a token.');
    } finally {
      setTokenBusy(false);
    }
  }

  async function revokeToken(id: string) {
    setTokenBusy(true);
    setTokenError(null);
    try {
      const res = await fetch(`/api/tokens?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTokenError(data.error || 'Could not revoke that token.');
        return;
      }
      await loadTokens();
    } catch (err) {
      setTokenError((err as Error).message || 'Could not revoke that token.');
    } finally {
      setTokenBusy(false);
    }
  }

  async function copy(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setTokenError('Clipboard is blocked in this browser. Select the token and copy it manually.');
    }
  }

  return (
    <div className="settings-shell">
      <header className="topbar">
        <Link href="/" className="brand" aria-label="Twiggy Genie home">
          <span className="brand-mark" aria-hidden="true">
            TG
          </span>
          <span className="brand-name">Twiggy Genie</span>
          <span className="brand-tag">KITCHEN COUNTER</span>
        </Link>
        <nav className="topnav" aria-label="Account">
          <Link className="nav-link" href="/genie">
            Open Genie
          </Link>
          {user && (
            <button
              type="button"
              className="nav-link nav-button"
              onClick={async () => {
                await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
                window.location.href = '/login';
              }}
            >
              Log out
            </button>
          )}
        </nav>
      </header>

      <main className="settings-main">
        {loading ? (
          <div className="loading-card">
            <span className="spinner" aria-hidden="true" />
            <p>Reading your profile…</p>
          </div>
        ) : unauthorized ? (
          <div className="gate-card">
            <p className="eyebrow">Members only</p>
            <h1>Log in to see your settings.</h1>
            <div className="gate-actions">
              <Link className="btn btn-chilli" href="/login">
                Log in
              </Link>
            </div>
          </div>
        ) : error || !user ? (
          <div className="gate-card">
            <p className="eyebrow">Something went wrong</p>
            <h1>We couldn’t load your settings.</h1>
            <p className="muted">{error ?? 'Unknown error.'}</p>
            <div className="gate-actions">
              <button type="button" className="btn btn-chilli" onClick={load}>
                Try again
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="settings-head">
              <div>
                <p className="eyebrow">Settings</p>
                <h1>Your kitchen profile & keys</h1>
                <p className="muted">
                  Signed in as <strong>{user.email}</strong>. Every chat and MCP call uses these details.
                </p>
              </div>
              <Link className="btn btn-ghost" href="/genie">
                Back to Genie
              </Link>
            </div>

            <div className="settings-grid">
              <section className="panel" aria-label="Profile">
                <h2>Food profile</h2>
                <form onSubmit={saveProfile} className="auth-form" noValidate>
                  {saveError && (
                    <div className="form-error" role="alert">
                      {saveError}
                    </div>
                  )}
                  <div className="field-grid">
                    <label className="field">
                      <span>Name</span>
                      <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
                    </label>
                    <label className="field">
                      <span>City</span>
                      <select value={city} onChange={(e) => setCity(e.target.value)}>
                        {CITIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="field">
                    <span>Delivery address</span>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      minLength={3}
                      maxLength={200}
                    />
                  </label>
                  <div className="field-grid">
                    <label className="field">
                      <span>Diet</span>
                      <select value={diet} onChange={(e) => setDiet(e.target.value)}>
                        {DIETS.map((d) => (
                          <option key={d.value} value={d.value}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>Budget per order (₹)</span>
                      <input
                        type="number"
                        min={20}
                        max={100000}
                        step={10}
                        value={budget}
                        onChange={(e) => setBudget(e.target.value)}
                      />
                    </label>
                  </div>
                  <fieldset className="fieldset">
                    <legend>Allergens</legend>
                    <div className="chip-options">
                      {ALLERGENS.map((a) => (
                        <label key={a} className={`check-chip ${allergens.includes(a) ? 'checked' : ''}`}>
                          <input type="checkbox" checked={allergens.includes(a)} onChange={() => toggleAllergen(a)} />
                          {allergenLabel(a)}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="form-actions">
                    <button type="submit" className="btn btn-chilli" disabled={saveState === 'saving'}>
                      {saveState === 'saving' ? 'Saving…' : 'Save profile'}
                    </button>
                    {saveState === 'saved' && (
                      <span className="saved-note" role="status">
                        Saved ✓
                      </span>
                    )}
                  </div>
                </form>
              </section>

              <section className="panel" aria-label="MCP tokens">
                <h2>MCP access tokens</h2>
                <p className="muted">
                  The MCP server lives at <code>{origin}/mcp</code>. Send{' '}
                  <code>Authorization: Bearer &lt;token&gt;</code> with every request. Tokens are stored hashed — the
                  raw value is shown only once.
                </p>
                <form onSubmit={createToken} className="token-form">
                  <label className="field">
                    <span>Label</span>
                    <input
                      type="text"
                      value={tokenLabel}
                      onChange={(e) => setTokenLabel(e.target.value)}
                      maxLength={60}
                      placeholder="Claude Desktop"
                    />
                  </label>
                  <button type="submit" className="btn btn-chilli" disabled={tokenBusy}>
                    {tokenBusy ? 'Working…' : 'Create token'}
                  </button>
                </form>
                {tokenError && (
                  <div className="form-error" role="alert">
                    {tokenError}
                  </div>
                )}
                {newToken && (
                  <div className="new-token" role="status">
                    <p>
                      <strong>Copy this token now.</strong> It will not be shown again.
                    </p>
                    <code className="token-raw">{newToken}</code>
                    <button type="button" className="mini-btn" onClick={() => copy(newToken, 'new')}>
                      {copied === 'new' ? 'Copied ✓' : 'Copy token'}
                    </button>
                  </div>
                )}

                <ul className="token-list">
                  {tokens.length === 0 ? (
                    <li className="muted">No tokens yet. Create one to connect an MCP client.</li>
                  ) : (
                    tokens.map((t) => (
                      <li key={t.id} className="token-row">
                        <div>
                          <strong>{t.label}</strong>
                          <span className="muted">
                            {t.prefix}… · created {new Date(t.created_at).toLocaleDateString('en-IN')}
                          </span>
                        </div>
                        <div className="token-row-right">
                          <span className={`status-pill ${t.active ? '' : 'status-cancelled'}`}>
                            {t.active ? 'active' : 'revoked'}
                          </span>
                          {t.active && (
                            <button
                              type="button"
                              className="mini-btn mini-btn-danger"
                              onClick={() => revokeToken(t.id)}
                              disabled={tokenBusy}
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      </li>
                    ))
                  )}
                </ul>

                <div className="snippet">
                  <span className="io-label">Connect Claude Code / any Streamable HTTP client</span>
                  <pre>{`claude mcp add --transport http twiggy-genie ${origin}/mcp \\
  --header "Authorization: Bearer <your-token>"`}</pre>
                  <span className="io-label">Or for stdio-only clients</span>
                  <pre>{`npx mcp-remote ${origin}/mcp \\
  --header "Authorization: Bearer <your-token>"`}</pre>
                </div>
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
