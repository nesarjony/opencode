import { createSignal, Show } from "solid-js"
import { Popover } from "@opencode-ai/ui/popover"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { TextInputV2 } from "@opencode-ai/ui/v2/text-input-v2"
import { TextareaV2 } from "@opencode-ai/ui/v2/textarea-v2"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { INPUT_TOKEN, useSnippets, type Snippet } from "@/context/snippets"

/**
 * Creating and editing happen here rather than in a dialog, because both
 * usually happen mid-conversation - you just typed the thing you want to keep.
 * A modal would cover the message you are reacting to, which is the one piece
 * of context you need while naming it.
 */
export function QuickSnippetEditor(props: { snippet?: Snippet; draft?: Snippet; onClose: () => void }) {
  const snippets = useSnippets()
  const language = useLanguage()
  const sdk = useSDK()

  const initial = () => props.snippet ?? props.draft ?? { id: "", label: "", body: "", pinned: true, order: 0 }
  const [emoji, setEmoji] = createSignal(initial().emoji ?? "")
  const [label, setLabel] = createSignal(initial().label)
  const [body, setBody] = createSignal(initial().body)
  const [scoped, setScoped] = createSignal(!!initial().project)

  const editing = () => !!props.snippet?.id
  const valid = () => !!label().trim() && !!body().trim()

  /*
   * Opening focus goes to the first focusable child, which is the popover's own
   * close button - so `autofocus` on the field never won and you had to click
   * before typing. The click then usually landed on whichever box was under the
   * pointer, and the emoji one is capped at an emoji's worth of characters.
   */
  let labelInput: HTMLInputElement | undefined
  const claimFocus = (event: Event) => {
    if (!labelInput) return
    event.preventDefault()
    labelInput.focus()
    const end = labelInput.value.length
    labelInput.setSelectionRange(end, end)
  }

  const save = () => {
    if (!valid()) return
    const patch = {
      emoji: emoji().trim() || undefined,
      label: label().trim(),
      body: body(),
      project: scoped() ? sdk().directory : undefined,
    }
    if (editing()) snippets.update(props.snippet!.id, patch)
    else snippets.create(patch)
    props.onClose()
  }

  return (
    <Popover
      open
      onOpenChange={(next: boolean) => {
        if (!next) props.onClose()
      }}
      placement="top-start"
      onOpenAutoFocus={claimFocus}
      title={language.t(editing() ? "quick.editor.edit" : "quick.editor.new")}
    >
      <div data-slot="quick-editor">
        {/*
          Wrapped rather than slotted directly: TextInputV2 spreads its props
          onto the inner input and then sets its own data-slot after the spread,
          so anything passed here is silently dropped and the sizing below never
          lands.
        */}
        <div data-slot="quick-editor-row">
          <div data-slot="quick-editor-emoji">
            <TextInputV2
              value={emoji()}
              /* Counts UTF-16 units, and one emoji is rarely one of them - a
                 skin tone is 4 and a ZWJ family is 11. Sized to hold a real
                 emoji rather than to look like a limit. */
              maxLength={12}
              placeholder="🚀"
              aria-label={language.t("quick.editor.emoji")}
              onInput={(event: InputEvent) => setEmoji((event.currentTarget as HTMLInputElement).value)}
            />
          </div>
          <div data-slot="quick-editor-label">
            <TextInputV2
              ref={(el: HTMLInputElement) => {
                labelInput = el
              }}
              value={label()}
              placeholder={language.t("quick.editor.labelPlaceholder")}
              aria-label={language.t("quick.editor.label")}
              onInput={(event: InputEvent) => setLabel((event.currentTarget as HTMLInputElement).value)}
            />
          </div>
        </div>

        <TextareaV2
          value={body()}
          rows={4}
          placeholder={language.t("quick.editor.bodyPlaceholder")}
          aria-label={language.t("quick.editor.body")}
          onInput={(event: InputEvent) => setBody((event.currentTarget as HTMLTextAreaElement).value)}
        />
        <div data-slot="quick-editor-hint" class="text-11-regular">
          {language.t("quick.editor.tokenHint", { token: INPUT_TOKEN })}
        </div>

        <Show when={sdk().directory}>
          <label data-slot="quick-editor-row" class="text-11-regular">
            <input
              type="checkbox"
              checked={scoped()}
              onChange={(event) => setScoped(event.currentTarget.checked)}
            />
            {language.t("quick.editor.scope")}
          </label>
        </Show>

        <div data-slot="quick-editor-actions">
          <Show when={editing()}>
            <ButtonV2
              data-slot="quick-editor-danger"
              type="button"
              variant="danger"
              size="small"
              onClick={() => {
                snippets.remove(props.snippet!.id)
                props.onClose()
              }}
            >
              {language.t("common.delete")}
            </ButtonV2>
          </Show>
          <ButtonV2 type="button" variant="ghost-muted" size="small" onClick={props.onClose}>
            {language.t("common.cancel")}
          </ButtonV2>
          <ButtonV2 type="button" variant="neutral" size="small" disabled={!valid()} onClick={save}>
            {language.t("common.save")}
          </ButtonV2>
        </div>
      </div>
    </Popover>
  )
}
