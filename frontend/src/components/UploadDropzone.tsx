import { useRef, useState } from "react";

import { openLatexZip, selectLatexMain } from "../lib/latexProject";

const ACCEPT = ".pdf,.docx,.tex,.md,.zip";

interface Props {
  file: File | null;
  disabled?: boolean;
  onFile: (f: File | null) => void;
}

export default function UploadDropzone({ file, disabled, onFile }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [project, setProject] = useState<Awaited<ReturnType<typeof openLatexZip>> | null>(null);
  const locked = disabled || loading;

  async function pick(selected: File | undefined) {
    if (!selected || locked) return;
    setError("");
    setProject(null);
    if (!/\.zip$/i.test(selected.name)) {
      onFile(selected);
      return;
    }
    onFile(null);
    setLoading(true);
    try {
      const archive = await openLatexZip(selected);
      if (archive.main) onFile(selectLatexMain(archive.entries, archive.main));
      else setProject(archive);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The LaTeX ZIP could not be opened.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div
        className={`dropzone ${over ? "over" : ""} ${locked ? "disabled" : ""}`}
        onClick={() => !locked && input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          pick(e.dataTransfer.files[0]);
        }}
        role="button"
        aria-disabled={locked}
        tabIndex={locked ? -1 : 0}
        onKeyDown={(event) => {
          if (!locked && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            input.current?.click();
          }
        }}
      >
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          hidden
          disabled={locked}
          onChange={(event) => {
            pick(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }}
        />
        {file ? (
          <>
            <strong>{file.name}</strong>
            <span>{(file.size / 1024 / 1024).toFixed(2)} MB · click to change</span>
          </>
        ) : (
          <>
            <strong>Drop your paper draft here</strong>
            <span>or click to browse · PDF, Word, Markdown, LaTeX or project ZIP</span>
          </>
        )}
      </div>
      {loading && <p role="status">Opening LaTeX project…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {project && (
        <label>
          Main LaTeX file{" "}
          <select disabled={locked} value="" onChange={(event) => {
            onFile(selectLatexMain(project.entries, event.currentTarget.value));
            setProject(null);
          }}>
            <option value="" disabled>Choose the file to compile</option>
            {project.candidates.map((path) => <option key={path} value={path}>{path}</option>)}
          </select>
        </label>
      )}
    </>
  );
}
