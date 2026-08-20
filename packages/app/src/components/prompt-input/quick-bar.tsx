import { createMemo, createSignal, For, Show } from "solid-js"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { MenuV2 } from "@opencode-ai/ui/v2/menu-v2"
import { TooltipV2 } from "@opencode-ai/ui/v2/tooltip-v2"
import type { PromptInputV2Interaction } from "@opencode-ai/session-ui/v2/prompt-input/interaction"
import { DialogQuickCommands } from "@/components/dialog-quick-commands"
import { DialogQuickSnippets } from "@/components/dialog-quick-snippets"
import { QuickSnippetEditor } from "@/components/prompt-input/quick-snippet-editor"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import {
  applySnippet,
  barOrder,
  forProject,
  resolveCommands,
  useSnippets,
  type PinnedCommand,
  type Snippet,
} from "@/context/snippets"
import { QuickRepeatNudge } from "./quick-repeat-nudge"
import { QuickScroller } from "./quick-scroller"
import "./quick-bar.css"

/**
 * The two things worth one tap during a conversation, kept apart because they
 * are not the same kind of thing and do not fire the same way.
 *
 * Row one is your own text - "continue", "keep going" - which you write here
 * and which gets sent as a message. Row two is commands the app already owns,
 * pinned by reference so they cannot go stale. Mixing them was the mistake: a
 * `/compact` chip that sends its own name as a message is just a broken chip.
 *
 * The full composer keeps snippets and commands as separate rows. Board panes
 * merge them into one shelf so opening Quick Actions does not squeeze the
 * transcript out of a four-session grid.
 */
export function QuickBar(props: {
  controller: PromptInputV2Interaction
  /** Owned by the composer this bar belongs to, never shared across panes. */
  open: boolean
  /** A single shelf for compact Board panes. */
  compact?: boolean
  onClose: () => void
}) {
  const snippets = useSnippets()
  const language = useLanguage()
  const dialog = useDialog()
  const command = useCommand()
  const sync = useSync()
  const sdk = useSDK()

  snippets.ensureSeeded()

  const [editing, setEditing] = createSignal<Snippet>()
  const [panning, setPanning] = createSignal(false)

  const mine = createMemo(() => barOrder(forProject(snippets.all(), sdk().directory)))

  // Both sources, resolved live. A project command and a builtin can share a
  // name, so the kind is part of the identity everywhere.
  const available = createMemo<PinnedCommand[]>(() => [
    ...command.options
      .filter((item) => !item.disabled && item.slash && !item.id.startsWith("suggested."))
      .map((item) => ({ kind: "builtin" as const, id: item.slash! })),
    ...sync().data.command.map((item) => ({ kind: "project" as const, id: item.name })),
  ])

  const commands = createMemo(() => resolveCommands(snippets.commands(), available()))

  const write = (text: string) => {
    props.controller.onInput(text, [{ type: "text", content: text, start: 0, end: text.length }], text.length)
  }

  const send = (text: string) => {
    write(text)
    // The editor mirrors the draft on the next tick; submitting inside the same
    // one sends whatever it held before the write.
    queueMicrotask(() => props.controller.submit())
  }

  // Using a chip is the end of the errand the bar was opened for, so it puts
  // the two rows back to the conversation on its way out. The toolbar button
  // is one tap away when the next one comes up.
  const fire = (snippet: Snippet) => {
    send(applySnippet(snippet.body, props.controller.value()))
    snippets.markUsed(snippet.id)
    props.onClose()
  }

  const insert = (snippet: Snippet) => {
    write(applySnippet(snippet.body, props.controller.value()))
    props.onClose()
    props.controller.restoreFocus()
  }

  /**
   * A builtin is an action, not text. Sending its name would post "/compact" as
   * a message, so it goes through the registry the slash popover already uses.
   * A project command really is text - the server expands the template.
   */
  const runCommand = (entry: PinnedCommand) => {
    props.onClose()
    if (entry.kind === "project") {
      send(`/${entry.id} ${props.controller.value().trim()}`.trimEnd())
      return
    }
    const match = command.options.find((item) => item.slash === entry.id && !item.disabled)
    if (!match) return
    match.onSelect?.("slash")
  }

  const actions = () => (
    <div data-slot="quick-actions">
      <Show when={mine().length > 0}>
        <TooltipV2 placement="top" value={language.t("quick.save")}>
          <IconButtonV2
            type="button"
            size="small"
            variant="ghost-muted"
            data-action="quick-save"
            icon={<IconV2 name="plus" />}
            aria-label={language.t("quick.save")}
            onClick={() => setEditing({ ...blank(), body: props.controller.value().trim() })}
          />
        </TooltipV2>
      </Show>
      <MenuV2 gutter={6} modal={false} placement="top-end">
        <MenuV2.Trigger
          as={IconButtonV2}
          type="button"
          size="small"
          variant="ghost-muted"
          data-action="quick-more"
          icon={<IconV2 name="outline-dots" />}
          aria-label={language.t("quick.more")}
        />
        <MenuV2.Portal>
          <MenuV2.Content>
            <MenuV2.Item onSelect={() => dialog.show(() => <DialogQuickSnippets />)}>
              {language.t("quick.manage")}
            </MenuV2.Item>
            <MenuV2.Item onSelect={() => dialog.show(() => <DialogQuickCommands />)}>
              {language.t("quick.commands.manage")}
            </MenuV2.Item>
            <MenuV2.Separator />
            <MenuV2.Item onSelect={() => props.onClose()}>{language.t("quick.hide")}</MenuV2.Item>
          </MenuV2.Content>
        </MenuV2.Portal>
      </MenuV2>
    </div>
  )

  // Nothing at all when closed - not a collapsed strip, not a pill. Any resting
  // height here is height the conversation does not get, every turn, forever.
  return (
    <Show when={props.open}>
      <div data-slot="quick-bar" data-layout={props.compact ? "compact" : undefined}>
        <QuickRepeatNudge onSave={(text) => setEditing({ ...blank(), body: text })} />

        <Show when={props.compact && (mine().length > 0 || commands().length > 0)}>
          <div data-slot="quick-row" data-kind="compact">
            <QuickScroller label={language.t("quick.snippets.title")} dragging={setPanning}>
              <For each={mine()}>
                {(snippet) => (
                  <QuickChip
                    label={snippet.label}
                    emoji={snippet.emoji}
                    hint={snippet.body}
                    panning={panning()}
                    onFire={() => fire(snippet)}
                    actions={[
                      { label: language.t("quick.chip.insert"), onSelect: () => insert(snippet) },
                      { label: language.t("quick.chip.edit"), onSelect: () => setEditing(snippet) },
                      { label: language.t("quick.chip.unpin"), onSelect: () => snippets.togglePin(snippet.id) },
                    ]}
                  />
                )}
              </For>
              <Show when={mine().length > 0 && commands().length > 0}>
                <span data-slot="quick-separator" aria-hidden="true" />
              </Show>
              <For each={commands()}>
                {(entry) => (
                  <QuickChip
                    label={`/${entry.id}`}
                    hint={entry.kind === "project" ? language.t("quick.kind.project") : language.t("quick.kind.builtin")}
                    mono
                    kind="command"
                    panning={panning()}
                    onFire={() => runCommand(entry)}
                  />
                )}
              </For>
            </QuickScroller>
            {actions()}
          </div>
        </Show>

        <Show when={!props.compact}>
          <Show when={mine().length > 0}>
            <div data-slot="quick-row" data-kind="snippet">
              <QuickScroller label={language.t("quick.snippets.title")} dragging={setPanning}>
                <For each={mine()}>
                  {(snippet) => (
                    <QuickChip
                      label={snippet.label}
                      emoji={snippet.emoji}
                      hint={snippet.body}
                      panning={panning()}
                      onFire={() => fire(snippet)}
                      actions={[
                        { label: language.t("quick.chip.insert"), onSelect: () => insert(snippet) },
                        { label: language.t("quick.chip.edit"), onSelect: () => setEditing(snippet) },
                        { label: language.t("quick.chip.unpin"), onSelect: () => snippets.togglePin(snippet.id) },
                      ]}
                    />
                  )}
                </For>
              </QuickScroller>
              {actions()}
            </div>
          </Show>

          <Show when={commands().length > 0}>
            <div data-slot="quick-row" data-kind="command">
              <QuickScroller label={language.t("quick.commands.title")} dragging={setPanning}>
                <For each={commands()}>
                  {(entry) => (
                    <QuickChip
                      label={`/${entry.id}`}
                      hint={entry.kind === "project" ? language.t("quick.kind.project") : language.t("quick.kind.builtin")}
                      mono
                      kind="command"
                      panning={panning()}
                      onFire={() => runCommand(entry)}
                    />
                  )}
                </For>
              </QuickScroller>
            </div>
          </Show>
        </Show>

        <Show when={editing()}>
          {(target) => (
            <QuickSnippetEditor
              snippet={target().id ? target() : undefined}
              draft={target().id ? undefined : target()}
              onClose={() => setEditing(undefined)}
            />
          )}
        </Show>
      </div>
    </Show>
  )
}

function blank(): Snippet {
  return { id: "", label: "", body: "", pinned: true, order: 0 }
}

export type ChipAction = { label: string; onSelect: () => void }

/**
 * Tap fires. A long press - or a right-click, the same intent with a mouse -
 * opens the chip's own menu.
 *
 * The menu is Kobalte's context menu rather than a hand-rolled press timer.
 * It already cancels on the first pointer move, so a swipe across the row can
 * never open it, and it has no click handler at all, so a plain tap still
 * reaches the button underneath and sends.
 *
 * Actions arrive as data, not as ready-made menu items. Solid resolves context
 * from where a component was created, so items built by the parent and passed
 * down here look up `useMenuRootContext` against the parent's owner - where
 * there is no menu - and throw.
 */
function QuickChip(props: {
  label: string
  emoji?: string
  hint?: string
  mono?: boolean
  kind?: "command"
  panning?: boolean
  onFire: () => void
  actions?: ChipAction[]
}) {
  const button = (
    <ButtonV2
      type="button"
      variant="outline"
      size="small"
      data-action="quick-chip"
      data-mono={props.mono ? "" : undefined}
      data-quick-kind={props.kind}
      onClick={() => {
        // The scroller swallows the click after a drag, but a pan that ends
        // exactly on this chip is worth refusing twice.
        if (props.panning) return
        props.onFire()
      }}
    >
      <Show when={props.emoji}>
        <span data-slot="quick-chip-emoji">{props.emoji}</span>
      </Show>
      <span data-slot="quick-chip-label">{props.label}</span>
    </ButtonV2>
  )

  return (
    <Show
      when={props.actions?.length}
      fallback={
        <TooltipV2 placement="top" value={props.hint || props.label}>
          {button}
        </TooltipV2>
      }
    >
      <MenuV2.Context>
        <MenuV2.Context.Trigger as="div" data-slot="quick-chip-trigger">
          {button}
        </MenuV2.Context.Trigger>
        <MenuV2.Context.Portal>
          <MenuV2.Context.Content>
            <For each={props.actions}>
              {(action) => <MenuV2.Item onSelect={action.onSelect}>{action.label}</MenuV2.Item>}
            </For>
          </MenuV2.Context.Content>
        </MenuV2.Context.Portal>
      </MenuV2.Context>
    </Show>
  )
}
