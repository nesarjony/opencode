import { expect, test } from "bun:test"
import { parseLog } from "./log"

test("parses Git log records without leaking record newlines into hashes", () => {
  const records = [
    "aaaaaaaa\x1fparent\x1fHEAD -> feature\x1fAda\x1fada@example.test\x1f2026-01-01T00:00:00Z\x1fFirst\x1fReason one",
    "bbbbbbbb\x1f\x1f\x1fBea\x1fbea@example.test\x1f2026-01-02T00:00:00Z\x1fSecond\x1fReason two\nwith detail",
  ].join("\x1e\n")

  expect(parseLog(`${records}\x1e`)).toEqual([
    { hash: "aaaaaaaa", parents: ["parent"], refs: ["HEAD -> feature"], author: "Ada", email: "ada@example.test", date: "2026-01-01T00:00:00Z", subject: "First", body: "Reason one" },
    { hash: "bbbbbbbb", parents: [], refs: [], author: "Bea", email: "bea@example.test", date: "2026-01-02T00:00:00Z", subject: "Second", body: "Reason two\nwith detail" },
  ])
})
