export type Commit = {
  readonly hash: string
  readonly parents: readonly string[]
  readonly refs: readonly string[]
  readonly author: string
  readonly email: string
  readonly date: string
  readonly subject: string
  readonly body: string
}

/** Decode the record stream produced by Git.log's explicit format. */
export function parseLog(output: string): Commit[] {
  return output.split("\x1e").flatMap((record) => {
    // Git inserts a newline after the explicit separator. It is transport
    // framing, not part of the following hash.
    const normalized = record.replace(/^\r?\n/, "")
    if (!normalized.trim()) return []
    const [hash, parents, refs, author, email, date, subject, ...body] = normalized.split("\x1f")
    if (!hash) return []
    return [{
      hash,
      parents: parents?.split(" ").filter(Boolean) ?? [],
      refs: refs?.split(", ").filter(Boolean) ?? [],
      author: author ?? "",
      email: email ?? "",
      date: date ?? "",
      subject: subject ?? "",
      body: body.join("\x1f").trim(),
    }]
  })
}
