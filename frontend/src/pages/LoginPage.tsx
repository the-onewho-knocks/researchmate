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
    <form className="auth" onSubmit={submit}>
      <h2>
        <span className="berry">🍓</span> STRaWBERRY-LLM
      </h2>
      <p>Sign in to check your paper drafts.</p>

      {error && <div className="error">{error}</div>}

      <label>
        Username
        <input
          type="text"
          autoComplete="username"
          autoFocus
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
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
        />
      </label>

      <button className="primary" type="submit" disabled={busy || !username.trim() || !password}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
