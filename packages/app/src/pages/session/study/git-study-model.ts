export type PatchFile = {
  path: string
  patch: string
  status: "A" | "D" | "M" | "R"
}

export type DiffRow = {
  kind: "add" | "delete" | "context" | "hunk" | "meta"
  text: string
  oldLine?: number
  newLine?: number
}

/** Split native Git output into independently reviewable file patches. */
export function filesFromPatch(patch: string): PatchFile[] {
  const parts = patch.split(/(?=^diff --git )/m).filter((part) => part.startsWith("diff --git "))
  return parts.map((part) => {
    const header = part.match(/^diff --git a\/(.+?) b\/(.+)$/m)
    const renamed = header?.[2] ?? header?.[1] ?? "Changed file"
    const status = part.includes("\nnew file mode ")
      ? "A"
      : part.includes("\ndeleted file mode ")
        ? "D"
        : part.includes("\nrename from ") || part.includes("\nrename to ")
          ? "R"
          : "M"
    return { path: renamed, patch: part, status }
  })
}

export function fileParts(path: string) {
  const slash = path.lastIndexOf("/")
  if (slash < 0) return { directory: "", name: path }
  return { directory: path.slice(0, slash + 1), name: path.slice(slash + 1) }
}

export function patchStats(patch: string) {
  let additions = 0
  let deletions = 0
  for (const line of patch.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions++
    if (line.startsWith("-") && !line.startsWith("---")) deletions++
  }
  return { additions, deletions }
}

/** Convert a unified patch to display rows with correct old/new line gutters. */
export function diffRows(patch: string): DiffRow[] {
  let oldLine = 0
  let newLine = 0
  return patch
    .split("\n")
    .map((text) => {
      const hunk = text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
      if (hunk) {
        oldLine = Number(hunk[1])
        newLine = Number(hunk[2])
        return { kind: "hunk", text } satisfies DiffRow
      }
      if (text.startsWith("+") && !text.startsWith("+++"))
        return { kind: "add", text, newLine: newLine++ } satisfies DiffRow
      if (text.startsWith("-") && !text.startsWith("---"))
        return { kind: "delete", text, oldLine: oldLine++ } satisfies DiffRow
      if (oldLine > 0 && newLine > 0 && !text.startsWith("\\")) {
        return { kind: "context", text, oldLine: oldLine++, newLine: newLine++ } satisfies DiffRow
      }
      return { kind: "meta", text } satisfies DiffRow
    })
    .filter((row) => {
      if (row.kind !== "meta") return true
      return !/^(diff --git|index |--- |\+\+\+ )/.test(row.text) && row.text.length > 0
    })
}
