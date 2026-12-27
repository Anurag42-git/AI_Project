'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { allergenLabel } from '@/lib/guardrails';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];
const DIETS: Array<{ value: string; label: string; hint: string }> = [
  { value: 'veg', label: 'Vegetarian', hint: 'No egg or meat' },
  { value: 'jain', label: 'Jain', hint: 'Jain-friendly vegetarian only' },
  { value: 'eggetarian', label: 'Eggetarian', hint: 'Veg + egg, no meat' },
  { value: 'nonveg', label: 'Non-vegetarian', hint: 'Anything except your allergens' },
];

export default function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter();
  const isSignup = mode === 'signup';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('Bengaluru');
  const [diet, setDiet] = useState('veg');
  const [budget, setBudget] = useState('500');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const toggleAllergen = (value: string) => {
    setAllergens((prev) => (prev.includes(value) ? prev.filter((a) => a !== value) : [...prev, value]));
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const payload = isSignup
        ? {
            name: name.trim() || undefined,
            email: email.trim(),
            password,
            address: address.trim(),
            city,
            diet,
            allergens,
            budget: Number(budget) || 500,
          }
        : { email: email.trim(), password };
      const res = await fetch(`/api/auth/${isSignup ? 'signup' : 'login'}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = Array.isArray(data.issues) && data.issues.length ? ` (${data.issues[0]})` : '';
        setError(`${data.error || 'Something went wrong.'}${detail}`);
        return;
      }
      router.push('/genie');
      router.refresh();
    } catch (err) {
      setError((err as Error).message || 'Could not reach the server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <header className="topbar">
        <Link href="/" className="brand" aria-label="Twiggy Genie home">
          <span className="brand-mark" aria-hidden="true">
            TG
          </span>
          <span className="brand-name">Twiggy Genie</span>
          <span className="brand-tag">KITCHEN COUNTER</span>
        </Link>
        <nav className="topnav" aria-label="Account">
          {isSignup ? (
            <Link className="nav-link" href="/login">
              Log in
            </Link>
          ) : (
            <Link className="nav-link" href="/signup">
              Create account
            </Link>
          )}
        </nav>
      </header>

      <main className="auth-main">
        <section className="auth-aside" aria-label="About Twiggy Genie">
          <p className="eyebrow light">One kitchen, three doors</p>
          <h1>
            Food from six Indian cities,
            <br />
            ordered from any chat.
          </h1>
          <p className="auth-lede">
            Chat with Genie, or plug any MCP client into your own token. Every dish is checked against your
            allergens and diet by the same server-side kitchen rules — never by the model.
          </p>
          <ul className="auth-points">
            <li>
              <span aria-hidden="true">→</span> Allergens normalised: peanut = groundnut, tree nuts, dairy, gluten, soy, egg, shellfish.
            </li>
            <li>
              <span aria-hidden="true">→</span> No order ever leaves the kitchen without a single-use confirmation and your explicit yes.
            </li>
            <li>
              <span aria-hidden="true">→</span> Open restaurants only, on Asia/Kolkata time; one restaurant per cart.
            </li>
          </ul>
          <div className="auth-ticket" aria-hidden="true">
            <div>
              <span>MYSORE MASALA DOSA</span>
              <span className="dotted-leader" />
              <span>₹343</span>
            </div>
            <div>
              <span>GULAB JAMUN</span>
              <span className="dotted-leader" />
              <span>₹148</span>
            </div>
            <div className="auth-ticket-total">
              <span>TOTAL</span>
              <span>₹491</span>
            </div>
          </div>
        </section>

        <section className="auth-card" aria-label={isSignup ? 'Create an account' : 'Log in'}>
          <form onSubmit={handleSubmit} className="auth-form" noValidate>
            <p className="eyebrow">{isSignup ? 'Join the counter' : 'Welcome back'}</p>
            <h2>{isSignup ? 'Create your food profile' : 'Log in to your kitchen'}</h2>
            <p className="muted">
              {isSignup
                ? 'Genie uses this for every chat and every MCP tool call.'
                : 'Your diet, allergens and MCP tokens are waiting on your account.'}
            </p>
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            {!isSignup && (
              <>
                <label className="field">
                  <span>Email</span>
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </label>
                <label className="field">
                  <span>Password</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Your password"
                  />
                </label>
              </>
            )}

            {isSignup && (
              <>
                <div className="field-grid">
                  <label className="field">
                    <span>Name</span>
                    <input
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Anu"
                      maxLength={60}
                    />
                  </label>
                  <label className="field">
                    <span>Email</span>
                    <input
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                    />
                  </label>
                </div>
                <label className="field">
                  <span>Password</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 8 characters"
                  />
                </label>
                <label className="field">
                  <span>Delivery address</span>
                  <input
                    type="text"
                    autoComplete="street-address"
                    required
                    minLength={3}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Flat 4B, 12th Main, Indiranagar"
                    maxLength={200}
                  />
                </label>
                <div className="field-grid">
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
                  <legend>Diet</legend>
                  <div className="diet-grid">
                    {DIETS.map((d) => (
                      <label key={d.value} className={`diet-option ${diet === d.value ? 'selected' : ''}`}>
                        <input
                          type="radio"
                          name="diet"
                          value={d.value}
                          checked={diet === d.value}
                          onChange={() => setDiet(d.value)}
                        />
                        <span>
                          <strong>{d.label}</strong>
                          <small>{d.hint}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <fieldset className="fieldset">
                  <legend>Allergens (tap all that apply)</legend>
                  <div className="chip-options">
                    {ALLERGENS.map((a) => (
                      <label key={a} className={`check-chip ${allergens.includes(a) ? 'checked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={allergens.includes(a)}
                          onChange={() => toggleAllergen(a)}
                        />
                        {allergenLabel(a)}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </>
            )}

            <button type="submit" className="btn btn-chilli auth-submit" disabled={submitting}>
              {submitting
                ? isSignup
                  ? 'Creating your kitchen…'
                  : 'Logging in…'
                : isSignup
                  ? 'Create account'
                  : 'Log in'}
            </button>
            <p className="auth-switch">
              {isSignup ? (
                <>
                  Already have an account? <Link href="/login">Log in</Link>
                </>
              ) : (
                <>
                  New here? <Link href="/signup">Create an account</Link>
                </>
              )}
            </p>
          </form>
        </section>
      </main>
    </div>
  );
}
