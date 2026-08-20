import { describe, expect, test } from "bun:test"
import type { Message, Part } from "@opencode-ai/sdk/v2/client"
import {
  ancestryOf,
  branchCounts,
  buildSubagentTree,
  collectSubagents,
  compareStatus,
  countByStatus,
  dispatcherOf,
  elapsedOf,
  firstChildOf,
  flattenTree,
  formatElapsed,
  isSettled,
  modelLabel,
  nodeElapsed,
  sessionTitle,
  siblingIndex,
  siblingsOf,
  subtreeOf,
  treeDepth,
  type Subagent,
  type SubagentNode,
} from "./subagents"

const message = (id: string) => ({ id }) as Message

type TaskInput = {
  id: string
  agent?: string
  description?: string
  prompt?: string
  sessionId?: string
  model?: { providerID: string; modelID: string }
  background?: boolean
  start?: number
  end?: number
  output?: string
  error?: string
  status?: "pending" | "running" | "completed" | "error"
}

function task(input: TaskInput): Part {
  const status = input.status ?? (input.end !== undefined ? "completed" : "running")
  const metadata = {
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.model ? { model: input.model } : {}),
    ...(input.background ? { background: true } : {}),
  }
  const shared = {
    id: input.id,
    sessionID: "parent",
    messageID: "m1",
    type: "tool",
    callID: `call-${input.id}`,
    tool: "task",
  }
  const toolInput = {
    subagent_type: input.agent ?? "align-vp",
    description: input.description ?? "Re-judge acl L1",
    prompt: input.prompt ?? "INPUTS…",
  }
  if (status === "pending") {
    return { ...shared, state: { status: "pending", input: toolInput, raw: "" } } as unknown as Part
  }
  if (status === "error") {
    return {
      ...shared,
      state: {
        status: "error",
        input: toolInput,
        metadata,
        error: input.error ?? "boom",
        time: { start: input.start ?? 0, end: input.end ?? 0 },
      },
    } as unknown as Part
  }
  if (status === "completed") {
    return {
      ...shared,
      state: {
        status: "completed",
        input: toolInput,
        metadata,
        output: input.output ?? "## L1 — verdict",
        title: toolInput.description,
        time: { start: input.start ?? 0, end: input.end ?? 0 },
      },
    } as unknown as Part
  }
  return {
    ...shared,
    state: { status: "running", input: toolInput, metadata, time: { start: input.start ?? 0 } },
  } as unknown as Part
}

const source = (parts: Part[], blocked?: ReadonlySet<string>) => ({
  messages: [message("m1")],
  parts: { m1: parts },
  blocked,
})

describe("collectSubagents", () => {
  test("reads agent, model, prompt and timing off the parent's own part", () => {
    const [found] = collectSubagents(
      source([
        task({
          id: "p1",
          agent: "align-vp",
          description: "Re-judge acl L1",
          prompt: "ORACLE: ratify.py --status",
          sessionId: "ses_child",
          model: { providerID: "minimax", modelID: "MiniMax-M3" },
          start: 1000,
        }),
      ]),
    )
    expect(found).toMatchObject({
      partID: "p1",
      sessionID: "ses_child",
      agent: "align-vp",
      description: "Re-judge acl L1",
      prompt: "ORACLE: ratify.py --status",
      model: { providerID: "minimax", modelID: "MiniMax-M3" },
      background: false,
      status: "running",
      startedAt: 1000,
    })
    expect(found?.endedAt).toBeUndefined()
  })

  test("skips a pending dispatch, which has no session, model or clock yet", () => {
    expect(collectSubagents(source([task({ id: "p1", status: "pending" })]))).toEqual([])
  })

  test.each([
    { name: "running with no request", status: "running" as const, blocked: undefined, expected: "running" },
    { name: "running while blocked", status: "running" as const, blocked: "ses_child", expected: "blocked" },
    { name: "completed", status: "completed" as const, blocked: undefined, expected: "done" },
    { name: "errored", status: "error" as const, blocked: undefined, expected: "error" },
    // A finished subagent cannot be waiting on anything, so a stale request
    // must never repaint a settled row as blocked.
    { name: "completed outranks a stale request", status: "completed" as const, blocked: "ses_child", expected: "done" },
  ])("resolves status: $name", ({ status, blocked, expected }) => {
    const [found] = collectSubagents(
      source(
        [task({ id: "p1", sessionId: "ses_child", status, start: 0, end: 10 })],
        blocked ? new Set([blocked]) : undefined,
      ),
    )
    expect(found?.status).toBe(expected)
  })

  test("carries the background flag so a detached dispatch is distinguishable", () => {
    const [found] = collectSubagents(source([task({ id: "p1", sessionId: "s", background: true })]))
    expect(found?.background).toBe(true)
  })

  test("orders newest first", () => {
    const found = collectSubagents(
      source([
        task({ id: "p1", sessionId: "a", start: 100 }),
        task({ id: "p2", sessionId: "b", start: 300 }),
        task({ id: "p3", sessionId: "c", start: 200 }),
      ]),
    )
    expect(found.map((item) => item.sessionID)).toEqual(["b", "c", "a"])
  })

  test("a resumed task collapses to one row, keeping the newer dispatch", () => {
    const found = collectSubagents(
      source([
        task({ id: "p1", sessionId: "same", description: "first", start: 100, end: 150 }),
        task({ id: "p2", sessionId: "same", description: "resumed", start: 400 }),
      ]),
    )
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ partID: "p2", description: "resumed", status: "running" })
  })

  test("keeps dispatches that have no session id yet as separate rows", () => {
    const found = collectSubagents(source([task({ id: "p1", start: 1 }), task({ id: "p2", start: 2 })]))
    expect(found).toHaveLength(2)
  })

  test("ignores non-task tools and non-tool parts", () => {
    const other = { id: "x", type: "text", text: "hi" } as unknown as Part
    const bash = { ...(task({ id: "b", sessionId: "s" }) as any), tool: "bash" } as Part
    expect(collectSubagents(source([other, bash]))).toEqual([])
  })

  test("survives a message with no parts loaded", () => {
    expect(collectSubagents({ messages: [message("m1")], parts: {} })).toEqual([])
  })
})

describe("countByStatus", () => {
  test("counts every status, including the ones at zero", () => {
    const list = [
      { status: "running" },
      { status: "running" },
      { status: "blocked" },
      { status: "done" },
    ] as Subagent[]
    expect(countByStatus(list)).toEqual({ blocked: 1, running: 2, done: 1, error: 0 })
  })
})

describe("compareStatus", () => {
  test("blocked sorts ahead of running, and done sorts last", () => {
    const order = (["done", "running", "error", "blocked"] as const).slice().sort(compareStatus)
    expect(order).toEqual(["blocked", "running", "error", "done"])
  })
})

describe("isSettled", () => {
  test.each([
    { status: "done" as const, expected: true },
    { status: "error" as const, expected: true },
    { status: "running" as const, expected: false },
    { status: "blocked" as const, expected: false },
  ])("$status -> $expected", ({ status, expected }) => {
    expect(isSettled(status)).toBe(expected)
  })
})

describe("formatElapsed", () => {
  test.each([
    { ms: 0, expected: "0s" },
    { ms: -500, expected: "0s" },
    { ms: 900, expected: "0s" },
    { ms: 48_000, expected: "48s" },
    { ms: 59_999, expected: "59s" },
    { ms: 60_000, expected: "1m00s" },
    { ms: 134_000, expected: "2m14s" },
    { ms: 3_599_000, expected: "59m59s" },
    { ms: 3_600_000, expected: "1h00m" },
    { ms: 3_840_000, expected: "1h04m" },
  ])("$ms -> $expected", ({ ms, expected }) => {
    expect(formatElapsed(ms)).toBe(expected)
  })
})

describe("elapsedOf", () => {
  test("a running subagent measures against now", () => {
    expect(elapsedOf({ startedAt: 1000 } as Subagent, 4000)).toBe(3000)
  })

  test("a finished subagent reports its own duration, ignoring now", () => {
    expect(elapsedOf({ startedAt: 1000, endedAt: 2500 } as Subagent, 90_000)).toBe(1500)
  })
})

describe("modelLabel", () => {
  test.each([
    { name: "prefers the model id", model: { providerID: "minimax", modelID: "MiniMax-M3" }, expected: "MiniMax-M3" },
    { name: "falls back to the provider", model: { providerID: "minimax", modelID: "" }, expected: "minimax" },
    { name: "empty when unknown", model: undefined, expected: "" },
  ])("$name", ({ model, expected }) => {
    expect(modelLabel(model)).toBe(expected)
  })
})

describe("siblingIndex", () => {
  const list = [{ sessionID: "a" }, { sessionID: "b" }, { sessionID: "c" }] as Subagent[]

  test.each([
    { name: "finds a member", id: "b", expected: 1 },
    { name: "misses a stranger", id: "z", expected: -1 },
    { name: "misses undefined", id: undefined, expected: -1 },
  ])("$name", ({ id, expected }) => {
    expect(siblingIndex(list, id)).toBe(expected)
  })
})

// chief ─┬─ vp ─┬─ doer
//        │      └─ verifier
//        └─ git
const sess = (
  id: string,
  parentID: string | undefined,
  created: number,
  title = id,
  extra: { agent?: string; model?: { id: string; providerID: string } } = {},
) => ({
  id,
  parentID,
  title,
  time: { created },
  ...extra,
})

const SESSIONS = Object.fromEntries(
  [
    sess("chief", undefined, 0),
    sess("vp", "chief", 100, "vp session"),
    sess("doer", "vp", 200, "doer session"),
    sess("verifier", "vp", 300, "verifier session"),
    sess("git", "chief", 400, "git session"),
  ].map((s) => [s.id, s]),
)

const dispatch = (sessionID: string, dispatcherID: string, agent: string, description: string, startedAt: number) =>
  [sessionID, { sessionID, dispatcherID, agent, description, startedAt, status: "done" } as Subagent] as const

const DISPATCHES = new Map([
  dispatch("vp", "chief", "align-vp", "Re-judge acl L1", 100),
  dispatch("doer", "vp", "doer", "Fold D19", 200),
])

const tree = (over: Partial<Parameters<typeof buildSubagentTree>[0]> = {}) =>
  buildSubagentTree({ rootID: "chief", sessions: SESSIONS, dispatches: DISPATCHES, ...over })

describe("buildSubagentTree", () => {
  test("nests by parentID and orders newest first at every level", () => {
    const nodes = tree()
    expect(nodes.map((n) => n.sessionID)).toEqual(["git", "vp"])
    expect(nodes[1]?.children.map((n) => n.sessionID)).toEqual(["verifier", "doer"])
  })

  test("depth counts from the root's children", () => {
    const nodes = tree()
    expect(nodes[1]?.depth).toBe(0)
    expect(nodes[1]?.children[0]?.depth).toBe(1)
  })

  test("prefers the dispatch description over the session title", () => {
    const vp = tree()[1]
    expect(vp?.title).toBe("Re-judge acl L1")
    expect(vp?.agent).toBe("align-vp")
  })

  test("falls back to the session record when no dispatch is loaded", () => {
    const verifier = tree()[1]?.children[0]
    expect(verifier).toMatchObject({ sessionID: "verifier", title: "verifier session", agent: "", startedAt: 300 })
  })

  // Half the rows coming from dispatches and half from session records used to
  // read as two different UIs: "Tree-checker · root verify" beside the raw
  // "inventory verify (@tree-checker subagent)".
  test("carries the session's own lifespan so a settled row can still show a duration", () => {
    const nodes = buildSubagentTree({
      rootID: "chief",
      sessions: {
        chief: sess("chief", undefined, 0),
        solo: { id: "solo", parentID: "chief", title: "t", time: { created: 1000, updated: 45_000 } },
      },
      dispatches: new Map(),
    })
    expect(nodes[0]).toMatchObject({ startedAt: 1000, endedAt: 45_000 })
  })

  test("a session-only node still names its agent and model", () => {
    const nodes = buildSubagentTree({
      rootID: "chief",
      sessions: {
        chief: sess("chief", undefined, 0),
        solo: sess("solo", "chief", 10, "root verify (@tree-checker subagent)", {
          agent: "tree-checker",
          model: { id: "MiniMax-M3", providerID: "minimax" },
        }),
      },
      dispatches: new Map(),
    })
    expect(nodes[0]).toMatchObject({
      agent: "tree-checker",
      title: "root verify",
      model: { providerID: "minimax", modelID: "MiniMax-M3" },
    })
  })

  test("the dispatch outranks the session record on every shared field", () => {
    const nodes = buildSubagentTree({
      rootID: "chief",
      sessions: {
        chief: sess("chief", undefined, 0),
        vp: sess("vp", "chief", 100, "stale title (@stale subagent)", {
          agent: "stale",
          model: { id: "stale-model", providerID: "stale" },
        }),
      },
      dispatches: new Map([
        [
          "vp",
          {
            sessionID: "vp",
            dispatcherID: "chief",
            agent: "align-vp",
            description: "Re-judge acl L1",
            model: { providerID: "minimax", modelID: "MiniMax-M3" },
            startedAt: 100,
            status: "done",
          } as Subagent,
        ],
      ]),
    })
    expect(nodes[0]).toMatchObject({
      agent: "align-vp",
      title: "Re-judge acl L1",
      model: { providerID: "minimax", modelID: "MiniMax-M3" },
    })
  })

  test("live signals outrank a stale dispatch record", () => {
    expect(tree({ blocked: new Set(["doer"]) })[1]?.children[1]?.status).toBe("blocked")
    expect(tree({ working: new Set(["verifier"]) })[1]?.children[0]?.status).toBe("running")
  })

  test("a node with neither a dispatch nor a live signal reads as finished", () => {
    expect(tree()[1]?.children[0]?.status).toBe("done")
  })

  test("no root means no tree", () => {
    expect(tree({ rootID: undefined })).toEqual([])
  })

  // The regression that shipped once: session records are only present for
  // sessions something fetched, and nothing fetches every descendant. A tree
  // built from records alone came out empty against real data.
  test("builds from dispatches alone, with no session records at all", () => {
    const nodes = buildSubagentTree({ rootID: "chief", sessions: {}, dispatches: DISPATCHES })
    expect(flattenTree(nodes).map((r) => `${r.sessionID}:${r.depth}`)).toEqual(["vp:0", "doer:1"])
    expect(nodes[0]?.title).toBe("Re-judge acl L1")
  })

  test("builds from session records alone, with no dispatches", () => {
    const nodes = buildSubagentTree({ rootID: "chief", sessions: SESSIONS, dispatches: new Map() })
    expect(flattenTree(nodes).map((r) => r.sessionID)).toEqual(["git", "vp", "verifier", "doer"])
  })

  test("an edge known to both sources yields one node, not two", () => {
    const ids = flattenTree(tree()).map((r) => r.sessionID)
    expect(ids.filter((id) => id === "vp")).toHaveLength(1)
  })

  test("a dispatch with no child session yet contributes no node", () => {
    const pending = new Map([["", { sessionID: undefined, dispatcherID: "chief" } as unknown as Subagent]])
    expect(buildSubagentTree({ rootID: "chief", sessions: {}, dispatches: pending })).toEqual([])
  })

  test("a parent cycle terminates instead of recursing forever", () => {
    const cyclic = {
      chief: sess("chief", undefined, 0),
      a: sess("a", "chief", 1),
      b: sess("b", "a", 2),
    }
    // b claims a as parent and a is re-pointed at b.
    cyclic.a = sess("a", "b", 1)
    expect(() => buildSubagentTree({ rootID: "chief", sessions: cyclic, dispatches: new Map() })).not.toThrow()
  })

  test("ignores sessions belonging to another root", () => {
    const nodes = buildSubagentTree({
      rootID: "chief",
      sessions: { ...SESSIONS, stranger: sess("stranger", "someone-else", 500) },
      dispatches: new Map(),
    })
    expect(flattenTree(nodes).some((r) => r.sessionID === "stranger")).toBe(false)
  })
})

describe("treeDepth", () => {
  test("0 for a flat roster, so no tree chrome is drawn", () => {
    const flat = buildSubagentTree({
      rootID: "chief",
      sessions: { chief: sess("chief", undefined, 0), git: sess("git", "chief", 1) },
      dispatches: new Map(),
    })
    expect(treeDepth(flat)).toBe(0)
  })

  test("counts the deepest level", () => {
    expect(treeDepth(tree())).toBe(1)
  })
})

describe("flattenTree", () => {
  test("DOM order is depth-first, and marks the last child of each level", () => {
    const rows = flattenTree(tree())
    expect(rows.map((r) => `${r.sessionID}:${r.depth}:${r.last ? "last" : "-"}`)).toEqual([
      "git:0:-",
      "vp:0:last",
      "verifier:1:-",
      "doer:1:last",
    ])
  })

  test("a collapsed branch keeps its own row and hides its children", () => {
    const rows = flattenTree(tree(), new Set(["vp"]))
    expect(rows.map((r) => r.sessionID)).toEqual(["git", "vp"])
    expect(rows.find((r) => r.sessionID === "vp")?.collapsed).toBe(true)
  })
})

describe("branchCounts", () => {
  test("a collapsed dispatcher still reports the work underneath it", () => {
    const vp = tree({ blocked: new Set(["doer"]) })[1]!
    expect(branchCounts(vp)).toEqual({ blocked: 1, running: 0, done: 1, error: 0 })
  })

  test("excludes the node itself", () => {
    const git = tree()[0]!
    expect(branchCounts(git)).toEqual({ blocked: 0, running: 0, done: 0, error: 0 })
  })
})

describe("ancestryOf", () => {
  test("returns the chain of descendants down to the target", () => {
    expect(ancestryOf(tree(), "doer").map((n) => n.sessionID)).toEqual(["vp", "doer"])
  })

  test("a top-level node is its own chain", () => {
    expect(ancestryOf(tree(), "git").map((n) => n.sessionID)).toEqual(["git"])
  })

  test.each([
    { name: "unknown session", id: "nope" },
    { name: "undefined", id: undefined },
    { name: "the root itself, which is not in the tree", id: "chief" },
  ])("empty for $name", ({ id }) => {
    expect(ancestryOf(tree(), id)).toEqual([])
  })
})

describe("dispatcherOf", () => {
  test("names the session that dispatched it", () => {
    expect(dispatcherOf(tree(), "doer")?.sessionID).toBe("vp")
  })

  test("undefined at the top level, where the root is the dispatcher", () => {
    expect(dispatcherOf(tree(), "git")).toBeUndefined()
  })
})

describe("siblingsOf", () => {
  test("siblings share a dispatcher", () => {
    expect(siblingsOf(tree(), "doer").map((n) => n.sessionID)).toEqual(["verifier", "doer"])
  })

  test("top-level siblings are the root's children", () => {
    expect(siblingsOf(tree(), "git").map((n) => n.sessionID)).toEqual(["git", "vp"])
  })

  test("empty for a session outside the tree", () => {
    expect(siblingsOf(tree(), "nope")).toEqual([])
  })
})

describe("firstChildOf", () => {
  test("the drill-down target", () => {
    expect(firstChildOf(tree(), "vp")?.sessionID).toBe("verifier")
  })

  test("undefined for a leaf", () => {
    expect(firstChildOf(tree(), "doer")).toBeUndefined()
  })
})

describe("sessionTitle", () => {
  test.each([
    { name: "strips the generated agent suffix", input: "root verify (@tree-checker subagent)", expected: "root verify" },
    { name: "keeps a title that has none", input: "Survey docs tier", expected: "Survey docs tier" },
    { name: "keeps a parenthetical that is not the suffix", input: "Judge acl L3 (arch + prd)", expected: "Judge acl L3 (arch + prd)" },
    { name: "strips only the trailing one", input: "a (@x subagent) b (@y subagent)", expected: "a (@x subagent) b" },
    { name: "empty for undefined", input: undefined, expected: "" },
  ])("$name", ({ input, expected }) => {
    expect(sessionTitle(input)).toBe(expected)
  })
})

describe("nodeElapsed", () => {
  const node = (over: Partial<SubagentNode>) =>
    ({ sessionID: "s", depth: 0, title: "", agent: "", status: "done", startedAt: 1000, children: [], ...over }) as SubagentNode

  test("a dispatch record owns the clock at both ends", () => {
    const dispatch = { startedAt: 1000, endedAt: 2500 } as Subagent
    expect(nodeElapsed(node({ dispatch, startedAt: 0 }), 90_000)).toBe(1500)
  })

  test("a running session-only node times from its creation", () => {
    expect(nodeElapsed(node({ status: "running" }), 4000)).toBe(3000)
  })

  test("a blocked session-only node is still running, so it still counts", () => {
    expect(nodeElapsed(node({ status: "blocked" }), 4000)).toBe(3000)
  })

  test("a running node ignores a stale end time, because it has not ended", () => {
    expect(nodeElapsed(node({ status: "running", endedAt: 1200 }), 4000)).toBe(3000)
  })

  test.each([{ status: "done" as const }, { status: "error" as const }])(
    "a settled session-only node falls back to the session's own lifespan ($status)",
    ({ status }) => {
      expect(nodeElapsed(node({ status, endedAt: 45_000 }), 90_000)).toBe(44_000)
    },
  )

  test.each([
    { name: "no end time at all", endedAt: undefined },
    { name: "an end time before the start", endedAt: 500 },
    { name: "an end time equal to the start", endedAt: 1000 },
  ])("a settled node reports nothing rather than a nonsense span: $name", ({ endedAt }) => {
    expect(nodeElapsed(node({ status: "done", endedAt }), 90_000)).toBeUndefined()
  })
})

describe("subtreeOf", () => {
  test("a dispatcher's own children, rebased to depth 0", () => {
    const nodes = subtreeOf(tree(), "vp")
    expect(nodes.map((n) => `${n.sessionID}:${n.depth}`)).toEqual(["verifier:0", "doer:0"])
  })

  test("rebasing is recursive, so a grandchild lands at depth 1", () => {
    const deep = buildSubagentTree({
      rootID: "chief",
      sessions: { ...SESSIONS, grandchild: sess("grandchild", "doer", 500) },
      dispatches: new Map(),
    })
    expect(flattenTree(subtreeOf(deep, "vp")).map((r) => `${r.sessionID}:${r.depth}`)).toEqual([
      "verifier:0",
      "doer:0",
      "grandchild:1",
    ])
  })

  test("empty for a leaf, so no rail is drawn for one", () => {
    expect(subtreeOf(tree(), "doer")).toEqual([])
  })

  test.each([
    { name: "a session outside the tree", id: "nope" },
    { name: "undefined", id: undefined },
  ])("empty for $name", ({ id }) => {
    expect(subtreeOf(tree(), id)).toEqual([])
  })

  test("leaves the original tree untouched", () => {
    const nodes = tree()
    subtreeOf(nodes, "vp")
    expect(nodes[1]?.children[0]?.depth).toBe(1)
  })
})

describe("tree row identity", () => {
  test("every row has a unique session id, so keyed rendering is safe", () => {
    const ids = flattenTree(tree()).map((r) => r.sessionID)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test("SubagentNode children arrays are always present", () => {
    const check = (list: readonly SubagentNode[]) => {
      for (const node of list) {
        expect(Array.isArray(node.children)).toBe(true)
        check(node.children)
      }
    }
    check(tree())
  })
})
