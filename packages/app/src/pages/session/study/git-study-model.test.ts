import { describe, expect, test } from "bun:test"
import { diffRows, fileParts, filesFromPatch, patchStats } from "./git-study-model"

const patch = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -10,3 +10,4 @@ function example() {
 context
-removed
+added
+another
 tail`

describe("Git study model", () => {
  test("groups patches by changed file", () => {
    expect(
      filesFromPatch(`${patch}\ndiff --git a/src/b.ts b/src/b.ts\n@@ -1 +1 @@\n-old\n+new`).map((file) => [file.path, file.status]),
    ).toEqual([
      ["src/a.ts", "M"],
      ["src/b.ts", "M"],
    ])
  })

  test("describes changed files for compact review rows", () => {
    expect(fileParts("packages/app/src/index.ts")).toEqual({ directory: "packages/app/src/", name: "index.ts" })
    expect(fileParts("README.md")).toEqual({ directory: "", name: "README.md" })
  })

  test("counts changed lines without diff headers", () => {
    expect(patchStats(patch)).toEqual({ additions: 2, deletions: 1 })
  })

  test("removes redundant headers and tracks both line gutters", () => {
    expect(diffRows(patch)).toEqual([
      { kind: "hunk", text: "@@ -10,3 +10,4 @@ function example() {" },
      { kind: "context", text: " context", oldLine: 10, newLine: 10 },
      { kind: "delete", text: "-removed", oldLine: 11 },
      { kind: "add", text: "+added", newLine: 11 },
      { kind: "add", text: "+another", newLine: 12 },
      { kind: "context", text: " tail", oldLine: 12, newLine: 13 },
    ])
  })
})
