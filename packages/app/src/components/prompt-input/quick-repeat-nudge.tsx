import { createMemo, Show } from "solid-js"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { useLanguage } from "@/context/language"
import { repeatCandidate, useSnippets } from "@/context/snippets"
import { normalizePromptHistoryEntry } from "./history"
import { createPersistedPromptInputHistory } from "./history-store"

/**
 * Offers to keep something you clearly send often.
 *
 * A plain frequency count over the prompt history the composer already
 * persists - no model call, no request, and it can only ever propose text you
 * typed yourself. Dismissing one remembers it, so it never asks twice.
 */
export function QuickRepeatNudge(props: { onSave: (text: string) => void }) {
  const snippets = useSnippets()
  const language = useLanguage()

  // Reads the same persisted key the composer writes; this instance only ever
  // reads, so having two of them cannot fight over the history.
  const history = createPersistedPromptInputHistory()

  const texts = createMemo(() =>
    history
      .entries("normal")
      .map((entry) =>
        normalizePromptHistoryEntry(entry)
          .prompt.map((part) => ("content" in part ? part.content : ""))
          .join("")
          .trim(),
      )
      .filter(Boolean),
  )

  const candidate = createMemo(() =>
    repeatCandidate({ history: texts(), snippets: snippets.all(), dismissed: snippets.dismissed() }),
  )

  return (
    <Show when={candidate()}>
      {(found) => (
        <div data-slot="quick-nudge" class="text-11-regular">
          <span data-slot="quick-nudge-text">
            {language.t("quick.nudge", { text: found().text, count: found().count })}
          </span>
          <div data-slot="quick-nudge-actions">
            <ButtonV2
              type="button"
              variant="ghost-muted"
              size="small"
              data-action="quick-nudge-dismiss"
              onClick={() => snippets.dismissRepeat(found().text)}
            >
              {language.t("common.dismiss")}
            </ButtonV2>
            <ButtonV2
              type="button"
              variant="outline"
              size="small"
              data-action="quick-nudge-save"
              onClick={() => {
                const text = found().text
                snippets.dismissRepeat(text)
                props.onSave(text)
              }}
            >
              {language.t("quick.nudge.save")}
            </ButtonV2>
          </div>
        </div>
      )}
    </Show>
  )
}
