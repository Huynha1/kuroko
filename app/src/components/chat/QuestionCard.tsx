import { useState } from "react";
import { Check, CircleHelp, SkipForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ApprovalRequest } from "@/types";

interface Question {
  question: string;
  header?: string;
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
}

/**
 * Claude asking you something (its AskUserQuestion tool): each question with
 * its options as buttons, plus your own answer. With a single question,
 * clicking an option answers straight away.
 */
export function QuestionCard({
  input,
  pending,
  answered,
  skipped,
  result,
  onAnswer,
  onSkip,
}: {
  input: Record<string, unknown>;
  /** Set while Claude waits for the answer. */
  pending?: ApprovalRequest;
  /** What was answered (question → answer), once answered. */
  answered: Record<string, string> | null;
  skipped: boolean;
  /** The tool's result, for answers given some other way. */
  result?: string;
  onAnswer: (answers: Record<string, string>) => void;
  onSkip: () => void;
}) {
  const questions = (Array.isArray(input.questions) ? input.questions : []) as Question[];
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [own, setOwn] = useState<Record<string, string>>({});

  const answerFor = (q: Question) => own[q.question]?.trim() || (picked[q.question] ?? []).join(", ");
  const complete = questions.every((q) => answerFor(q));
  const submit = (overrides: Record<string, string> = {}) =>
    onAnswer(Object.fromEntries(questions.map((q) => [q.question, overrides[q.question] ?? answerFor(q)])));

  const choose = (q: Question, label: string) => {
    if (!pending) return;
    if (!q.multiSelect && questions.length === 1) return submit({ [q.question]: label });
    setOwn((o) => ({ ...o, [q.question]: "" }));
    setPicked((p) => {
      const now = p[q.question] ?? [];
      if (!q.multiSelect) return { ...p, [q.question]: [label] };
      return { ...p, [q.question]: now.includes(label) ? now.filter((l) => l !== label) : [...now, label] };
    });
  };

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border text-sm transition-colors duration-200",
        pending ? "border-sky-500/60 bg-sky-500/5" : "bg-muted/20",
      )}
    >
      <div className="flex items-center gap-2 px-3 pt-2.5 text-xs text-muted-foreground">
        <CircleHelp className={cn("size-3.5", pending && "text-sky-400")} />
        {pending ? "Claude is asking" : skipped ? "Question skipped" : "Claude asked"}
      </div>
      <div className="space-y-3 px-3 pt-2 pb-3">
        {questions.map((q) => {
          const given = answered?.[q.question];
          return (
            <div key={q.question}>
              <div className="mb-1.5 flex items-baseline gap-2">
                {q.header && <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground uppercase">{q.header}</span>}
                <span className="font-medium">{q.question}</span>
              </div>
              {pending ? (
                <div className="space-y-1">
                  {q.options.map((o) => {
                    const on = (picked[q.question] ?? []).includes(o.label);
                    return (
                      <button
                        key={o.label}
                        onClick={() => choose(q, o.label)}
                        className={cn(
                          "flex w-full items-start gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors hover:border-sky-500/60 hover:bg-sky-500/10",
                          on && "border-sky-500/70 bg-sky-500/10",
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 flex size-3.5 shrink-0 items-center justify-center border",
                            q.multiSelect ? "rounded" : "rounded-full",
                            on && "border-sky-400 bg-sky-500/30",
                          )}
                        >
                          {on && <Check className="size-2.5" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block">{o.label}</span>
                          {o.description && <span className="block text-xs text-muted-foreground">{o.description}</span>}
                        </span>
                      </button>
                    );
                  })}
                  <input
                    value={own[q.question] ?? ""}
                    onChange={(e) => setOwn((o) => ({ ...o, [q.question]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && complete) submit();
                    }}
                    placeholder="Or type your own answer…"
                    className="h-8 w-full rounded-md border border-input bg-transparent px-2.5 text-sm outline-none transition-colors focus:border-sky-500/70"
                  />
                </div>
              ) : given ? (
                <div className="flex items-center gap-1.5 text-sky-300">
                  <Check className="size-3.5" /> {given}
                </div>
              ) : null}
            </div>
          );
        })}
        {!pending && !answered && result && <p className="text-xs whitespace-pre-wrap text-muted-foreground">{result}</p>}
      </div>
      {pending && (
        <div className="flex items-center justify-end gap-2 border-t border-sky-500/20 px-3 py-2">
          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={onSkip}>
            <SkipForward className="size-3.5" /> Skip
          </Button>
          {(questions.length > 1 || questions.some((q) => q.multiSelect) || Object.values(own).some((v) => v.trim())) && (
            <Button size="sm" className="h-7 text-xs" disabled={!complete} onClick={() => submit()}>
              Answer
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
