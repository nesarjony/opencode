import { useAttention } from "@/context/attention"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useTabs } from "@/context/tabs"
import type { ServerConnection } from "@/context/server"

/**
 * Renders nothing. Lives outside the rail because the rail unmounts whenever
 * the queue empties, and a keybind that only works while something is already
 * on screen is the one case it is not needed.
 */
export function AttentionCommands() {
  const attention = useAttention()
  const command = useCommand()
  const language = useLanguage()
  const layout = useLayout()
  const tabs = useTabs()

  const current = () => {
    const route = layout.route()
    return route.type === "session" ? route.sessionId : undefined
  }

  const goNext = () => {
    const next = attention.nextAfter(current())
    if (!next) return
    const tab = tabs.addSessionTab({ server: next.server as ServerConnection.Key, sessionId: next.sessionID })
    tabs.select(tab)
  }

  command.register("attention", () => [
    {
      id: "attention.next",
      title: language.t("attention.command.next"),
      category: language.t("command.category.view"),
      keybind: "mod+shift+n",
      // Only offered when there is somewhere to go, so the palette never lists
      // an action that would silently do nothing.
      disabled: attention.count() === 0,
      onSelect: goNext,
    },
    {
      id: "attention.toggle",
      title: language.t("attention.command.toggle"),
      category: language.t("command.category.view"),
      hidden: true,
      disabled: attention.count() === 0,
      onSelect: () => attention.toggleExpanded(),
    },
  ])

  return null
}
