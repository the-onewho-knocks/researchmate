export type LatexAssets = Record<string, File>;

const projectAssets = new WeakMap<File, LatexAssets>();
const projectEntryPoints = new WeakMap<File, string>();

export function getLatexMainPath(file: File): string {
  return projectEntryPoints.get(file) ?? file.name;
}

export function copyLatexProject(from: File, to: File) {
  projectEntryPoints.set(to, getLatexMainPath(from));
  setLatexAssets(to, getLatexAssets(from));
}

export async function openLatexZip(archive: File) {
  const imported = (await readLatexArchive(archive)).filter(([path]) =>
    !path.split("/").some((part) => part === "__MACOSX" || part === ".DS_Store"),
  );
  let entries = imported;
  while (entries.length) {
    const prefix = entries[0][0].split("/")[0] + "/";
    if (!entries.every(([path]) => path.startsWith(prefix))) break;
    entries = entries.map(([path, file]) => [path.slice(prefix.length), file]);
  }
  const tex = entries.filter(([path]) => /\.tex$/i.test(path));
  if (!tex.length) throw new Error("This ZIP does not contain a .tex file.");
  const declarations = (await Promise.all(tex.map(async ([path, file]) => {
    const source = (await file.text()).replace(/(^|[^\\])%[^\r\n]*/g, "$1");
    return /\\documentclass\s*(?:\[[^\]]*\]\s*)?\{/.test(source) ? path : null;
  }))).filter((path): path is string => path !== null);
  const candidates = declarations.length ? declarations : tex.map(([path]) => path);
  const main = candidates.length === 1 ? candidates[0] : candidates.find((path) => path === "main.tex");
  return { entries, candidates, main };
}

export function selectLatexMain(entries: [string, File][], mainPath: string): File {
  const file = entries.find(([path]) => path === mainPath)?.[1];
  if (!file) throw new Error("The main .tex file could not be opened.");
  projectEntryPoints.set(file, mainPath);
  setLatexAssets(file, Object.fromEntries(entries.filter(([path]) => path !== mainPath)));
  return file;
}

export function getLatexAssets(file: File): LatexAssets {
  return projectAssets.get(file) ?? {};
}

export function setLatexAssets(file: File, assets: LatexAssets) {
  projectAssets.set(file, assets);
}

export function missingLatexFile(message: string): string | null {
  return /\bFile\s+[`'"]([\w./ -]+\.[\w-]+)['"`]\s+not found\b/i.exec(message)?.[1] ?? null;
}

export const MAX_LATEX_ASSET_BYTES = 50 * 1024 * 1024;

export async function readLatexArchive(archive: File, mainFile?: string, requiredClass?: string): Promise<[string, File][]> {
  if (archive.size > MAX_LATEX_ASSET_BYTES) throw new Error("Project ZIP must be 50 MB or less.");
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await archive.arrayBuffer());
  const files = Object.values(zip.files).filter((entry) => !entry.dir);
  if (files.length > 1000) throw new Error("Project ZIP has too many files.");

  const firstFolder = files[0]?.name.split("/")[0];
  const wrapped = firstFolder
    && files.every((entry) => entry.name.startsWith(firstFolder + "/"))
    && files.some((entry) => entry.name === firstFolder + "/" + mainFile
      || (requiredClass && entry.name === firstFolder + "/" + requiredClass));
  const entries: [string, File][] = [];
  let bytes = 0;
  for (const entry of files) {
    if (entry.unsafeOriginalName && entry.unsafeOriginalName !== entry.name) {
      throw new Error("Project ZIP contains an unsafe path.");
    }
    const path = wrapped ? entry.name.slice(firstFolder.length + 1) : entry.name;
    if (path.includes("\\") || path.split("/").some((part) => !part || part === "." || part === ".." || part === "__proto__")) {
      throw new Error("Project ZIP contains an unsafe path.");
    }
    const data = await new Promise<Blob>((resolve, reject) => {
      // JSZip exposes the stream on ZIP entries; its declarations omit this method.
      const stream = (entry as typeof entry & {
        internalStream(type: "uint8array"): import("jszip").JSZipStreamHelper<Uint8Array>;
      }).internalStream("uint8array");
      const chunks: BlobPart[] = [];
      stream.on("data", (chunk) => {
        bytes += chunk.byteLength;
        if (bytes > MAX_LATEX_ASSET_BYTES) {
          stream.pause();
          reject(new Error("Project ZIP expands beyond 50 MB."));
        } else {
          chunks.push(new Uint8Array(chunk));
        }
      });
      stream.on("end", () => resolve(new Blob(chunks)));
      stream.on("error", reject);
      stream.resume();
    });
    entries.push([path, new File([data], path.split("/").pop() ?? path)]);
  }
  return entries;
}
