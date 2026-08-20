import { describe, expect, test } from "bun:test"
import type { PermissionRequest, QuestionRequest } from "@opencode-ai/sdk/v2"
import { compareKind, isActionable, resolveKind, sortQueue, type AttentionItem } from "./attention"

function permission(id: string): PermissionRequest {
  return { id, sessionID: "ses", permission: "bash", patterns: ["rm -rf build"], metadata: {} } as PermissionRequest
}

function question(): QuestionRequest {
  const one = {
    question: "Which migration strategy?",
    header: "Strategy",
    options: [{ label: "opt0", description: "" }, { label: "opt1", description: "" }],
  }
  return {
    id: "q1",
    sessionID: "ses",
    questions: [one],
  } as QuestionRequest
}

function item(patch: Partial<AttentionItem>): AttentionItem {
  return {
    key: "s:ses",
    server: "s",
    sessionID: "ses",
    kind: "blocked",
    title: "session",
    order: "per_0",
    ...patch,
  }
}

describe("resolveKind", () => {
  test("nothing pending is idle", () => {
    expect(resolveKind({})).toBe("idle")
  })

  test("a pending permission blocks", () => {
    expect(resolveKind({ permissions: [permission("p1")] })).toBe("blocked")
  })

  test("a pending question blocks", () => {
    expect(resolveKind({ questions: [question()] })).toBe("blocked")
  })

  test("empty request arrays do not block", () => {
    expect(resolveKind({ permissions: [], questions: [] })).toBe("idle")
  })

  // The bug this whole model exists to prevent: a session stopped on a prompt
  // still reports busy, and the old ring drew that as "running fine".
  test("blocked outranks working", () => {
    expect(resolveKind({ permissions: [permission("p1")], working: true, status: { type: "busy" } })).toBe("blocked")
  })

  test("blocked outranks retry", () => {
    expect(
      resolveKind({ questions: [question()], status: { type: "retry", attempt: 2, message: "429", next: 5 } }),
    ).toBe("blocked")
  })

  test("retry outranks working", () => {
    expect(resolveKind({ working: true, status: { type: "retry", attempt: 1, message: "429", next: 3 } })).toBe("retry")
  })

  test("working outranks a stale finish marker", () => {
    expect(resolveKind({ working: true, finished: true })).toBe("working")
  })

  test("an unacknowledged finish is done", () => {
    expect(resolveKind({ finished: true })).toBe("done")
  })
})

describe("isActionable", () => {
  test("only blocked needs a decision", () => {
    expect(isActionable("blocked")).toBe(true)
    for (const kind of ["retry", "working", "done", "idle"] as const) {
      expect(isActionable(kind)).toBe(false)
    }
  })
})

describe("sortQueue", () => {
  test("blocked sorts above retry", () => {
    const queue = sortQueue([item({ key: "a", kind: "retry" }), item({ key: "b", kind: "blocked" })])
    expect(queue.map((entry) => entry.key)).toEqual(["b", "a"])
  })

  // per_/que_ ids come from ascending(), so the lexicographically smaller id is
  // the older request - no clock of our own required.
  test("oldest waits first within a kind", () => {
    const queue = sortQueue([item({ key: "a", order: "per_02" }), item({ key: "b", order: "per_01" })])
    expect(queue.map((entry) => entry.key)).toEqual(["b", "a"])
  })

  test("a blocked row outranks an older retry", () => {
    const queue = sortQueue([
      item({ key: "a", kind: "retry", order: "ses_01" }),
      item({ key: "b", kind: "blocked", order: "per_99" }),
    ])
    expect(queue.map((entry) => entry.key)).toEqual(["b", "a"])
  })

  // Without the key tiebreak two same-instant requests can swap on any
  // re-render, which moves a button out from under a finger mid-tap.
  test("same-instant rows hold a stable order", () => {
    const rows = [item({ key: "b" }), item({ key: "a" }), item({ key: "c" })]
    expect(sortQueue(rows).map((entry) => entry.key)).toEqual(["a", "b", "c"])
    expect(sortQueue([...rows].reverse()).map((entry) => entry.key)).toEqual(["a", "b", "c"])
  })

  test("does not mutate the input", () => {
    const rows = [item({ key: "b" }), item({ key: "a" })]
    sortQueue(rows)
    expect(rows.map((entry) => entry.key)).toEqual(["b", "a"])
  })
})

describe("compareKind", () => {
  test("orders every kind by urgency", () => {
    const kinds = ["idle", "done", "working", "retry", "blocked"] as const
    expect([...kinds].sort(compareKind)).toEqual(["blocked", "retry", "working", "done", "idle"])
  })
})
