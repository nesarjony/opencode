import { describe, expect, test } from "bun:test"
import {
  applySnippet,
  barOrder,
  commandKey,
  DEFAULT_COMMANDS,
  DEFAULT_SNIPPETS,
  forProject,
  normalizeForRepeat,
  overflowOrder,
  parseCommandKey,
  repeatCandidate,
  REPEAT_MAX_LENGTH,
  resolveCommands,
  seedSnippets,
  type PinnedCommand,
  type Snippet,
} from "./snippets"

function snippet(patch: Partial<Snippet> & { id: string }): Snippet {
  return { label: patch.id, body: patch.id, pinned: false, order: 0, ...patch }
}

describe("applySnippet", () => {
  test("an empty composer just sends the body", () => {
    expect(applySnippet("continue", "")).toBe("continue")
  })

  test("the token wraps what was typed", () => {
    expect(applySnippet("/fix {input}", "the login bug")).toBe("/fix the login bug")
  })

  test("every occurrence of the token is filled", () => {
    expect(applySnippet("{input} - then re-check {input}", "auth")).toBe("auth - then re-check auth")
  })

  test("the token with nothing typed leaves no placeholder behind", () => {
    expect(applySnippet("/fix {input}", "")).toBe("/fix ")
  })

  // A mis-tap must never destroy a half-written prompt.
  test("without the token an existing prompt is kept and appended to", () => {
    expect(applySnippet("continue", "look at auth.ts")).toBe("look at auth.ts\ncontinue")
  })

  test("surrounding whitespace in the composer is trimmed", () => {
    expect(applySnippet("continue", "  auth  ")).toBe("auth\ncontinue")
  })
})

describe("forProject", () => {
  const list = [snippet({ id: "a" }), snippet({ id: "b", project: "/repo" }), snippet({ id: "c", project: "/other" })]

  test("unscoped snippets show everywhere", () => {
    expect(forProject(list, "/repo").map((s) => s.id)).toEqual(["a", "b"])
  })

  test("another project's snippets stay hidden", () => {
    expect(forProject(list, "/other").map((s) => s.id)).toEqual(["a", "c"])
  })

  test("with no project only unscoped snippets show", () => {
    expect(forProject(list, undefined).map((s) => s.id)).toEqual(["a"])
  })
})

describe("barOrder", () => {
  test("only pinned snippets reach the bar, in their order", () => {
    const list = [
      snippet({ id: "b", pinned: true, order: 2 }),
      snippet({ id: "loose" }),
      snippet({ id: "a", pinned: true, order: 1 }),
    ]
    expect(barOrder(list).map((s) => s.id)).toEqual(["a", "b"])
  })
})

describe("overflowOrder", () => {
  test("most recently used first", () => {
    const list = [
      snippet({ id: "old", usedAt: 100 }),
      snippet({ id: "new", usedAt: 900 }),
      snippet({ id: "pinned", pinned: true }),
    ]
    expect(overflowOrder(list).map((s) => s.id)).toEqual(["new", "old"])
  })

  test("never-used snippets fall back to alphabetical", () => {
    const list = [snippet({ id: "z", label: "zebra" }), snippet({ id: "a", label: "apple" })]
    expect(overflowOrder(list).map((s) => s.id)).toEqual(["a", "z"])
  })
})

describe("repeatCandidate", () => {
  const none = { snippets: [], dismissed: [] }

  test("proposes text sent three times", () => {
    const history = ["keep going", "look at auth", "keep going", "keep going"]
    expect(repeatCandidate({ ...none, history })).toEqual({ text: "keep going", count: 3 })
  })

  test("twice is not enough", () => {
    expect(repeatCandidate({ ...none, history: ["keep going", "keep going"] })).toBeUndefined()
  })

  test("casing and spacing do not split the count", () => {
    const history = ["Keep going", "keep  going", "KEEP GOING"]
    expect(repeatCandidate({ ...none, history })?.count).toBe(3)
  })

  test("text that is already a snippet is not proposed again", () => {
    const history = ["continue", "continue", "continue"]
    const snippets = [snippet({ id: "s", body: "Continue" })]
    expect(repeatCandidate({ ...none, snippets, history })).toBeUndefined()
  })

  test("a dismissed suggestion does not come back", () => {
    const history = ["continue", "continue", "continue"]
    expect(repeatCandidate({ ...none, history, dismissed: ["CONTINUE"] })).toBeUndefined()
  })

  test("a long paste is not a snippet", () => {
    const long = "x".repeat(REPEAT_MAX_LENGTH + 1)
    expect(repeatCandidate({ ...none, history: [long, long, long] })).toBeUndefined()
  })

  test("a stray keystroke is not a snippet", () => {
    expect(repeatCandidate({ ...none, history: ["y", "y", "y", "y"] })).toBeUndefined()
  })

  test("picks the most repeated when several qualify", () => {
    const history = ["alpha", "alpha", "alpha", "beta", "beta", "beta", "beta"]
    expect(repeatCandidate({ ...none, history })).toEqual({ text: "beta", count: 4 })
  })

  test("reports the text as typed, not normalized", () => {
    const history = ["Keep Going", "keep going", "keep going"]
    expect(repeatCandidate({ ...none, history })?.text).toBe("Keep Going")
  })

  test("empty history proposes nothing", () => {
    expect(repeatCandidate({ ...none, history: [] })).toBeUndefined()
  })
})

describe("normalizeForRepeat", () => {
  test("collapses case and whitespace", () => {
    expect(normalizeForRepeat("  Keep   Going\n")).toBe("keep going")
  })
})

describe("seedSnippets", () => {
  test("gives every default a distinct order", () => {
    const orders = seedSnippets().map((s) => s.order)
    expect(new Set(orders).size).toBe(orders.length)
  })

  test("ids are unique so a re-seed cannot duplicate", () => {
    expect(new Set(DEFAULT_SNIPPETS.map((s) => s.id)).size).toBe(DEFAULT_SNIPPETS.length)
  })

  // Commands live in their own row now, resolved from the registry. A slash
  // body here would be sent as literal text and post "/compact" as a message.
  test("no default snippet is a slash command", () => {
    for (const item of DEFAULT_SNIPPETS) expect(item.body.startsWith("/")).toBe(false)
  })

  test("some defaults are pinned so the bar is useful on first sight", () => {
    expect(seedSnippets().some((s) => s.pinned)).toBe(true)
  })
})

describe("command keys", () => {
  test("round-trips both kinds", () => {
    for (const command of [
      { kind: "builtin", id: "compact" },
      { kind: "project", id: "passport-arch" },
    ] as PinnedCommand[]) {
      expect(parseCommandKey(commandKey(command))).toEqual(command)
    }
  })

  // Project command names can contain a colon; only the first one separates.
  test("an id containing a colon survives", () => {
    expect(parseCommandKey("project:scope:build")).toEqual({ kind: "project", id: "scope:build" })
  })

  test("rejects an unknown kind", () => {
    expect(parseCommandKey("plugin:thing")).toBeUndefined()
  })

  test("rejects a missing id or separator", () => {
    expect(parseCommandKey("builtin:")).toBeUndefined()
    expect(parseCommandKey("builtin")).toBeUndefined()
  })

  // Seeding a command opencode does not register would plant a chip that fails
  // when tapped; these are the slash commands the app actually has.
  test("seeded commands are all real opencode commands", () => {
    const real = new Set(["agent", "compact", "fork", "mcp", "model", "new", "open", "redo", "share", "terminal", "undo", "unshare", "workspace"])
    for (const key of DEFAULT_COMMANDS) {
      const command = parseCommandKey(key)
      expect(command?.kind).toBe("builtin")
      expect(real.has(command!.id)).toBe(true)
    }
  })
})

describe("resolveCommands", () => {
  const available: PinnedCommand[] = [
    { kind: "builtin", id: "compact" },
    { kind: "builtin", id: "model" },
    { kind: "project", id: "passport-arch" },
  ]

  test("keeps the pinned order rather than the registry's", () => {
    const keys = ["project:passport-arch", "builtin:compact"]
    expect(resolveCommands(keys, available).map(commandKey)).toEqual(keys)
  })

  // A renamed or deleted command must stop rendering, not render a dead chip.
  test("drops pins whose command no longer exists", () => {
    const keys = ["builtin:compact", "project:deleted-one", "builtin:model"]
    expect(resolveCommands(keys, available).map(commandKey)).toEqual(["builtin:compact", "builtin:model"])
  })

  test("a duplicate pin renders once", () => {
    expect(resolveCommands(["builtin:compact", "builtin:compact"], available)).toHaveLength(1)
  })

  test("a builtin and a project command with the same name stay distinct", () => {
    const both: PinnedCommand[] = [
      { kind: "builtin", id: "review" },
      { kind: "project", id: "review" },
    ]
    expect(resolveCommands(["project:review", "builtin:review"], both).map(commandKey)).toEqual([
      "project:review",
      "builtin:review",
    ])
  })

  test("no pins resolves to nothing", () => {
    expect(resolveCommands([], available)).toEqual([])
  })
})
