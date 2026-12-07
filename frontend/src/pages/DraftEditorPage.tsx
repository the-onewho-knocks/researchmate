import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { encodeDraftSource, type Format } from "../lib/draftFormat";
import { findFixLocations, type DraftFix, type FixLocation } from "../lib/draftFixes";
import { copyLatexProject } from "../lib/latexProject";

const SourceEditor = lazy(() => import("../components/SourceEditor"));
const LatexPreview = lazy(() => import("../components/LatexPreview"));

interface Draft {
  source: string;
  original: string;
  latin1: boolean;
}

interface Props {
  file: File;
  format: Format;
  returnTo: string;
  fixes: DraftFix[];
  onApply: (file: File) => void;
  onClose: () => void;
}

export default function DraftEditorPage({ file, format, returnTo, fixes, onApply, onClose }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [targetFix, setTargetFix] = useState<{ id: string } | null>(null);
  const locations = useMemo(() => {
    if (!draft || !fixes.length) return new Map<string, FixLocation>();
    return findFixLocations(draft.source, fixes, format);
  }, [draft, fixes, format]);

  useEffect(() => {
    let active = true;
    async function load(): Promise<Draft> {
      const bytes = await file.arrayBuffer();
      let source: string;
      let latin1 = false;
      try {
        source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch (error) {
        if (format !== "tex") throw error;
        latin1 = true;
        source = Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join("");
      }
      return { source, original: source, latin1 };
    }

    load().then((loaded) => {
      if (active) setDraft(loaded);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "The draft could not be opened.");
    });

    return () => { active = false; };
  }, [file, format]);

  function save(action: "apply" | "download") {
    if (!draft) return;
    setSaving(true);
    setError("");
    try {
      let updated = file;
      if (draft.source !== draft.original) {
        updated = new File([encodeDraftSource(draft.source, draft.latin1)], file.name, {
          type: format === "md" ? "text/markdown" : "application/x-tex",
        });
      }
      if (action === "apply") {
        if (format === "tex" && updated !== file) copyLatexProject(file, updated);
        onApply(updated);
      } else {
        const url = URL.createObjectURL(updated);
        const link = document.createElement("a");
        link.href = url;
        link.download = updated.name;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The draft could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="draft-workspace" aria-label="Draft editor">
      <header className="workspace-header">
        <button onClick={onClose} disabled={saving} autoFocus>← {returnTo}</button>
        <h1 title={file.name}>{file.name}</h1>
        <div className="workspace-actions">
          <button onClick={() => save("download")} disabled={!draft || saving}>Download edited draft</button>
          <button className="workspace-apply" onClick={() => save("apply")} disabled={!draft || saving}>
            {saving ? "Preparing draft…" : "Use edited draft"}
          </button>
        </div>
      </header>
      {error && <p className="workspace-error" role="alert">{error}</p>}
      <div className={format === "tex" ? "workspace-panels workspace-split" : "workspace-panels"}>
        <section className="workspace-panel workspace-source" aria-label="Source editor">
          <div className="workspace-panel-bar">
            <h2>{format === "tex" ? "LaTeX source" : "Markdown source"}</h2>
          </div>
          {fixes.length > 0 && (
            <details className="workspace-fixes" open>
              <summary>Required fixes ({fixes.length})</summary>
              <ul>
                {fixes.map((fix) => (
                  <li key={fix.id} className={targetFix?.id === fix.id ? "active" : undefined}>
                    <strong>{fix.name}</strong>
                    <p>{fix.suggestion}</p>
                    {locations.has(fix.id) ? (
                      <button className="link" onClick={() => setTargetFix({ id: fix.id })}>
                        {locations.get(fix.id)?.kind === "section" ? "Go to section" : "Show in draft"}
                      </button>
                    ) : draft && <small>No matching passage or section was found in this draft.</small>}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {!draft && !error && <p className="workspace-message" role="status">Opening draft…</p>}
          {draft && (
            <Suspense fallback={<p className="workspace-message" role="status">Loading source editor…</p>}>
              <SourceEditor
                format={format}
                source={draft.source}
                marks={locations}
                jump={targetFix}
                onChange={(source) => setDraft({ ...draft, source })}
              />
            </Suspense>
          )}
        </section>
        {format === "tex" && (
          <section className="workspace-panel workspace-preview" aria-label="PDF preview">
            <Suspense fallback={<p className="workspace-message" role="status">Loading preview controls…</p>}>
              {draft && (
                <LatexPreview file={file} source={draft.source} latin1={draft.latin1} />
              )}
            </Suspense>
          </section>
        )}
      </div>
    </main>
  );
}
