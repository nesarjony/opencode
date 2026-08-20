import { createMemo, For, Show } from "solid-js"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { taskAgent } from "@opencode-ai/session-ui/message-part"
import { useLanguage } from "@/context/language"
import {
  branchCounts,
  countByStatus,
  flattenTree,
  formatElapsed,
  isSettled,
  modelLabel,
  nodeElapsed,
  treeDepth,
  type SubagentNode,
  type SubagentRow,
} from "@/pages/session/subagents"
import { createNowClock } from "./use-now"
import "./subagent-rail.css"

/** Past this, indentation costs more width than the depth is worth showing. */
const MAX_INDENT = 3

/**
 * Everything this session dispatched, and who dispatched whom.
 *
 * A session whose job is to route reads as almost empty — a few lines of
 * reasoning wrapped around task cards, with the real work in child sessions the
 * transcript only names. This puts that work where it can be seen and reached
 * in one tap, and nests it so a vp's doers sit under the vp rather than beside
 * it.
 *
 * Tree chrome only appears when something is actually nested. Guides drawn over
 * a flat list are noise pretending to be structure.
 */
export function SubagentRail(props: {
  nodes: readonly SubagentNode[]
  agents?: readonly { name: string; color?: string }[]
  /** Owned by the session view this rail belongs to, never shared across panes. */
  open: boolean
  onToggle: () => void
  collapsed: ReadonlySet<string>
  onToggleBranch: (sessionID: string) => void
  onSelect: (sessionID: string) => void
  activeSessionID?: string
}) {
  const language = useLanguage()

  const rows = createMemo(() => flattenTree(props.nodes, props.collapsed))
  const all = createMemo(() => flattenTree(props.nodes))
  const counts = createMemo(() => countByStatus(all()))
  const nested = createMemo(() => treeDepth(props.nodes) > 0)

  const now = createNowClock(() => all().some((row) => !isSettled(row.status)))

  return (
    <Show when={all().length > 0}>
      <div data-slot="subagent-rail" data-expanded={props.open ? "" : undefined}>
        <button
          type="button"
          data-slot="subagent-rail-head"
          aria-expanded={props.open}
          aria-label={language.t(props.open ? "subagent.rail.hide" : "subagent.rail.show")}
          onClick={() => props.onToggle()}
        >
          <IconV2 name={props.open ? "collapse" : "expand"} />
          <span data-slot="subagent-rail-title" class="text-11-medium">
            {language.t("subagent.rail.title")}
          </span>
          <span data-slot="subagent-rail-counts">
            <For each={["blocked", "running", "error", "done"] as const}>
              {(status) => (
                <Show when={counts()[status] > 0}>
                  <span data-slot="subagent-count" class="text-11-regular">
                    <span data-slot="subagent-dot" data-status={status} />
                    {language.t(`subagent.status.${status}`, { count: counts()[status] })}
                  </span>
                </Show>
              )}
            </For>
          </span>
        </button>

        <Show when={props.open}>
          <div data-slot="subagent-rail-list" role="tree">
            <For each={rows()}>
              {(row) => (
                <SubagentTreeRow
                  row={row}
                  agents={props.agents}
                  now={now()}
                  nested={nested()}
                  active={row.sessionID === props.activeSessionID}
                  onSelect={props.onSelect}
                  onToggleBranch={props.onToggleBranch}
                />
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  )
}

function SubagentTreeRow(props: {
  row: SubagentRow
  agents?: readonly { name: string; color?: string }[]
  now: number
  nested: boolean
  active: boolean
  onSelect: (sessionID: string) => void
  onToggleBranch: (sessionID: string) => void
}) {
  const language = useLanguage()

  const agent = createMemo(() => taskAgent(props.row.agent, props.agents))
  const dispatch = () => props.row.dispatch
  const model = createMemo(() => modelLabel(props.row.model))
  const elapsed = createMemo(() => {
    const ms = nodeElapsed(props.row, props.now)
    return ms === undefined ? "" : formatElapsed(ms)
  })

  const hasChildren = () => props.row.children.length > 0
  const hidden = createMemo(() => {
    if (!props.row.collapsed) return 0
    const counts = branchCounts(props.row)
    return counts.blocked + counts.running + counts.done + counts.error
  })

  // Indentation stops at MAX_INDENT; past it the connector alone marks depth and
  // the breadcrumb carries the full chain. Spending half a phone's width to
  // express depth 5 is worse than not expressing it.
  const indent = () => Math.min(props.row.depth, MAX_INDENT)

  return (
    <div
      data-slot="subagent-row"
      data-status={props.row.status}
      data-active={props.active ? "" : undefined}
      role="treeitem"
      aria-level={props.row.depth + 1}
      aria-expanded={hasChildren() ? !props.row.collapsed : undefined}
      style={{
        "--subagent-indent": String(indent()),
        "--subagent-tone": agent().v2Color ?? agent().color ?? "var(--v2-text-text-muted)",
      }}
    >
      <Show when={props.nested && props.row.depth > 0}>
        <span data-slot="subagent-guide" aria-hidden="true">
          {props.row.depth > MAX_INDENT ? "⋯" : props.row.last ? "└─" : "├─"}
        </span>
      </Show>

      <button type="button" data-slot="subagent-row-body" onClick={() => props.onSelect(props.row.sessionID)}>
        <span data-slot="subagent-dot" data-status={props.row.status} />
        <span data-slot="subagent-row-main">
          <span data-slot="subagent-row-top">
            <Show when={props.row.agent}>
              <span data-slot="subagent-agent" class="text-12-medium">
                {agent().name}
              </span>
            </Show>
            <span data-slot="subagent-desc" class="text-12-regular">
              {props.row.title}
            </span>
          </span>
          <span data-slot="subagent-row-meta" class="text-11-regular">
            <Show when={model()}>
              <span data-slot="subagent-model">{model()}</span>
            </Show>
            <Show when={elapsed()}>
              <span data-slot="subagent-elapsed">{elapsed()}</span>
            </Show>
            <Show when={dispatch()?.background}>
              <span data-slot="subagent-badge">{language.t("subagent.background")}</span>
            </Show>
            <Show when={props.row.status === "error" && dispatch()?.error}>
              {(error) => <span data-slot="subagent-error">{error()}</span>}
            </Show>
          </span>
        </span>
      </button>

      {/*
        A sibling of the body rather than inside it: a button nested in a button
        is invalid, and collapsing a branch must never be one mis-tap away from
        navigating into it.
      */}
      <Show when={hasChildren()}>
        <button
          type="button"
          data-slot="subagent-branch"
          aria-label={language.t(props.row.collapsed ? "subagent.branch.expand" : "subagent.branch.collapse")}
          onClick={() => props.onToggleBranch(props.row.sessionID)}
        >
          <Show when={hidden() > 0}>
            <span data-slot="subagent-branch-count" class="text-11-regular">
              {hidden()}
            </span>
          </Show>
          <span data-slot="subagent-branch-caret" data-collapsed={props.row.collapsed ? "" : undefined}>
            <IconV2 name="chevron-down" />
          </span>
        </button>
      </Show>
    </div>
  )
}
