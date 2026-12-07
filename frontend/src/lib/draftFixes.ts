import type { Format } from "./draftFormat";
import type { EvaluationReport } from "../types";

export interface DraftFix {
  id: string;
  name: string;
  suggestion: string;
  block: number | null;
  evidence: string | null;
  passage: string | null;
  headings: string[];
}

export interface FixLocation {
  from: number;
  to: number;
  kind?: "section";
}

export function getDraftFixes(report: EvaluationReport): DraftFix[] {
  const verdicts = new Map(report.components.flatMap((component) =>
    component.verdicts.map((verdict) => [verdict.id, verdict] as const),
  ));
  const paragraphs = new Map(report.paragraphs.map((paragraph) => [paragraph.i, paragraph]));
  return report.todo.filter((item) => item.status === "fail").map((item) => {
    const verdict = verdicts.get(item.id);
    const block = item.block ?? verdict?.block ?? null;
    const section = item.section ?? verdict?.section;
    const detectedHeadings = section ? report.paragraphs.filter((paragraph) =>
      paragraph.kind === "heading" && paragraph.sections.includes(section),
    ).map((paragraph) => paragraph.text) : [];
    const headings = [
      ...detectedHeadings,
      ...(section ? [section.replace(/_/g, " ")] : []),
      ...(section === "results" ? ["Findings", "Evaluation", "Results and Discussion", "Results and Analysis", "Experimental Results", "Experimental Evaluation"] : []),
    ];
    return {
      id: item.id,
      name: item.name,
      suggestion: item.suggestion,
      block,
      evidence: verdict?.evidence ?? null,
      headings,
      passage: block === null ? null : paragraphs.get(block)?.text ?? null,
    };
  });
}

export function findFixLocations(source: string, fixes: DraftFix[], format: Format): Map<string, FixLocation> {
  const words = Array.from(source.matchAll(/\S+/g));
  const normalized = words.map(([word]) => word).join(" ");
  let offset = 0;
  const offsets = words.map((word) => {
    const entry = { normalized: offset, original: word.index ?? 0, length: word[0].length };
    offset += word[0].length + 1;
    return entry;
  });
  const locations = new Map<string, FixLocation>();
  const headings = findSourceHeadings(source, format);
  for (const fix of fixes) {
    for (const candidate of [fix.evidence, fix.passage]) {
      const needle = candidate?.replace(/…$/, "").trim().replace(/\s+/g, " ");
      if (!needle || needle.length < 3) continue;
      const start = normalized.indexOf(needle);
      if (start < 0 || normalized.indexOf(needle, start + 1) >= 0) continue;

      const end = start + needle.length - 1;
      const first = offsets.find((entry) => start < entry.normalized + entry.length);
      const last = offsets.find((entry) => end < entry.normalized + entry.length);
      if (first && last) {
        locations.set(fix.id, {
          from: first.original + start - first.normalized,
          to: last.original + end - last.normalized + 1,
        });
        break;
      }
    }
    if (!locations.has(fix.id)) {
      const expected = new Set(fix.headings.map(normalizeHeading));
      const matching = headings.filter((heading) => expected.has(heading.label));
      if (matching.length === 1) locations.set(fix.id, matching[0]);
    }
  }
  return locations;
}

function normalizeHeading(text: string): string {
  return text
    .replace(/\\[a-z]+(?=\s*\{)/gi, "")
    .replace(/[{}*_#]/g, "")
    .replace(/^\s*(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+/i, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function findSourceHeadings(source: string, format: Format): (FixLocation & { label: string })[] {
  const headings: (FixLocation & { label: string })[] = [];
  // Preserve original offsets and skip commented LaTeX commands and fenced Markdown code.
  const pattern = format === "tex"
    ? /^([^%\r\n]*?)(\\(?:chapter|section|subsection|subsubsection)\*?[ \t]*(?:\[[^\]\r\n]*\][ \t]*)?\{((?:[^{}\r\n]|\{[^{}\r\n]*\})+)\})/gm
    : /^( {0,3})(#{1,6}[ \t]+([^\r\n]+))/gm;
  if (!source) return headings;
  let fence: string | undefined;
  const visible = format === "md" ? source.replace(/[^\r\n]+/g, (line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      return " ".repeat(line.length);
    }
    if (marker) {
      fence = marker[1];
      return " ".repeat(line.length);
    }
    return line;
  }) : source;
  for (const match of visible.matchAll(pattern)) {
    const from = (match.index ?? 0) + match[1].length;
    headings.push({
      from, to: from + match[2].length, label: normalizeHeading(match[3]), kind: "section",
    });
  }
  return headings;
}
