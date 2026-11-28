"use client";
import { useState, useEffect, useRef } from "react";
import { MathText } from "@/components/questions/math-text";
import { QuestionAssets } from "@/components/questions/question-assets";
import { QuestionImage } from "@/components/questions/question-image";
import { keys, questionImage, type BankQuestion, type StoredBankQuestion as Row } from "@/features/question-bank/schema";
export function QuestionBankAdmin({
  initialRows,
  initialError,
}: {
  initialRows: Row[];
  initialError: string;
}) {
  const [source, setSource] = useState(""),
    [preview, setPreview] = useState<BankQuestion[]>([]),
    [rows, setRows] = useState<Row[]>(initialRows),
    [message, setMessage] = useState(initialError),
    [busy, setBusy] = useState(false),
    [filter, setFilter] = useState("");
  async function load() {
    const response = await fetch("/api/admin/questions", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    setRows(data.questions);
  }
  async function command(action: string, extra = {}) {
    setBusy(true);
    setMessage("");
    try {
      const body =
        action === "preview" || action === "import"
          ? { action, bank: JSON.parse(source) }
          : { action, ...extra };
      const response = await fetch("/api/admin/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (action === "preview") {
        setPreview(data.questions);
        setMessage(
          "Preview valid. Import saves every record as draft / unvalidated.",
        );
      } else {
        setPreview([]);
        setMessage(
          action === "import"
            ? `${data.imported} drafts imported.`
            : "Status updated.",
        );
        await load();
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed");
      setPreview([]);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-6">
      <label className="block">
        Question bank JSON (max 2 MB, 500 text or 1,000 image questions)
        <input
          className="block py-3"
          type="file"
          accept="application/json,.json"
          disabled={busy}
          onChange={async (e) => {
            setPreview([]);
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.size > 2_000_000) {
              setMessage("File limit is 2 MB.");
              return;
            }
            setSource(await f.text());
          }}
        />
      </label>
      <textarea
        aria-label="Question bank JSON"
        className="min-h-56 w-full rounded border p-3 font-mono text-sm"
        value={source}
        disabled={busy}
        onChange={(e) => {
          setSource(e.target.value);
          setPreview([]);
        }}
      />
      <div className="flex gap-4">
        <button
          className="rounded border px-4 py-2"
          disabled={busy || !source}
          onClick={() => command("preview")}
        >
          Validate and preview
        </button>
        <button
          className="rounded border px-4 py-2"
          disabled={busy || !preview.length}
          onClick={() => command("import")}
        >
          Import {preview.length || ""} drafts
        </button>
      </div>
      <p role="status" className="whitespace-pre-wrap">
        {busy ? "Working…" : message}
      </p>
      {preview.map((q) => (
        <QuestionPreview key={q.question_id} q={q} />
      ))}
      <h2 className="text-2xl">Stored questions ({rows.length})</h2>
      <label className="block">
        Filter by ID, unit, topic or status
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="ml-3 rounded border p-2"
        />
      </label>
      {rows
        .filter((q) =>
          `${q.question_id} unit ${q.unit} ${q.topic} ${"subtopic" in q ? q.subtopic : ""} ${q.validation_status} ${q.publication_status}`
            .toLowerCase()
            .includes(filter.toLowerCase()),
        )
        .map((q) => (
          <details className="rounded border p-4" key={q.question_id}>
            <summary>
              {q.question_id} · Unit {q.unit} · {q.validation_status} /{" "}
              {q.publication_status} · v{q.schema_version}
            </summary>
            <LazyQuestionPreview q={q} />
            <div className="flex flex-wrap gap-3">
              {q.schema_version !== "legacy" &&
                q.publication_status === "draft" &&
                q.validation_status === "unvalidated" && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      command("transition", {
                        question_id: q.question_id,
                        transition: "validate",
                        revision: q.revision,
                      })
                    }
                  >
                    Confirm teacher validation
                  </button>
                )}
              {q.schema_version !== "legacy" &&
                q.validation_status === "validated" &&
                q.publication_status === "draft" && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      command("transition", {
                        question_id: q.question_id,
                        transition: "publish",
                        revision: q.revision,
                      })
                    }
                  >
                    Publish to battles
                  </button>
                )}
              {q.publication_status !== "archived" && (
                <button
                  disabled={busy}
                  onClick={() =>
                    command("transition", {
                      question_id: q.question_id,
                      transition: "archive",
                      revision: q.revision,
                    })
                  }
                >
                  Archive
                </button>
              )}
              {q.publication_status === "draft" && (
                <button
                  disabled={busy}
                  onClick={() =>
                    command("transition", {
                      question_id: q.question_id,
                      transition: "reject",
                      revision: q.revision,
                    })
                  }
                >
                  Reject
                </button>
              )}
            </div>
          </details>
        ))}
    </div>
  );
}
function QuestionPreview({
  q,
}: {
  q: BankQuestion | Row;
}) {
  if (q.schema_version === "2.0") {
    return (
      <article className="my-4 space-y-3 rounded border p-4">
        <h3>{q.question_id} · Unit {q.unit} / {q.topic} · Difficulty {q.difficulty}</h3>
        <QuestionImage image={questionImage(q)} className="h-auto w-full" />
        <p>Admin answer: {q.correct_answer}</p>
      </article>
    );
  }
  return (
    <article className="my-4 space-y-3 rounded border p-4">
      <h3>
        {q.question_id} · Unit {q.unit} / {q.topic} / {q.subtopic} · Difficulty{" "}
        {q.difficulty_level}
      </h3>
      <MathText text={q.prompt_latex} />
      <QuestionAssets assets={q.assets} />
      <ol>
        {keys.map((k) => (
          <li key={k} className="my-2">
            {k}. <MathText text={q.answer_options[k]} />
          </li>
        ))}
      </ol>
      <p>Admin answer: {q.correct_answer}</p>
      <MathText text={q.detailed_explanation_latex} />
    </article>
  );
}

function LazyQuestionPreview({ q }: { q: Row }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const details = anchor.current?.closest("details");
    if (!details) return;
    const toggle = () => setOpen(details.open);
    details.addEventListener("toggle", toggle);
    return () => details.removeEventListener("toggle", toggle);
  }, []);
  return <div ref={anchor}>{open && <QuestionPreview q={q} />}</div>;
}
