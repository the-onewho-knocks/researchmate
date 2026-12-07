import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { getHealth, verifyAuth } from "./api/client";
import { clearCredentials, hasCredentials } from "./lib/auth";
import type { DraftFix } from "./lib/draftFixes";
import { draftFormat, type Format } from "./lib/draftFormat";
import LoginPage from "./pages/LoginPage";
import ReportPage from "./pages/ReportPage";
import UploadPage from "./pages/UploadPage";
import type { Comparison, EvaluationReport, Health } from "./types";

interface Session {
  report: EvaluationReport;
  filename: string;
  source: File;
  previous: EvaluationReport | null;
  comparison: Comparison | null;
  lineage: string;          // id of the first draft; keeps manual ticks across revisions
}

const DraftEditor = lazy(() => import("./pages/DraftEditorPage"));
const EDITOR_HASH = "#edit-draft";

interface EditorRequest {
  file: File;
  format: Format;
  apply: (file: File) => void;
  returnTo: string;
  fixes: DraftFix[];
}

type AuthState = "checking" | "login" | "ready";

export default function App() {
  const [auth, setAuth] = useState<AuthState>("checking");
  const [authRequired, setAuthRequired] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [editor, setEditor] = useState<EditorRequest | null>(null);
  const [editorRoute, setEditorRoute] = useState(false);
  const editorOpener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const syncRoute = () => {
      const open = window.location.hash === EDITOR_HASH;
      setEditorRoute(open);
      if (!open) {
        window.requestAnimationFrame(() => editorOpener.current?.focus({ preventScroll: true }));
      }
    };
    if (window.location.hash === EDITOR_HASH) {
      history.replaceState(history.state, "", window.location.pathname + window.location.search);
    }
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, []);

  useEffect(() => {
    if (editorRoute && !editor && window.location.hash === EDITOR_HASH) {
      history.replaceState(history.state, "", window.location.pathname + window.location.search);
      setEditorRoute(false);
    }
  }, [editor, editorRoute]);

  function closeEditor() {
    setEditorRoute(false);
    setEditor(null);
    if (window.location.hash === EDITOR_HASH) history.back();
  }

  function openEditor(file: File, apply: EditorRequest["apply"], returnTo: string, fixes: DraftFix[] = []) {
    const format = draftFormat(file);
    if (!format) return;
    editorOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditor({ file, format, apply, returnTo, fixes });
    history.pushState(null, "", EDITOR_HASH);
    setEditorRoute(true);
    window.scrollTo(0, 0);
  }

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
      closeEditor();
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
    closeEditor();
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
    return <LoginPage onSuccess={enter} />;
  }

  const activeEditor = editorRoute ? editor : null;

  return (
    <>
      <div className="app" hidden={!!activeEditor}>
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
              {!session && health?.ml_available && (
                <span className="badge on">ML {health.ml_calibrated ? "trained" : "zero-shot"}</span>
              )}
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
              source={session.source}
              onEdit={(file, apply, fixes) => openEditor(file, apply, "Back to report", fixes)}
              llmAvailable={!!health?.llm_available}
              onReset={() => {
                closeEditor();
                setSession(null);
              }}
              onRevised={(report, filename, comparison, source) =>
                setSession((s) =>
                  s ? { ...s, report, filename, source, previous: s.report, comparison } : s,
                )
              }
            />
          ) : (
            <UploadPage
              onEdit={(file, apply) => openEditor(file, apply, "Back to upload")}
              llmAvailable={!!health?.llm_available}
              onDone={(report, filename, source) =>
                setSession({ report, filename, source, previous: null, comparison: null, lineage: report.document_id })
              }
            />
          )}
        </main>
      </div>
      {activeEditor && (
        <Suspense fallback={<main className="workspace-loading">
          <button onClick={closeEditor}>{activeEditor.returnTo}</button>
          <p role="status">Loading editor…</p>
        </main>}>
          <DraftEditor
            file={activeEditor.file}
            format={activeEditor.format}
            returnTo={activeEditor.returnTo}
            fixes={activeEditor.fixes}
            onClose={closeEditor}
            onApply={(file) => {
              activeEditor.apply(file);
              closeEditor();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
