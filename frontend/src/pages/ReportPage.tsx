import { useEffect, useMemo, useState } from "react";
import ChecklistGrid from "../components/ChecklistGrid";
import ComparisonPanel from "../components/ComparisonPanel";
import LimitationsBanner from "../components/LimitationsBanner";
import PaperAssistant from "../components/PaperAssistant";
import ReadingView from "../components/ReadingView";
import RevisionBox from "../components/RevisionBox";
import TodoSidebar from "../components/TodoSidebar";
import { getDraftFixes, type DraftFix } from "../lib/draftFixes";
import { draftFormat } from "../lib/draftFormat";
import { buildItems, loadDone, saveDone } from "../lib/todo";
import type { Comparison, EvaluationReport, Jump } from "../types";

type Tab = "checklist" | "read" | "compare";

const COACH_EMOJI = /[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}|\p{Extended_Pictographic}(?:[\uFE0E\uFE0F]|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}])*(?:\u200D\p{Extended_Pictographic}(?:[\uFE0E\uFE0F]|\p{Emoji_Modifier})*)*|\p{Emoji_Presentation}/gu;

function scoreClass(score: number | null): string {
  if (score === null) return "na";
  if (score >= 75) return "good";   // green
  if (score >= 50) return "mid";    // orange
  return "low";                     // dark red
}

interface Props {
  report: EvaluationReport;
  previous: EvaluationReport | null;
  comparison: Comparison | null;
  lineage: string;
  filename: string;
  source: File;
  llmAvailable: boolean;
  onReset: () => void;
  onEdit: (file: File, apply: (edited: File) => void, fixes: DraftFix[]) => void;
  onRevised: (report: EvaluationReport, filename: string, comparison: Comparison, source: File) => void;
}

export default function ReportPage({
  report,
  previous,
  comparison,
  lineage,
  filename,
  source,
  llmAvailable,
  onReset,
  onEdit,
  onRevised,
}: Props) {
  const [tab, setTab] = useState<Tab>(comparison ? "compare" : "checklist");
  const [sidePanel, setSidePanel] = useState<"fixes" | "assistant">("fixes");
  const [revision, setRevision] = useState<File | null>(null);
  const [checkingRevision, setCheckingRevision] = useState(false);
  const candidate = revision ?? source;
  const editable = draftFormat(candidate) ? candidate : null;
  const [jump, setJump] = useState<Jump | null>(null);
  const [done, setDone] = useState<Set<string>>(() => loadDone(lineage));

  // a new revision lands on the comparison first
  useEffect(() => {
    if (comparison) setTab("compare");
  }, [comparison]);

  const fixes = useMemo(() => getDraftFixes(report), [report]);
  const items = useMemo(() => buildItems(report, previous, comparison), [report, previous, comparison]);

  const toggle = (id: string) => {
    const next = new Set(done);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setDone(next);
    saveDone(lineage, next);
  };

  const onJump = (block: number, id?: string) => {
    setJump({ block, id, nonce: Date.now() });
    setTab("read");
  };

  const sc = report.source_counts;
  const coachFeedback = report.coach_feedback?.replace(COACH_EMOJI, "").trim();
  return (
    <div className="report">
      <div className="report-head">
        <div>
          <h2>{filename}</h2>
          <small>
            {report.file_type.toUpperCase()} · framework v{report.framework_version}
            {report.cached && " · cached result"}
          </small>
        </div>
        <div className="report-actions">
          {editable && (
            <button className="primary" disabled={checkingRevision} onClick={() => onEdit(editable, setRevision, fixes)}>
              Edit draft
            </button>
          )}
          <button onClick={onReset}>New paper</button>
        </div>
      </div>

      <div className="summary">
        <div className="big">
    <span className={scoreClass(report.overall_score)}>
      {report.overall_score === null ? "–" : `${report.overall_score.toFixed(0)}%`}
    </span>
          <small>overall · {(report.coverage * 100).toFixed(0)}% of criteria assessed</small>
        </div>
        <div className="sources">
          <span>Decided by rules: {sc.rule ?? 0}</span>
          <span>ML: {sc.ml ?? 0}</span>
          <span>AI: {sc.llm ?? 0}</span>
          <span>Needs your check: {sc.unresolved ?? 0}</span>
        </div>
      </div>

      {coachFeedback && (
        <div className="coach">
          <strong>Coach</strong>
          <p>{coachFeedback}</p>
        </div>
      )}

      <LimitationsBanner items={report.limitations} />

      <div className={`layout ${sidePanel === "assistant" ? "layout-with-assistant" : ""}`}>
        <div className="main">
          <nav className="tabs" role="tablist">
            <button className={tab === "checklist" ? "active" : ""} onClick={() => setTab("checklist")}>
              Checklist
            </button>
            <button className={tab === "read" ? "active" : ""} onClick={() => setTab("read")}>
              Read along
            </button>
            {comparison && (
              <button className={tab === "compare" ? "active" : ""} onClick={() => setTab("compare")}>
                Compared to previous draft
              </button>
            )}
          </nav>

          {tab === "checklist" && <ChecklistGrid components={report.components} onJump={onJump} />}
          {tab === "read" && <ReadingView report={report} jump={jump} fixes={fixes} />}
          {tab === "compare" && comparison && <ComparisonPanel cmp={comparison} />}

          <RevisionBox
            before={report}
            file={revision}
            busy={checkingRevision}
            llmAvailable={llmAvailable}
            onFile={setRevision}
            onBusy={setCheckingRevision}
            onDone={onRevised}
          />

          {report.usage.calls > 0 && (
            <p className="usage">
              {report.usage.calls} AI calls · {report.usage.input_tokens} in / {report.usage.output_tokens} out
              tokens · {report.usage.model}
              {report.usage.by_provider && Object.keys(report.usage.by_provider).length > 1 && (
                <>
                  {" "}
                  (
                  {Object.entries(report.usage.by_provider)
                    .map(([name, u]) => `${name}: ${u.calls}`)
                    .join(" · ")}
                  )
                </>
              )}
            </p>
          )}
        </div>

        <aside className="sidebar report-side" aria-label="Suggested fixes and paper assistant">
          <nav className="report-side-switch" aria-label="Report side panel">
            <button aria-pressed={sidePanel === "fixes"} onClick={() => setSidePanel("fixes")}>Suggested fixes</button>
            <button aria-pressed={sidePanel === "assistant"} onClick={() => setSidePanel("assistant")}>AI assistant</button>
          </nav>
          <div hidden={sidePanel !== "fixes"}>
            <TodoSidebar items={items} done={done} onToggle={toggle} onJump={onJump} />
          </div>
          <div hidden={sidePanel !== "assistant"}>
            <PaperAssistant key={report.document_id} documentId={report.document_id} visible={sidePanel === "assistant"} />
          </div>
        </aside>
      </div>
    </div>
  );
}
