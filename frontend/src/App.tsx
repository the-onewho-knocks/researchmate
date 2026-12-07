import { useEffect, useState } from "react";
import { getHealth, verifyAuth } from "./api/client";
import { clearCredentials, hasCredentials } from "./lib/auth";
import LoginPage from "./pages/LoginPage";
import ReportPage from "./pages/ReportPage";
import UploadPage from "./pages/UploadPage";
import type { Comparison, EvaluationReport, Health } from "./types";

interface Session {
  report: EvaluationReport;
  filename: string;
  previous: EvaluationReport | null;
  comparison: Comparison | null;
  lineage: string;          // id of the first draft; keeps manual ticks across revisions
}

type AuthState = "checking" | "login" | "ready";

export default function App() {
  const [auth, setAuth] = useState<AuthState>("checking");
  const [authRequired, setAuthRequired] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [health, setHealth] = useState<Health | null>(null);

  // Decide whether to show the login screen, and validate stored credentials.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const h = await getHealth().catch(() => null);
      if (cancelled) return;

      if (h && !h.auth_required) {
        setHealth(h);
        setAuthRequired(false);
        setAuth("ready");
        return;
      }

      if (hasCredentials()) {
        try {
          await verifyAuth();
          if (cancelled) return;
          setHealth(h);
          setAuthRequired(true);
          setAuth("ready");
          return;
        } catch {
          clearCredentials();
        }
      }

      if (!cancelled) {
        setAuthRequired(!!(h && h.auth_required));
        setAuth("login");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // A 401 anywhere sends the user back to the login screen.
  useEffect(() => {
    const onRequired = () => {
      setSession(null);
      setHealth(null);
      setAuthRequired(true);
      setAuth("login");
    };
    window.addEventListener("auth:required", onRequired);
    return () => window.removeEventListener("auth:required", onRequired);
  }, []);

  const enter = async () => {
    const h = await getHealth().catch(() => null);
    setHealth(h);
    setAuthRequired(true);
    setAuth("ready");
  };

  const logout = () => {
    clearCredentials();
    setSession(null);
    setHealth(null);
    setAuthRequired(false);
    setAuth("login");
  };

  if (auth === "checking") {
    return (
      <div className="app">
        <div className="auth-check">Checking access…</div>
      </div>
    );
  }

  if (auth === "login") {
    return (
      <div className="app">
        <LoginPage onSuccess={enter} />
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <h1>
          <span className="berry">🍓</span> STRaWBERRY-LLM
        </h1>
        <div className="topbar-right">
          <div className="badges">
            <span className={`badge ${health?.llm_available ? "on" : "off"}`}>
              AI judge {health?.llm_available ? "on" : "off"}
            </span>
            {health?.local_available && (
              <span className="badge on">local {health.local_model.split("/").pop()}</span>
            )}
            {health?.gemini_available && (
              <span className={`badge ${health.gemini_cooling_down ? "off" : "on"}`}>
                Gemini {health.gemini_cooling_down ? "cooling down" : `${health.gemini_calls_left_today} left`}
              </span>
            )}
            <span className={`badge ${health?.ml_available ? "on" : "off"}`}>
              ML {health?.ml_available ? (health.ml_calibrated ? "trained" : "zero-shot") : "off"}
            </span>
          </div>
          {authRequired && (
            <button className="logout" onClick={logout}>
              Log out
            </button>
          )}
        </div>
      </header>
      <main>
        {session ? (
          <ReportPage
            report={session.report}
            previous={session.previous}
            comparison={session.comparison}
            lineage={session.lineage}
            filename={session.filename}
            llmAvailable={!!health?.llm_available}
            onReset={() => setSession(null)}
            onRevised={(report, filename, comparison) =>
              setSession((s) =>
                s ? { ...s, report, filename, previous: s.report, comparison } : s,
              )
            }
          />
        ) : (
          <UploadPage
            llmAvailable={!!health?.llm_available}
            onDone={(report, filename) =>
              setSession({ report, filename, previous: null, comparison: null, lineage: report.document_id })
            }
          />
        )}
      </main>
    </div>
  );
}
