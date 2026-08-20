import { createMemo, createSignal, Show, type Component } from "solid-js"
import { Dialog } from "@opencode-ai/ui/dialog"
import { List } from "@opencode-ai/ui/list"
import { Switch } from "@opencode-ai/ui/switch"
import { IconButton } from "@opencode-ai/ui/icon-button"
import { useLanguage } from "@/context/language"
import { useSnippets, type Snippet } from "@/context/snippets"
import { QuickSnippetEditor } from "@/components/prompt-input/quick-snippet-editor"

/**
 * The full snippet list: search, pin, reorder, delete.
 *
 * Everyday editing happens in the popover next to the chip; this exists for the
 * things a popover is bad at - finding one among many, and moving them around.
 */
export const DialogQuickSnippets: Component = () => {
  const snippets = useSnippets()
  const language = useLanguage()
  const [editing, setEditing] = createSignal<Snippet>()

  const rows = createMemo(() => {
    const pinnedFirst = [...snippets.all()]
    return pinnedFirst.sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || a.order - b.order || a.label.localeCompare(b.label),
    )
  })

  const move = (snippet: Snippet, direction: -1 | 1) => {
    const order = rows()
      .filter((item) => item.pinned)
      .map((item) => item.id)
    const index = order.indexOf(snippet.id)
    const target = index + direction
    if (index === -1 || target < 0 || target >= order.length) return
    const next = [...order]
    next.splice(target, 0, ...next.splice(index, 1))
    snippets.reorder(next)
  }

  return (
    <Dialog
      title={language.t("quick.snippets.title")}
      description={language.t("quick.snippets.description", { count: snippets.all().length })}
    >
      <List
        class="px-3"
        search={{ placeholder: language.t("common.search.placeholder"), autofocus: true }}
        emptyMessage={language.t("quick.snippets.empty")}
        key={(row) => row?.id ?? ""}
        items={rows()}
        filterKeys={["label", "body"]}
        groupBy={(row) => language.t(row.pinned ? "quick.group.bar" : "quick.group.more")}
        sortGroupsBy={(a, b) =>
          Number(b.category === language.t("quick.group.bar")) - Number(a.category === language.t("quick.group.bar"))
        }
        onSelect={(row) => row && setEditing(row)}
      >
        {(row) => (
          <div class="w-full flex items-center justify-between gap-x-3">
            <div class="flex flex-col gap-0.5 min-w-0">
              <div class="flex items-center gap-2">
                <Show when={row.emoji}>
                  <span>{row.emoji}</span>
                </Show>
                <span class="truncate">{row.label}</span>
                <Show when={row.project}>
                  <span class="text-11-regular text-text-weaker shrink-0">
                    {language.t("quick.scoped", { project: basename(row.project!) })}
                  </span>
                </Show>
              </div>
              <span class="text-11-regular text-text-weaker truncate">{row.body}</span>
            </div>
            <div class="flex items-center gap-1 shrink-0" onClick={(event) => event.stopPropagation()}>
              <Show when={row.pinned}>
                {/* The chips are a row, so earlier/later is left/right. The
                    labels stay directional-neutral for RTL. */}
                <IconButton
                  icon="chevron-left"
                  variant="ghost"
                  aria-label={language.t("quick.moveUp")}
                  onClick={() => move(row, -1)}
                />
                <IconButton
                  icon="chevron-right"
                  variant="ghost"
                  aria-label={language.t("quick.moveDown")}
                  onClick={() => move(row, 1)}
                />
              </Show>
              <Switch checked={row.pinned} onChange={() => snippets.togglePin(row.id)} />
            </div>
          </div>
        )}
      </List>

      <Show when={editing()}>
        {(snippet) => <QuickSnippetEditor snippet={snippet()} onClose={() => setEditing(undefined)} />}
      </Show>
    </Dialog>
  )
}

function basename(path: string) {
  const parts = path.split("/").filter(Boolean)
  return parts[parts.length - 1] ?? path
}
