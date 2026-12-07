import { useState } from "react";
import { compare, evaluate, uploadFile } from "../api/client";
import type { Comparison, EvaluationReport } from "../types";
import UploadDropzone from "./UploadDropzone";

interface Props {
  before: EvaluationReport;
  file: File | null;
  busy: boolean;
  onFile: (file: File | null) => void;
  onBusy: (busy: boolean) => void;
  llmAvailable: boolean;
  onDone: (report: EvaluationReport, filename: string, comparison: Comparison, source: File) => void;
}

export default function RevisionBox({ before, file, busy, onFile, onBusy, llmAvailable, onDone }: Props) {
  const [error, setError] = useState("");

  const run = async () => {
    if (!file) return;
    setError("");
    onBusy(true);
    try {
      const up = await uploadFile(file);
      const after = await evaluate(up.document_id, false, llmAvailable);
      const cmp = await compare(before.document_id, after.document_id);
      onDone(after, up.filename, cmp, file);
      onFile(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      onBusy(false);
    }
  };

  return (
    <div className="revision">
      <h3>Revised your draft?</h3>
      <p className="lead">Submit a new version to see which items you fixed and how the score moved.</p>
      <UploadDropzone file={file} disabled={busy} onFile={onFile} />
      {error && <div className="error">{error}</div>}
      <button className="primary" disabled={!file || busy} onClick={run}>
        {busy ? "Re-checking…" : "Re-check revised draft"}
      </button>
    </div>
  );
}
