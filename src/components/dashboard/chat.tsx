"use client";

import { SendIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { ChatTurn } from "@/components/dashboard/run-state";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function Chat({
  turns,
  disabledReason,
  onSend,
}: {
  turns: ChatTurn[];
  disabledReason: string | null;
  /** Resolves false when the request was rejected, so the text is kept. */
  onSend: (request: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const canSend = !disabledReason && !sending && text.trim().length > 0;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length]);

  return (
    <section aria-label="Iteration chat" className="flex h-full flex-col">
      <h2 className="border-b px-3 py-1 text-xs font-semibold">Iteration chat</h2>
      <ol className="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-sm">
        {turns.map((turn) => (
          <li className="space-y-1" key={turn.runId}>
            <p className="ms-6 rounded-lg bg-muted px-2 py-1 break-words whitespace-pre-wrap">{turn.prompt}</p>
            {turn.reply ? (
              <p className="max-h-48 overflow-auto break-words whitespace-pre-wrap">{turn.reply}</p>
            ) : null}
            <p className={`text-xs ${turn.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>
              {turn.kind} {turn.status}
            </p>
          </li>
        ))}
        <div ref={end} />
      </ol>
      <form
        className="flex items-end gap-2 border-t p-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSend) return;
          setSending(true);
          void onSend(text.trim()).then((accepted) => {
            setSending(false);
            if (accepted) setText("");
          });
        }}
      >
        <Textarea
          aria-label="Change request"
          className="max-h-32 min-h-10 flex-1"
          disabled={disabledReason !== null}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={disabledReason ?? "Ask for a change…"}
          value={text}
        />
        <Button aria-label="Send change request" disabled={!canSend} size="icon" type="submit">
          <SendIcon aria-hidden />
        </Button>
      </form>
    </section>
  );
}
