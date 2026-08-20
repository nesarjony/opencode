import { createMemo } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { createSimpleContext } from "@opencode-ai/ui/context"
import { Persist, persisted } from "@/utils/persist"

/**
 * A bit of text you send often enough that typing it again is the slow part.
 *
 * Deliberately not the project's `.opencode/command/*.md` files: those are
 * authored in an editor and versioned with the repo, which is the wrong shape
 * for "keep going", "cross check again" or "don't touch biome.json" - things
 * you notice you have typed three times and want captured without leaving the
 * conversation. Project commands stay reachable through the picker; they are a
 * second source here, not the feature.
 */
export type Snippet = {
  id: string
  emoji?: string
  label: string
  body: string
  /** Pinned snippets render as chips in the bar. */
  pinned: boolean
  /** Position among pinned chips. */
  order: number
  /** Absent means every project. */
  project?: string
  /** Drives the overflow list's order. */
  usedAt?: number
}

export type SnippetInput = Pick<Snippet, "label" | "body"> & Partial<Omit<Snippet, "label" | "body" | "id">>

/** The placeholder a body uses to wrap whatever is already in the composer. */
export const INPUT_TOKEN = "{input}"

/**
 * Builds what actually gets sent.
 *
 * With the token, the snippet wraps what you typed - "the login bug" + `/fix
 * {input}` sends the whole thing. Without it, a snippet fired over existing
 * text appends rather than destroying it, because losing a half-written prompt
 * to a mis-tap is far worse than an extra line.
 */
export function applySnippet(body: string, current: string): string {
  const typed = current.trim()
  if (body.includes(INPUT_TOKEN)) return body.split(INPUT_TOKEN).join(typed)
  if (!typed) return body
  return `${typed}\n${body}`
}

/** Snippets tied to another project stay out of the way. */
export function forProject(list: readonly Snippet[], project?: string) {
  return list.filter((snippet) => !snippet.project || snippet.project === project)
}

export function barOrder(list: readonly Snippet[]) {
  return list.filter((snippet) => snippet.pinned).sort((a, b) => a.order - b.order)
}

/** Most recently fired first, so the overflow list learns without being told. */
export function overflowOrder(list: readonly Snippet[]) {
  return list
    .filter((snippet) => !snippet.pinned)
    .sort((a, b) => (b.usedAt ?? 0) - (a.usedAt ?? 0) || a.label.localeCompare(b.label))
}

/**
 * The second row: commands you pin rather than write.
 *
 * Stored as a reference, never a copy, so a renamed or deleted command stops
 * rendering instead of leaving a chip that fails when tapped. The two kinds
 * fire down different paths and cannot be collapsed into one:
 *
 * - `builtin` is in the app's command registry (`/compact`, `/model`). Sending
 *   the literal text would just post "/compact" as a message; it has to be
 *   triggered.
 * - `project` is a `.opencode/command/*.md` template. That one really is sent
 *   as text, because the server expands it.
 */
export type PinnedCommand = { kind: "builtin" | "project"; id: string }

export function commandKey(command: PinnedCommand) {
  return `${command.kind}:${command.id}`
}

export function parseCommandKey(key: string): PinnedCommand | undefined {
  const separator = key.indexOf(":")
  if (separator === -1) return undefined
  const kind = key.slice(0, separator)
  const id = key.slice(separator + 1)
  if (!id) return undefined
  if (kind !== "builtin" && kind !== "project") return undefined
  return { kind, id }
}

/** Drops pins whose command no longer exists, keeping the user's order. */
export function resolveCommands(keys: readonly string[], available: readonly PinnedCommand[]) {
  const known = new Set(available.map(commandKey))
  const seen = new Set<string>()
  const resolved: PinnedCommand[] = []
  for (const key of keys) {
    if (!known.has(key) || seen.has(key)) continue
    const command = parseCommandKey(key)
    if (!command) continue
    seen.add(key)
    resolved.push(command)
  }
  return resolved
}

export const DEFAULT_COMMANDS: readonly string[] = ["builtin:compact", "builtin:model", "builtin:new"]

export function normalizeForRepeat(text: string) {
  return text.trim().toLowerCase().replace(/\s+/g, " ")
}

/** Below this it is a typo, above it it is a one-off paste. Neither is a snippet. */
export const REPEAT_MIN_LENGTH = 3
export const REPEAT_MAX_LENGTH = 280
export const REPEAT_THRESHOLD = 3

/**
 * Finds text you have sent enough times to be worth a chip. A plain frequency
 * count over the prompt history the composer already persists - no model, no
 * request, and it can only ever propose something you actually typed.
 */
export function repeatCandidate(input: {
  history: readonly string[]
  snippets: readonly Snippet[]
  dismissed: readonly string[]
  threshold?: number
}): { text: string; count: number } | undefined {
  const threshold = input.threshold ?? REPEAT_THRESHOLD
  const taken = new Set([
    ...input.snippets.map((snippet) => normalizeForRepeat(snippet.body)),
    ...input.dismissed.map(normalizeForRepeat),
  ])

  const counts = new Map<string, { text: string; count: number }>()
  for (const entry of input.history) {
    const text = entry.trim()
    if (text.length < REPEAT_MIN_LENGTH || text.length > REPEAT_MAX_LENGTH) continue
    const key = normalizeForRepeat(text)
    if (!key || taken.has(key)) continue
    const found = counts.get(key)
    if (found) {
      found.count++
      continue
    }
    counts.set(key, { text, count: 1 })
  }

  let best: { text: string; count: number } | undefined
  for (const entry of counts.values()) {
    if (entry.count < threshold) continue
    if (!best || entry.count > best.count) best = entry
  }
  return best
}

/**
 * What the snippet row starts with. Every one is editable and deletable like
 * any other - they exist so the bar is useful on first sight rather than an
 * empty row with a plus button.
 *
 * No slash bodies here on purpose: commands belong to the second row, where
 * they are resolved from the registry and cannot go stale.
 */
export const DEFAULT_SNIPPETS: readonly Omit<Snippet, "order">[] = [
  { id: "seed:continue", emoji: "▶️", label: "Continue", body: "continue", pinned: true },
  {
    id: "seed:keep-going",
    emoji: "🚀",
    label: "Keep going",
    body: "Keep going autonomously until the whole task is done.",
    pinned: true,
  },
  { id: "seed:cross-check", emoji: "🔍", label: "Cross-check", body: "cross check again", pinned: true },
  {
    id: "seed:verify",
    emoji: "✅",
    label: "Verify strict",
    body: "Verify your work end to end. Be strict, be serious. Cite the evidence for each claim.",
    pinned: true,
  },
  {
    id: "seed:deviations",
    emoji: "🎯",
    label: "Find deviations",
    body: "Find deviations between the implementation and the PRD.",
    pinned: true,
  },
  {
    id: "seed:update-docs",
    emoji: "📝",
    label: "Update docs",
    body: "Now update our docs and make the docs the source of truth.",
    pinned: false,
  },
  {
    id: "seed:summarize",
    emoji: "🖊️",
    label: "Summarize",
    body: "Summarize your last message in exactly 3 short bullets.",
    pinned: false,
  },
  {
    id: "seed:fix-biome",
    emoji: "🔧",
    label: "Fix biome",
    body: "Continue the real fix for biome. Don't modify biome.json and don't disable rules.",
    pinned: false,
  },
]

export function seedSnippets(): Snippet[] {
  return DEFAULT_SNIPPETS.map((snippet, index) => ({ ...snippet, order: index }))
}

type SnippetState = {
  items: Snippet[]
  /** Pinned command keys, in the order they render in the second row. */
  commands: string[]
  /** Separate from an empty list, so clearing every snippet does not re-seed. */
  seeded: boolean
  /** Repeat suggestions the user said no to. */
  dismissed: string[]
}

/*
 * Whether the bar is open is deliberately NOT stored here. This store is
 * global - one list of snippets shared by every composer, which is what you
 * want for the chips themselves. Visibility is the opposite: a split window
 * holds several composers, and opening the bar in one of them must not open it
 * in the other three. It lives as a plain signal inside each composer instead.
 */

function nextOrder(items: readonly Snippet[]) {
  return items.reduce((max, snippet) => Math.max(max, snippet.order), -1) + 1
}

export const { use: useSnippets, provider: SnippetsProvider } = createSimpleContext({
  name: "Snippets",
  gate: false,
  init: () => {
    const [store, setStore] = persisted(
      Persist.global("quick.snippets"),
      createStore<SnippetState>({ items: [], commands: [], seeded: false, dismissed: [] }),
    )

    // Seeds once, after the persisted value has loaded, so a returning user's
    // edits are never overwritten by the defaults.
    const ensureSeeded = () => {
      if (store.seeded) return
      setStore(
        produce((draft) => {
          if (draft.seeded) return
          draft.seeded = true
          if (draft.items.length === 0) draft.items = seedSnippets()
          if (draft.commands.length === 0) draft.commands = [...DEFAULT_COMMANDS]
        }),
      )
    }

    function create(input: SnippetInput) {
      const snippet: Snippet = {
        id: `snip:${Date.now().toString(36)}:${Math.floor(Math.random() * 1e6).toString(36)}`,
        pinned: true,
        order: nextOrder(store.items),
        ...input,
      }
      setStore("items", (items) => [...items, snippet])
      return snippet
    }

    return {
      all: createMemo(() => store.items),
      commands: createMemo(() => store.commands),
      dismissed: createMemo(() => store.dismissed),
      ensureSeeded,
      isCommandPinned: (key: string) => store.commands.includes(key),
      toggleCommand(key: string) {
        setStore("commands", (current) =>
          current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
        )
      },
      setCommandOrder(keys: readonly string[]) {
        setStore("commands", [...keys])
      },
      create,
      update(id: string, patch: Partial<SnippetInput>) {
        setStore("items", (item) => item.id === id, patch)
      },
      remove(id: string) {
        setStore("items", (items) => items.filter((item) => item.id !== id))
      },
      togglePin(id: string) {
        setStore(
          produce((draft) => {
            const item = draft.items.find((entry) => entry.id === id)
            if (!item) return
            item.pinned = !item.pinned
            if (item.pinned) item.order = nextOrder(draft.items)
          }),
        )
      },
      /** Reorders the pinned chips to match `ids`. */
      reorder(ids: readonly string[]) {
        setStore(
          produce((draft) => {
            ids.forEach((id, index) => {
              const item = draft.items.find((entry) => entry.id === id)
              if (item) item.order = index
            })
          }),
        )
      },
      markUsed(id: string) {
        setStore("items", (item) => item.id === id, "usedAt", Date.now())
      },
      dismissRepeat(text: string) {
        const key = normalizeForRepeat(text)
        setStore("dismissed", (current) => (current.includes(key) ? current : [...current, key].slice(-50)))
      },
    }
  },
})
