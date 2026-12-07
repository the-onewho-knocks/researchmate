export type Format = "tex" | "md";

export function draftFormat(file: File | null): Format | null {
  const extension = file?.name.toLowerCase().match(/\.([^.]+)$/)?.[1];
  return extension === "tex" || extension === "md" ? extension : null;
}

export function encodeDraftSource(source: string, latin1: boolean): string | Uint8Array<ArrayBuffer> {
  if (!latin1) return source;
  const bytes = new Uint8Array(source.length);
  for (let index = 0; index < source.length; index++) {
    const code = source.charCodeAt(index);
    if (code > 255) throw new Error("This LaTeX file uses Latin-1. Use LaTeX commands for characters outside that encoding.");
    bytes[index] = code;
  }
  return bytes;
}
