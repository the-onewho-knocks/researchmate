import { useState } from "react";
import { verifyAuth } from "../api/client";
import { clearCredentials, saveCredentials } from "../lib/auth";

interface Props {
  onSuccess: () => void;
}

export default function LoginPage({ onSuccess }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;

    setError("");
    setBusy(true);
    // Store first so the verification request carries the Authorization header.
    saveCredentials(username.trim(), password);
    try {
      await verifyAuth();
      onSuccess();
    } catch (err) {
      clearCredentials();
      setError(err instanceof Error ? err.message : "Sign in failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-shell">
      <section className="login-intro" aria-labelledby="login-product">
        <div className="login-brand" id="login-product">
          <span aria-hidden="true">🍓</span> STRaWBERRY-LLM
        </div>
        <div className="login-intro-copy">
          <h1>Review your research draft.</h1>
          <p>Find what needs work, see where to fix it, and compare your revisions.</p>
        </div>
        <div className="login-art" aria-hidden="true">
          <div className="login-paper">
            <div className="login-paper-title" />
            <div className="login-paper-byline" />
            <div className="login-paper-body">
              <div className="login-paper-column" />
              <div className="login-paper-column" />
            </div>
            <div className="login-paper-highlight" />
            <div className="login-paper-comment"><i /><i /><i /></div>
          </div>
        </div>
      </section>

      <form className="auth" onSubmit={submit} aria-labelledby="login-heading">
        <h2 id="login-heading">Sign in</h2>
        <p>Enter your workspace credentials.</p>
        {error && <div className="error" role="alert">{error}</div>}

        <label>
          Username
          <input
            type="text"
            autoComplete="username"
            autoFocus
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            disabled={busy}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
          />
        </label>

        <button className="primary" type="submit" disabled={busy || !username.trim() || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
