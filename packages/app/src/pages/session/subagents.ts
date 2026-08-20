import type { Message, Part } from "@opencode-ai/sdk/v2/client"

/**
 * One dispatch, as the parent session recorded it.
 *
 * Every field is read off the parent's OWN task parts. Nothing is fetched from
 * the child, and that is the whole design: a session whose job is to delegate
 * accumulates dozens of dispatches, and pulling a transcript per row to render
 * a roster would cost more than the roster is worth. `tool/task.ts` already
 * writes the child session id and the model it resolved into the part's
 * metadata, so everything a row must answer — who, on what, how long, did it
 * stop — is already local.
 */
export type Subagent = {
  /** The dispatching tool part. Stable for the life of the session. */
  partID: string
  /**
   * The session that ran the task tool — the dispatcher.
   *
   * Load-bearing for the tree: a task part lives in its dispatcher's
   * transcript, so this edge is known the moment the part is read, whereas the
   * child's own `Session` record only appears once something fetches it. Trees
   * built from session records alone came out empty for exactly that reason.
   */
  dispatcherID: string
  /** The child session. Absent only in the gap before the tool reports it. */
  sessionID?: string
  /** Agent type as dispatched: "align-vp", "layer-judge". */
  agent: string
  /** The dispatcher's own one-line description. */
  description: string
  /** The full contract the subagent was handed. */
  prompt: string
  /**
   * What it actually ran on.
   *
   * Worth surfacing rather than inferring from the agent name: an org that
   * routes by cost tier can have the same agent land on different models, and
   * a dispatch that quietly went to the expensive one is exactly the thing a
   * roster should make visible.
   */
  model?: SubagentModel
  /** Launched with `background: true`, so it outlives the parent's turn. */
  background: boolean
  status: SubagentStatus
  startedAt: number
  /** Absent while still running. */
  endedAt?: number
  /** The final report, once there is one. */
  output?: string
  error?: string
}

export type SubagentModel = { providerID: string; modelID: string }

/**
 * `blocked` outranks `running` for the same reason it does in the attention
 * rail: a subagent waiting on a permission is still nominally mid-turn, and
 * reporting that as "running" hides the one state that actually needs you.
 */
export type SubagentStatus = "blocked" | "running" | "done" | "error"

const RANK: Record<SubagentStatus, number> = { blocked: 0, running: 1, error: 2, done: 3 }

export function compareStatus(a: SubagentStatus, b: SubagentStatus) {
  return RANK[a] - RANK[b]
}

export function isSettled(status: SubagentStatus) {
  return status === "done" || status === "error"
}

export type SubagentCounts = Record<SubagentStatus, number>

/** Takes anything carrying a status, so flat dispatches and tree rows both count. */
export function countByStatus(list: readonly { status: SubagentStatus }[]): SubagentCounts {
  const counts: SubagentCounts = { blocked: 0, running: 0, done: 0, error: 0 }
  for (const item of list) counts[item.status]++
  return counts
}

export type SubagentSource = {
  messages: readonly Message[] | undefined
  /** Parts keyed by message id — the shape the sync store already holds. */
  parts: Record<string, Part[] | undefined>
  /** Child sessions currently holding a permission or question request. */
  blocked?: ReadonlySet<string>
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

function text(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function readModel(value: unknown): SubagentModel | undefined {
  const model = record(value)
  const providerID = text(model.providerID)
  const modelID = text(model.modelID)
  if (!providerID && !modelID) return undefined
  return { providerID, modelID }
}

function readTaskPart(part: Part, blocked?: ReadonlySet<string>): Subagent | undefined {
  if (part.type !== "tool" || part.tool !== "task") return undefined
  const state = part.state
  // Pending means the tool call is still being streamed in — there is no child
  // session, no model and no clock yet. It becomes a row the moment it runs.
  if (state.status === "pending") return undefined

  const input = record(state.input)
  const metadata = record("metadata" in state ? state.metadata : undefined)
  const sessionID = text(metadata.sessionId) || undefined

  const status: SubagentStatus =
    state.status === "error"
      ? "error"
      : state.status === "completed"
        ? "done"
        : sessionID && blocked?.has(sessionID)
          ? "blocked"
          : "running"

  return {
    partID: part.id,
    dispatcherID: part.sessionID,
    sessionID,
    agent: text(input.subagent_type),
    description: text(input.description),
    prompt: text(input.prompt),
    model: readModel(metadata.model),
    background: metadata.background === true,
    status,
    startedAt: state.time.start,
    endedAt: "end" in state.time ? state.time.end : undefined,
    output: state.status === "completed" ? state.output : undefined,
    error: state.status === "error" ? state.error : undefined,
  }
}

export function collectSubagents(source: SubagentSource): Subagent[] {
  const found: Subagent[] = []
  for (const message of source.messages ?? []) {
    for (const part of source.parts[message.id] ?? []) {
      const subagent = readTaskPart(part, source.blocked)
      if (subagent) found.push(subagent)
    }
  }

  // A task_id can be reused to resume a subagent, which produces two parts
  // pointing at one child session. The roster answers "what is running now",
  // so the newer dispatch wins — two rows for one session would read as two
  // things happening and only one of them would be live.
  const bySession = new Map<string, Subagent>()
  const standalone: Subagent[] = []
  for (const item of found) {
    if (!item.sessionID) {
      standalone.push(item)
      continue
    }
    const existing = bySession.get(item.sessionID)
    if (!existing || item.startedAt >= existing.startedAt) bySession.set(item.sessionID, item)
  }

  // Newest first. Dispatch order never changes retroactively, so a new row
  // prepends without reordering the ones below it — a roster that reshuffles
  // under a thumb mid-scroll is worse than one that buries an old entry.
  return [...bySession.values(), ...standalone].sort((a, b) => b.startedAt - a.startedAt)
}

/**
 * How long it has been going, in the units a person actually reads.
 *
 * Seconds below a minute, minutes and seconds below an hour, hours and minutes
 * above. Never a bare millisecond count and never three units at once.
 */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}m${String(total % 60).padStart(2, "0")}s`
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`
}

/**
 * Elapsed for a row. A finished subagent reports how long it took; a live one
 * reports how long it has been going, which is why `now` is a parameter — the
 * caller owns the ticking clock so a settled row never re-renders on it.
 */
export function elapsedOf(subagent: Subagent, now: number): number {
  return (subagent.endedAt ?? now) - subagent.startedAt
}

/** The short half of a model id: "minimax/MiniMax-M3" reads as "MiniMax-M3". */
export function modelLabel(model: SubagentModel | undefined): string {
  if (!model) return ""
  return model.modelID || model.providerID
}

/** Siblings in roster order, for the prev/next walk inside a subagent. */
export function siblingIndex(list: readonly Subagent[], sessionID: string | undefined) {
  if (!sessionID) return -1
  return list.findIndex((item) => item.sessionID === sessionID)
}

/* ------------------------------------------------------------------ tree -- */

/**
 * Who dispatched whom.
 *
 * The shape comes from `parentID` on the session records, not from the task
 * parts, and that is what makes an arbitrarily deep tree affordable: a session
 * record is already in the sync store, while a task part only exists inside
 * its DISPATCHER's transcript. Reading parentage from parts would mean loading
 * one transcript per level before the tree could even be drawn.
 *
 * Verified against real data before relying on it: all 11 of a chief session's
 * task parts named a child whose `parentID` was that chief. The dispatcher and
 * the parent are the same session.
 */
export type SubagentNode = {
  sessionID: string
  /** 0 for a direct child of the root. */
  depth: number
  /** The dispatch record, when the dispatcher's transcript is loaded. */
  dispatch?: Subagent
  /** Best available label: the dispatch description, else the session title. */
  title: string
  /** Agent type. Both sources carry it, so a row is only unlabelled if neither is. */
  agent: string
  /** The dispatch's resolved model, else the child session's own. */
  model?: SubagentModel
  status: SubagentStatus
  startedAt: number
  /** When it stopped, if either source knows. Absent while still going. */
  endedAt?: number
  children: SubagentNode[]
}

type SessionLike = {
  id: string
  parentID?: string
  title: string
  agent?: string
  model?: { id: string; providerID: string }
  time: { created: number; updated?: number }
}

/**
 * The server titles a subagent session "<description> (@agent subagent)".
 *
 * A row already prints the agent in its own column, in the agent's own colour,
 * so the suffix says the same thing a second time in a worse format - and it is
 * the half that pushes the real description out of a narrow row. Stripped here
 * rather than in the renderer so the breadcrumb and the rail cannot disagree.
 */
const AGENT_SUFFIX = /\s*\(@[\w-]+ subagent\)\s*$/

export function sessionTitle(title: string | undefined): string {
  return (title ?? "").replace(AGENT_SUFFIX, "")
}

/**
 * Elapsed for a tree row, from whichever source knows.
 *
 * A dispatch record holds both ends of the clock exactly. A session record has
 * to stand in for it when the dispatcher's transcript is not loaded, and its
 * own lifespan is close enough to be worth showing: measured against the same
 * fixture, a session that ran a 40s sleep spans 44s and one that ran a single
 * command spans 3s, both within a second of what the dispatch recorded. Half
 * the rows carrying a duration and half carrying a blank reads as a bug, and
 * this is a real measurement rather than a guess at one.
 */
export function nodeElapsed(node: SubagentNode, now: number): number | undefined {
  if (node.dispatch) return elapsedOf(node.dispatch, now)
  if (!isSettled(node.status)) return now - node.startedAt
  if (node.endedAt === undefined) return undefined
  const span = node.endedAt - node.startedAt
  return span > 0 ? span : undefined
}

export type SubagentTreeSource = {
  rootID: string | undefined
  /** Every session the app knows about — the sync store's `session.data.info`. */
  sessions: Record<string, SessionLike | undefined>
  /** Dispatch records keyed by the CHILD session they created. */
  dispatches: ReadonlyMap<string, Subagent>
  blocked?: ReadonlySet<string>
  working?: ReadonlySet<string>
}

/**
 * Status for a node with no dispatch record.
 *
 * A session record carries no outcome, so the live signals decide and anything
 * else is treated as finished. Guessing "running" for a session nobody is
 * tracking would put a pulsing dot next to work that stopped hours ago.
 */
/** A session record spells the model `id`; a dispatch spells it `modelID`. */
function readSessionModel(model: SessionLike["model"]): SubagentModel | undefined {
  if (!model?.id && !model?.providerID) return undefined
  return { providerID: model.providerID ?? "", modelID: model.id ?? "" }
}

function nodeStatus(sessionID: string, source: SubagentTreeSource, dispatch?: Subagent): SubagentStatus {
  if (source.blocked?.has(sessionID)) return "blocked"
  if (source.working?.has(sessionID)) return "running"
  if (dispatch) return dispatch.status
  return "done"
}

export function buildSubagentTree(source: SubagentTreeSource): SubagentNode[] {
  const root = source.rootID
  if (!root) return []

  /*
   * Edges come from BOTH sources, and the dispatch is the one that always
   * works. A task part names its dispatcher and its child the instant it is
   * read; the child's own Session record only exists once something fetched
   * it, and nothing fetches every descendant. Building from records alone gave
   * an empty tree against real data.
   */
  const childrenOf = new Map<string, string[]>()
  const add = (parentID: string, childID: string) => {
    const list = childrenOf.get(parentID)
    if (list) {
      if (!list.includes(childID)) list.push(childID)
      return
    }
    childrenOf.set(parentID, [childID])
  }

  for (const dispatch of source.dispatches.values()) {
    if (dispatch.sessionID) add(dispatch.dispatcherID, dispatch.sessionID)
  }
  for (const session of Object.values(source.sessions)) {
    if (session?.parentID) add(session.parentID, session.id)
  }

  // A parent chain is data from a server, so it is not trusted to be acyclic.
  // Without this a cycle would recurse until the stack gave out, taking the
  // whole pane with it.
  const seen = new Set<string>([root])

  const walk = (parentID: string, depth: number): SubagentNode[] => {
    const nodes: SubagentNode[] = []
    for (const childID of childrenOf.get(parentID) ?? []) {
      if (seen.has(childID)) continue
      seen.add(childID)
      const dispatch = source.dispatches.get(childID)
      const session = source.sessions[childID]
      nodes.push({
        sessionID: childID,
        depth,
        dispatch,
        title: dispatch?.description || sessionTitle(session?.title),
        agent: dispatch?.agent || session?.agent || "",
        model: dispatch?.model ?? readSessionModel(session?.model),
        status: nodeStatus(childID, source, dispatch),
        startedAt: dispatch?.startedAt ?? session?.time.created ?? 0,
        endedAt: dispatch?.endedAt ?? session?.time.updated,
        children: walk(childID, depth + 1),
      })
    }
    // Newest first at every level, matching the flat roster it replaces.
    return nodes.sort((a, b) => b.startedAt - a.startedAt)
  }

  return walk(root, 0)
}

/** Depth of the deepest node. 0 means a flat list — draw no tree chrome for it. */
export function treeDepth(nodes: readonly SubagentNode[]): number {
  let deepest = 0
  const visit = (list: readonly SubagentNode[]) => {
    for (const node of list) {
      if (node.depth > deepest) deepest = node.depth
      visit(node.children)
    }
  }
  visit(nodes)
  return deepest
}

export type SubagentRow = SubagentNode & {
  /** True when this is the last child of its parent — draws └ instead of ├. */
  last: boolean
  /** Collapsed branches still render their own row. */
  collapsed: boolean
}

/**
 * The tree as the flat list a renderer and a keyboard walk both need.
 *
 * Rendering nested `<For>`s would make "next row" a tree traversal at every
 * keystroke; flattening once means both the DOM order and the walk order are
 * the same array, and they cannot drift.
 */
export function flattenTree(nodes: readonly SubagentNode[], collapsed?: ReadonlySet<string>): SubagentRow[] {
  const rows: SubagentRow[] = []
  const visit = (list: readonly SubagentNode[]) => {
    list.forEach((node, index) => {
      const isCollapsed = collapsed?.has(node.sessionID) === true
      rows.push({ ...node, last: index === list.length - 1, collapsed: isCollapsed })
      if (!isCollapsed) visit(node.children)
    })
  }
  visit(nodes)
  return rows
}

/** Every status in a branch, so a collapsed dispatcher still reports its work. */
export function branchCounts(node: SubagentNode): SubagentCounts {
  const counts: SubagentCounts = { blocked: 0, running: 0, done: 0, error: 0 }
  const visit = (list: readonly SubagentNode[]) => {
    for (const child of list) {
      counts[child.status]++
      visit(child.children)
    }
  }
  visit(node.children)
  return counts
}

/**
 * The chain from the root down to one session, for the breadcrumb.
 *
 * Returns the descendants only — the root is the session the breadcrumb links
 * back to and is rendered from its own record, not from this.
 */
export function ancestryOf(nodes: readonly SubagentNode[], sessionID: string | undefined): SubagentNode[] {
  if (!sessionID) return []
  const path: SubagentNode[] = []
  const find = (list: readonly SubagentNode[]): boolean => {
    for (const node of list) {
      path.push(node)
      if (node.sessionID === sessionID || find(node.children)) return true
      path.pop()
    }
    return false
  }
  return find(nodes) ? path : []
}

/** The node that dispatched this one, or undefined at the top level. */
export function dispatcherOf(nodes: readonly SubagentNode[], sessionID: string | undefined) {
  const path = ancestryOf(nodes, sessionID)
  return path.length >= 2 ? path[path.length - 2] : undefined
}

/** Siblings under the same dispatcher — what prev/next walks. */
export function siblingsOf(nodes: readonly SubagentNode[], sessionID: string | undefined): SubagentNode[] {
  const path = ancestryOf(nodes, sessionID)
  if (path.length === 0) return []
  return path.length === 1 ? [...nodes] : (path[path.length - 2]?.children ?? [])
}

/** First child, for the drill-down key. */
export function firstChildOf(nodes: readonly SubagentNode[], sessionID: string | undefined) {
  const path = ancestryOf(nodes, sessionID)
  return path[path.length - 1]?.children[0]
}

/**
 * One session's own children, rebased to start at depth 0.
 *
 * The rail answers "what did THIS session dispatch", whichever session you are
 * reading. Without the rebase a vp's doers would render indented under a parent
 * row that is not there, and the indentation would grow with how deep the vp
 * happens to sit rather than with the shape of what it launched.
 */
export function subtreeOf(nodes: readonly SubagentNode[], sessionID: string | undefined): SubagentNode[] {
  const path = ancestryOf(nodes, sessionID)
  const node = path[path.length - 1]
  return node ? rebase(node.children, 0) : []
}

function rebase(nodes: readonly SubagentNode[], depth: number): SubagentNode[] {
  return nodes.map((node) => ({ ...node, depth, children: rebase(node.children, depth + 1) }))
}
