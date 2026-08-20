import { createMemo, type Component } from "solid-js"
import { Dialog } from "@opencode-ai/ui/dialog"
import { List } from "@opencode-ai/ui/list"
import { Switch } from "@opencode-ai/ui/switch"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSnippets } from "@/context/snippets"
import { useSync } from "@/context/sync"

type Row = {
  key: string
  kind: "builtin" | "project"
  slash: string
  title: string
  description?: string
  pinned: boolean
}

/**
 * Picks which commands get a chip in the second row.
 *
 * Both sources are listed together because the difference only matters to the
 * code that fires them - to you they are both "a command I run a lot". They
 * are stored by reference, so nothing here copies a template that could later
 * drift from the file it came from.
 */
export const DialogQuickCommands: Component = () => {
  const snippets = useSnippets()
  const command = useCommand()
  const sync = useSync()
  const language = useLanguage()

  const rows = createMemo<Row[]>(() => {
    const builtin = command.options
      .filter((item) => !item.disabled && item.slash && !item.id.startsWith("suggested."))
      .map<Row>((item) => ({
        key: `builtin:${item.slash}`,
        kind: "builtin",
        slash: `/${item.slash}`,
        title: item.title,
        description: item.description,
        pinned: snippets.isCommandPinned(`builtin:${item.slash}`),
      }))

    const project = sync().data.command.map<Row>((item) => ({
      key: `project:${item.name}`,
      kind: "project",
      slash: `/${item.name}`,
      title: item.name,
      description: item.description,
      pinned: snippets.isCommandPinned(`project:${item.name}`),
    }))

    return [...builtin, ...project]
  })

  return (
    <Dialog
      title={language.t("quick.commands.title")}
      description={language.t("quick.commands.description", { count: snippets.commands().length })}
    >
      <List
        class="px-3"
        search={{ placeholder: language.t("common.search.placeholder"), autofocus: true }}
        emptyMessage={language.t("quick.commands.empty")}
        key={(row) => row?.key ?? ""}
        items={rows()}
        filterKeys={["slash", "title", "description"]}
        groupBy={(row) => language.t(row.kind === "builtin" ? "quick.kind.builtin" : "quick.kind.project")}
        // Built-ins first: they exist in every project, so they are the stable
        // half of the list and the one worth scanning before the repo's own.
        sortGroupsBy={(a, b) =>
          Number(b.category === language.t("quick.kind.builtin")) -
          Number(a.category === language.t("quick.kind.builtin"))
        }
        sortBy={(a, b) => a.slash.localeCompare(b.slash)}
        onSelect={(row) => row && snippets.toggleCommand(row.key)}
      >
        {(row) => (
          <div class="w-full flex items-center justify-between gap-x-3">
            <div class="flex flex-col gap-0.5 min-w-0">
              <span class="truncate font-mono">{row.slash}</span>
              <span class="text-11-regular text-text-weaker truncate">{row.description ?? row.title}</span>
            </div>
            <div onClick={(event) => event.stopPropagation()}>
              <Switch checked={snippets.isCommandPinned(row.key)} onChange={() => snippets.toggleCommand(row.key)} />
            </div>
          </div>
        )}
      </List>
    </Dialog>
  )
}
