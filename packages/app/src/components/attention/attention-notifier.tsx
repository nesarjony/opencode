import { createEffect, onCleanup } from "solid-js"
import { useAttention } from "@/context/attention"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import type { ServerConnection } from "@/context/server"
import { sessionHref } from "@/utils/session-route"

/**
 * Renders nothing. The legacy layout raises these from raw `permission.asked` /
 * `question.asked` events; the new layout has no equivalent, so this drives them
 * off the attention queue instead - one source for "who is waiting", whether it
 * is drawn as a ring, a rail row, or a system notification.
 */
export function AttentionNotifier() {
  const attention = useAttention()
  const language = useLanguage()
  const platform = usePlatform()
  const settings = useSettings()

  // Alerted once per request, not per render. Cleared when the request
  // resolves, so the same session asking again does alert again.
  const alerted = new Set<string>()

  createEffect(() => {
    const queue = attention.blocked()
    const live = new Set(queue.map((item) => item.key))
    for (const key of [...alerted]) if (!live.has(key)) alerted.delete(key)

    for (const item of queue) {
      if (alerted.has(item.key)) continue
      alerted.add(item.key)

      // Permissions and questions are separate toggles upstream and stay
      // separate here, so turning one off does not silence the other.
      const enabled = item.permission ? settings.notifications.permissions() : settings.notifications.agent()
      if (!enabled) continue

      const title = item.title || language.t("attention.rail.untitled")
      void platform.notify(
        language.t(item.permission ? "attention.notification.permission" : "attention.notification.question", {
          title,
        }),
        item.permission ? (item.permission.patterns[0] ?? item.permission.permission) : item.question?.questions[0]?.question,
        sessionHref(item.server as ServerConnection.Key, item.sessionID),
      )
    }
  })

  // A count in the tab title is the one signal that survives the window being
  // buried behind something else, and it costs no screen space when idle.
  const base = typeof document === "undefined" ? "" : document.title
  createEffect(() => {
    if (typeof document === "undefined") return
    const count = attention.count()
    document.title = count > 0 ? `(${count}) ${base}` : base
  })
  onCleanup(() => {
    if (typeof document !== "undefined") document.title = base
  })

  return null
}
