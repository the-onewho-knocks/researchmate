import { useEffect, useRef, useState, type FormEvent } from "react";
import Markdown from "react-markdown";
import { askAboutPaper, type PaperChatTurn } from "../api/client";

export default function PaperAssistant({ documentId, visible }: { documentId: string; visible: boolean }) {
  const [turns, setTurns] = useState<PaperChatTurn[]>([]);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const latestAnswer = useRef<HTMLDivElement>(null);

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    const node = thread.current;
    if (!node || !visible) return;
    if (pending) {
      node.scrollTop = node.scrollHeight;
    } else if (latestAnswer.current) {
      node.scrollTop += latestAnswer.current.getBoundingClientRect().top - node.getBoundingClientRect().top;
    }
  }, [turns, pending, visible]);

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setQuestion("");
    setPending(text);
    setError("");
    try {
      const history = turns.slice(-6).map((turn) => ({ ...turn, text: turn.text.slice(0, 3200) }));
      const answer = await askAboutPaper(documentId, text, history, controller.signal);
      if (!controller.signal.aborted) {
        setTurns([...turns, { role: "user", text }, { role: "assistant", text: answer }]);
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setQuestion(text);
        setError(reason instanceof Error ? reason.message : "The assistant could not answer.");
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending("");
      }
    }
  }

  return (
    <section className="paper-assistant" aria-label="Paper assistant">
      <div className="paper-thread" ref={thread} role="log" aria-label="Paper conversation">
        {turns.length === 0 && !pending && (
          <p className="lead">Ask about the paper’s methods, findings, or suggested fixes. Answers use the local model.</p>
        )}
        {turns.map((turn, index) => (
          <div
            className={`paper-turn ${turn.role}`}
            key={index}
            ref={turn.role === "assistant" && index === turns.length - 1 ? latestAnswer : undefined}
          >
            <span className="paper-turn-label">{turn.role === "user" ? "You" : "Paper assistant"}</span>
            {turn.role === "assistant" ? (
              <div className="paper-answer">
                <Markdown skipHtml disallowedElements={["img"]}>{turn.text}</Markdown>
              </div>
            ) : <p>{turn.text}</p>}
          </div>
        ))}
        {pending && <div className="paper-turn user"><span className="paper-turn-label">You</span><p>{pending}</p></div>}
        {pending && <p className="lead" role="status">Waiting for the local model…</p>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={ask}>
        <label htmlFor="paper-question">Your question</label>
        <textarea
          id="paper-question"
          rows={2}
          maxLength={1200}
          placeholder="Ask about this paper…"
          value={question}
          disabled={!!pending}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <button className="primary" disabled={!!pending || !question.trim()}>Ask</button>
      </form>
    </section>
  );
}
