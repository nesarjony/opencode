import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { createSimpleContext } from "@opencode-ai/ui/context"
import type { PermissionRequest, QuestionRequest, SessionStatus } from "@opencode-ai/sdk/v2"
import { useGlobal } from "./global"
import { ServerConnection } from "./server"

/**
 * What a session wants from you, ranked by how much it wants it.
 *
 * `blocked` is the only state where the agent has actually stopped and is
 * waiting - everything else is informational. That distinction is the whole
 * point: with six panes open the question is never "what is happening" but
 * "what has stopped without me".
 */
export type AttentionKind = "blocked" | "retry" | "working" | "done" | "idle"

/** Lower sorts first. Only the actionable kinds ever reach a sorted list. */
const RANK: Record<AttentionKind, number> = {
  blocked: 0,
  retry: 1,
  working: 2,
  done: 3,
  idle: 4,
}

export function compareKind(a: AttentionKind, b: AttentionKind) {
  return RANK[a] - RANK[b]
}

/** Needs a decision from the user before the agent can continue. */
export function isActionable(kind: AttentionKind) {
  return kind === "blocked"
}

export type AttentionSource = {
  permissions?: readonly PermissionRequest[]
  questions?: readonly QuestionRequest[]
  status?: SessionStatus
  working?: boolean
  /** Set while a busy -> idle transition is still unacknowledged. */
  finished?: boolean
}

/**
 * A session is in exactly one state. Pending requests outrank everything
 * because a session can be both blocked and nominally "busy" - the model is
 * still mid-turn, it just cannot proceed - and reporting that as working is
 * precisely the failure this replaces.
 */
export function resolveKind(source: AttentionSource): AttentionKind {
  if (source.permissions?.length || source.questions?.length) return "blocked"
  if (source.status?.type === "retry") return "retry"
  if (source.working) return "working"
  if (source.finished) return "done"
  return "idle"
}

export type AttentionItem = {
  /** Stable across servers - two servers can hold the same session id. */
  key: string
  server: string
  sessionID: string
  kind: AttentionKind
  title: string
  directory?: string
  /**
   * The pending request's id. Both `per_` and `que_` ids are built from
   * `ascending()`, so they sort lexicographically by creation time - comparing
   * them puts the longest wait first without tracking clocks of our own.
   */
  order: string
  permission?: PermissionRequest
  question?: QuestionRequest
  retry?: Extract<SessionStatus, { type: "retry" }>
}

export function itemKey(server: string, sessionID: string) {
  return `${server}:${sessionID}`
}

/**
 * Sorts the queue so the top row is always the one worth answering next:
 * blocked before retrying, then oldest first. A stable key tiebreak keeps rows
 * from swapping places when two requests share a timestamp, which otherwise
 * moves a button out from under a tap on touch.
 */
export function sortQueue(items: readonly AttentionItem[]): AttentionItem[] {
  return [...items].sort((a, b) => {
    const rank = compareKind(a.kind, b.kind)
    if (rank !== 0) return rank
    if (a.order !== b.order) return a.order < b.order ? -1 : 1
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
  })
}

/**
 * How long a finished session keeps its `done` marker. Long enough to catch on
 * a glance back at the window, short enough that a wall of green never becomes
 * the resting state of the grid.
 */
export const DONE_TTL_MS = 8000

export const { use: useAttention, provider: AttentionProvider } = createSimpleContext({
  name: "Attention",
  gate: false,
  init: () => {
    const global = useGlobal()

    const contexts = createMemo(() =>
      global.servers.list().map((conn) => {
        const key = ServerConnection.key(conn)
        return { key: key as string, ctx: global.ensureServerCtx(conn) }
      }),
    )

    // Every session that is mid-turn right now, across every connected server.
    const busy = createMemo(() => {
      const keys = new Set<string>()
      for (const entry of contexts()) {
        const status = entry.ctx.sync.session.data.session_status
        for (const sessionID of Object.keys(status)) {
          if ((status[sessionID]?.type ?? "idle") === "idle") continue
          keys.add(itemKey(entry.key, sessionID))
        }
      }
      return keys
    })

    const [done, setDone] = createSignal<ReadonlySet<string>>(new Set())
    const timers = new Map<string, ReturnType<typeof setTimeout>>()

    function clearDone(key: string) {
      const timer = timers.get(key)
      if (timer !== undefined) {
        clearTimeout(timer)
        timers.delete(key)
      }
      setDone((current) => {
        if (!current.has(key)) return current
        const next = new Set(current)
        next.delete(key)
        return next
      })
    }

    function markDone(key: string) {
      const existing = timers.get(key)
      if (existing !== undefined) clearTimeout(existing)
      timers.set(
        key,
        setTimeout(() => clearDone(key), DONE_TTL_MS),
      )
      setDone((current) => (current.has(key) ? current : new Set(current).add(key)))
    }

    onCleanup(() => {
      timers.forEach((timer) => clearTimeout(timer))
      timers.clear()
    })

    // "Just finished" is an edge, not a state. By the time any render reads the
    // store the session is simply idle again, indistinguishable from one that
    // never ran - so the transition has to be caught by diffing the busy set.
    let previous = new Set<string>()
    createEffect(() => {
      const current = busy()
      for (const key of previous) if (!current.has(key)) markDone(key)
      previous = current
    })

    const queue = createMemo(() => {
      const items = new Map<string, AttentionItem>()

      for (const entry of contexts()) {
        const data = entry.ctx.sync.session.data

        const describe = (sessionID: string) => {
          const session = data.info[sessionID] ?? entry.ctx.sync.session.lineage.peek(sessionID)?.session
          return { title: session?.title ?? "", directory: session?.directory }
        }

        // A session can hold a permission and a question at once. It still gets
        // one row - two rows for one session would read as two things to do and
        // the second would be dead until the first is answered anyway.
        for (const [sessionID, requests] of Object.entries(data.permission)) {
          const request = requests?.[0]
          if (!request) continue
          const key = itemKey(entry.key, sessionID)
          items.set(key, {
            key,
            server: entry.key,
            sessionID,
            kind: "blocked",
            order: request.id,
            permission: request,
            ...describe(sessionID),
          })
        }

        for (const [sessionID, requests] of Object.entries(data.question)) {
          const request = requests?.[0]
          if (!request) continue
          const key = itemKey(entry.key, sessionID)
          if (items.has(key)) continue
          items.set(key, {
            key,
            server: entry.key,
            sessionID,
            kind: "blocked",
            order: request.id,
            question: request,
            ...describe(sessionID),
          })
        }

        for (const [sessionID, status] of Object.entries(data.session_status)) {
          if (status?.type !== "retry") continue
          const key = itemKey(entry.key, sessionID)
          if (items.has(key)) continue
          items.set(key, {
            key,
            server: entry.key,
            sessionID,
            kind: "retry",
            // No request to order by; the session id is ascending too, so this
            // still sorts oldest-first among retries.
            order: sessionID,
            retry: status,
            ...describe(sessionID),
          })
        }
      }

      return sortQueue([...items.values()])
    })

    const blocked = createMemo(() => queue().filter((item) => isActionable(item.kind)))

    // Lives here rather than in the rail so a keybind can drive it and so the
    // choice survives the rail unmounting every time the queue empties.
    const [expanded, setExpanded] = createSignal(false)

    function kindFor(server: string, sessionID: string): AttentionKind {
      const key = itemKey(server, sessionID)
      const match = queue().find((item) => item.key === key)
      if (match) return match.kind
      if (busy().has(key)) return "working"
      if (done().has(key)) return "done"
      return "idle"
    }

    /**
     * The queue entry to jump to from `sessionID`. Repeated presses walk the
     * queue rather than bouncing between the same two rows, and a session that
     * is not itself blocked starts from the top.
     */
    function nextAfter(sessionID?: string) {
      const list = blocked()
      if (list.length === 0) return
      if (!sessionID) return list[0]
      const index = list.findIndex((item) => item.sessionID === sessionID)
      if (index === -1) return list[0]
      return list[(index + 1) % list.length]
    }

    return {
      queue,
      blocked,
      count: createMemo(() => blocked().length),
      expanded,
      setExpanded,
      toggleExpanded: () => setExpanded((value) => !value),
      kindFor,
      nextAfter,
      itemFor(server: string, sessionID: string) {
        const key = itemKey(server, sessionID)
        return queue().find((item) => item.key === key)
      },
      /** Drops the `done` flash early - the user has seen the pane. */
      acknowledge(server: string, sessionID: string) {
        clearDone(itemKey(server, sessionID))
      },
    }
  },
})
