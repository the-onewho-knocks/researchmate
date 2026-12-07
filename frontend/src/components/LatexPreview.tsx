import { useEffect, useRef, useState } from "react";
import { WasmTexCompiler } from "wasmtex/headless";
import { encodeDraftSource } from "../lib/draftFormat";
import { getLatexAssets, getLatexMainPath, MAX_LATEX_ASSET_BYTES, missingLatexFile, readLatexArchive, setLatexAssets, type LatexAssets } from "../lib/latexProject";

const COMPILE_IDLE_MS = 60_000;
const COMPILE_LIMIT_MS = 5 * 60_000;

interface Props {
  file: File;
  source: string;
  latin1: boolean;
}

export default function LatexPreview({ file, source, latin1 }: Props) {
  const filename = file.name;
  const mainPath = getLatexMainPath(file);
  const [assets, setAssets] = useState(() => getLatexAssets(file));
  const [missingFile, setMissingFile] = useState<string | null>(null);
  const [assetError, setAssetError] = useState("");
  const [importing, setImporting] = useState(false);
  const mounted = useRef(false);
  const activeCompiler = useRef<WasmTexCompiler | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [progress, setProgress] = useState("");
  const stopCompile = useRef<(() => void) | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ blob: Blob; source: string; assets: LatexAssets } | null>(null);
  const [url, setUrl] = useState("");

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopCompile.current?.();
      activeCompiler.current?.dispose();
      activeCompiler.current = null;
    };
  }, []);

  useEffect(() => {
    if (!preview) return;
    const next = URL.createObjectURL(preview.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [preview]);

  function updateAssets(next: LatexAssets) {
    setLatexAssets(file, next);
    setAssets(next);
  }

  async function addAssets(selected: File[], requiredFile?: string) {
    if (!selected.length) return;
    setAssetError("");
    setImporting(true);
    try {
      const entries: [string, File][] = [];
      for (const selectedFile of selected) {
        if (!selectedFile.webkitRelativePath && /\.zip$/i.test(selectedFile.name)) {
          entries.push(...await readLatexArchive(selectedFile, filename, requiredFile ?? missingFile ?? undefined));
        } else {
          const path = selectedFile.webkitRelativePath
            ? selectedFile.webkitRelativePath.split("/").slice(1).join("/")
            : selectedFile.name;
          entries.push([path, selectedFile]);
        }
      }
      const supporting = entries.filter(([path]) => path !== mainPath);
      if (supporting.some(([path]) => path.includes("\\") || path.split("/").some(
        (part) => !part || part === "." || part === ".." || part === "__proto__",
      ))) {
        throw new Error("A supporting file has an invalid path.");
      }
      const next = { ...assets, ...Object.fromEntries(supporting) };
      if (Object.values(next).reduce((size, asset) => size + asset.size, 0) > MAX_LATEX_ASSET_BYTES) {
        throw new Error("Supporting files must total 50 MB or less.");
      }
      if (requiredFile && !next[requiredFile]) {
        throw new Error(`Choose ${requiredFile} or the project containing it.`);
      }
      if (!mounted.current) return;
      updateAssets(next);
      if (missingFile && next[missingFile] && !compiling) void compile(next);
    } catch (reason) {
      if (mounted.current) setAssetError(reason instanceof Error ? reason.message : "Supporting files could not be opened.");
    } finally {
      if (mounted.current) setImporting(false);
    }
  }

  async function compile(project: LatexAssets) {
    setMissingFile(null);
    setError("");
    setCompiling(true);
    setProgress("Reading project files…");
    let compiler: WasmTexCompiler | null = null;
    let idleTimer: number | undefined;
    let limitTimer: number | undefined;
    try {
      const support = await Promise.all(Object.entries(project).map(async ([path, file]) =>
        [path, new Uint8Array(await file.arrayBuffer())] as const,
      ));
      if (!mounted.current) return;
      let onActivity = () => {};
      const timeout = new Promise<never>((_, reject) => {
        stopCompile.current = () => reject(new Error("Compilation canceled."));
        onActivity = () => {
          window.clearTimeout(idleTimer);
          idleTimer = window.setTimeout(() => {
            reject(new Error("Compilation stopped making progress for 60 seconds. Try compiling again."));
          }, COMPILE_IDLE_MS);
        };
        limitTimer = window.setTimeout(() => {
          reject(new Error("Compilation exceeded five minutes. Try compiling again."));
        }, COMPILE_LIMIT_MS);
        onActivity();
      });
      setProgress("Starting the LaTeX engine…");
      const worker = new WasmTexCompiler({
        assetBaseUrl: import.meta.env.BASE_URL,
        persistentCache: true,
        onAssetDownload: (event) => {
          if (!mounted.current || activeCompiler.current !== compiler) return;
          if (event.phase === "bytes" || (event.phase === "end" && !event.failure)) onActivity();
        },
        onLoadProgress: (event) => {
          if (!mounted.current || activeCompiler.current !== compiler) return;
          onActivity();
          setProgress(event.phase === "format"
            ? `Loading the LaTeX format (${Math.round(event.percent)}%)…`
            : `Loading TeX Live files (${event.count})… ${event.file}`);
        },
        mainFile: mainPath,
        files: { ...Object.fromEntries(support), [mainPath]: encodeDraftSource(source, latin1) },
      });
      compiler = worker;
      activeCompiler.current = worker;
      const compilation = async () => {
        await worker.init();
        if (activeCompiler.current !== worker) return;
        onActivity();
        setProgress("Compiling the document…");
        const result = await worker.compile();
        if (!result.success || !result.pdf) {
          const details = result.errors.map((item) => item.message).join("\n");
          throw new Error(details || result.log.trim().slice(-2000) || "LaTeX compilation failed.");
        }
        if (activeCompiler.current === worker) {
          const bytes = new Uint8Array(result.pdf);
          setPreview({ blob: new Blob([bytes.buffer], { type: "application/pdf" }), source, assets: project });
        }
      };
      await Promise.race([compilation(), timeout]);
    } catch (reason) {
      if (mounted.current && activeCompiler.current === compiler) {
        const message = reason instanceof Error ? reason.message : "LaTeX compilation failed.";
        setMissingFile(missingLatexFile(message));
        setError(message);
      }
    } finally {
      window.clearTimeout(idleTimer);
      window.clearTimeout(limitTimer);
      stopCompile.current = null;
      if (activeCompiler.current === compiler) {
        activeCompiler.current = null;
        compiler?.dispose();
        if (mounted.current) setCompiling(false);
      }
    }
  }

  return (
    <>
      <div className="workspace-panel-bar">
        <h2>PDF preview</h2>
        <button className="workspace-compile" onClick={() => compile(assets)} disabled={compiling || importing || !source.trim()}>
          {compiling ? "Compiling…" : preview ? "Recompile" : "Compile PDF preview"}
        </button>
        {compiling && <button onClick={() => stopCompile.current?.()}>Cancel compile</button>}
        {preview && url && <a href={url} download={filename.replace(/\.tex$/i, ".pdf")}>Download PDF</a>}
      </div>
      {missingFile && (
        <div className="workspace-dependency" role="status">
          <p><strong>{missingFile}</strong> is required. Add the file, project ZIP, or folder to retry automatically.</p>
          <label>
            Add {missingFile} or project ZIP
            <input type="file" disabled={compiling || importing} onChange={(event) => {
              void addAssets(Array.from(event.currentTarget.files ?? []), missingFile);
              event.currentTarget.value = "";
            }} />
          </label>
          <label>
            Select project folder
            <input type="file" {...{ webkitdirectory: "" }} disabled={compiling || importing} onChange={(event) => {
              void addAssets(Array.from(event.currentTarget.files ?? []), missingFile);
              event.currentTarget.value = "";
            }} />
          </label>
          {assetError && <p role="alert">{assetError}</p>}
        </div>
      )}
      <details className="workspace-assets">
        <summary>Supporting files{Object.keys(assets).length > 0 && ` (${Object.keys(assets).length})`}</summary>
        <div className="workspace-assets-content">
          <p>Add your template class, bibliography, or figures. Choose the project folder to preserve relative paths.</p>
          <label>
            Add files or project ZIP
            <input type="file" multiple disabled={compiling || importing} onChange={(event) => {
              void addAssets(Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }} />
          </label>
          <label>
            Add project folder
            <input type="file" {...{ webkitdirectory: "" }} disabled={compiling || importing} onChange={(event) => {
              void addAssets(Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }} />
          </label>
          {!missingFile && assetError && <p role="alert">{assetError}</p>}
          {Object.keys(assets).length > 0 && (
            <ul>
              {Object.keys(assets).sort().map((path) => (
                <li key={path}>
                  <span>{path}</span>
                  <button disabled={compiling || importing} aria-label={`Remove ${path}`} onClick={() => {
                    const next = { ...assets };
                    delete next[path];
                    updateAssets(next);
                    setAssetError("");
                  }}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
      {compiling && <p className="workspace-message" role="status">{progress}</p>}
      {error && !missingFile && <pre className="workspace-error" role="alert">{error}</pre>}
      {preview && url ? (
        <>
          {(preview.source !== source || preview.assets !== assets) && (
            <p className="workspace-stale" role="status">Draft changed. Recompile to update the preview.</p>
          )}
          <iframe title="LaTeX PDF preview" src={url} />
        </>
      ) : (
        <div className="workspace-empty">
          <p>{compiling ? "" : missingFile ? "Waiting for a supporting file." : "Compile your draft to see the PDF here."}</p>
        </div>
      )}
    </>
  );
}
