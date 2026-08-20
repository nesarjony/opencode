import { createMemo, For, Show } from "solid-js"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { taskAgent } from "@opencode-ai/session-ui/message-part"
import { useLanguage } from "@/context/language"
import { formatElapsed, isSettled, modelLabel, nodeElapsed, type SubagentNode } from "@/pages/session/subagents"
import { createNowClock } from "./use-now"
import "./subagent-nav.css"

type AgentList = readonly { name: string; color?: string }[]

const label = (node: SubagentNode | undefined, agents?: AgentList) =>
  (node?.agent ? taskAgent(node.agent, agents).name : undefined) ?? node?.title ?? ""

/**
 * Where you are, and everything that dispatched you to get here.
 *
 * Drilling in used to swap the transcript with no signal anywhere — the tab bar
 * still lit the parent, because titlebar.tsx folds a child route onto its
 * parent's tab. This is that signal, and at depth it is also the answer to
 * "who dispatched this": the whole chain on one line, every ancestor one tap.
 */
export function SubagentBreadcrumb(props: {
  rootTitle: string
  onRoot: () => void
  /** Root's descendants down to the current session, current last. */
  chain: readonly SubagentNode[]
  onSelect: (sessionID: string) => void
  /** The child's own title, for when the parent's roster is not loaded. */
  fallbackTitle: string
  agents?: AgentList
}) {
  const language = useLanguage()

  const current = createMemo(() => props.chain[props.chain.length - 1])
  const ancestors = createMemo(() => props.chain.slice(0, -1))
  const tone = createMemo(() => taskAgent(current()?.agent, props.agents))

  const now = createNowClock(() => {
    const node = current()
    return !!node && !isSettled(node.status)
  })

  return (
    <div
      data-slot="subagent-breadcrumb"
      style={{ "--subagent-tone": tone().v2Color ?? tone().color ?? "var(--v2-text-text-muted)" }}
    >
      <ButtonV2 type="button" variant="ghost-muted" size="small" data-slot="subagent-crumb" onClick={props.onRoot}>
        <span data-slot="subagent-breadcrumb-caret" aria-hidden="true">
          <IconV2 name="chevron-down" />
        </span>
        {props.rootTitle || language.t("subagent.parent")}
      </ButtonV2>

      <For each={ancestors()}>
        {(node) => (
          <>
            <span data-slot="subagent-breadcrumb-sep" aria-hidden="true">
              ›
            </span>
            <ButtonV2
              type="button"
              variant="ghost-muted"
              size="small"
              data-slot="subagent-crumb"
              onClick={() => props.onSelect(node.sessionID)}
            >
              {label(node, props.agents)}
            </ButtonV2>
          </>
        )}
      </For>

      <span data-slot="subagent-breadcrumb-sep" aria-hidden="true">
        ›
      </span>
      <span data-slot="subagent-breadcrumb-agent" class="text-12-medium" aria-current="page">
        {label(current(), props.agents) || props.fallbackTitle}
      </span>

      <Show when={current()}>
        {(node) => (
          <span data-slot="subagent-breadcrumb-meta" class="text-11-regular">
            <span data-slot="subagent-dot" data-status={node().status} />
            {language.t(`subagent.state.${node().status}`)}
            <Show when={modelLabel(node().model)}>
              {(model) => <span data-slot="subagent-breadcrumb-model">{model()}</span>}
            </Show>
            <Show when={nodeElapsed(node(), now())}>
              {(ms) => <span data-slot="subagent-breadcrumb-elapsed">{formatElapsed(ms())}</span>}
            </Show>
          </span>
        )}
      </Show>
    </div>
  )
}

/**
 * Sits exactly where the composer would be, and that placement is the fix.
 *
 * A subagent transcript is a finished record of work someone else did, so there
 * is nothing to send it. The region is REPLACED rather than disabled: the old
 * view mounted the composer and only gated the behaviours behind it, which left
 * New session and Open session rendering live over a control that did nothing.
 */
export function SubagentFooter(props: {
  rootTitle: string
  onRoot: () => void
  /** The session that dispatched this one; absent at the top level. */
  dispatcher?: SubagentNode
  /** Everything under the same dispatcher, in roster order. */
  siblings: readonly SubagentNode[]
  activeSessionID?: string
  onSelect: (sessionID: string) => void
  agents?: AgentList
}) {
  const language = useLanguage()

  const index = createMemo(() => props.siblings.findIndex((item) => item.sessionID === props.activeSessionID))
  const prev = createMemo(() => (index() > 0 ? props.siblings[index() - 1] : undefined))
  const next = createMemo(() => (index() >= 0 ? props.siblings[index() + 1] : undefined))

  const go = (target: SubagentNode | undefined) => {
    if (target) props.onSelect(target.sessionID)
  }

  return (
    <div data-slot="subagent-footer">
      <div data-slot="subagent-footer-up">
        {/*
          Duplicated from the breadcrumb on purpose. The breadcrumb sits at the
          top of the panel, which on a phone is the hardest place to reach
          one-handed; this is the same move in the thumb zone.
        */}
        <ButtonV2
          type="button"
          variant="outline"
          size="small"
          data-slot="subagent-footer-back"
          title={language.t("subagent.back", { title: props.rootTitle || language.t("subagent.parent") })}
          onClick={props.onRoot}
        >
          {language.t("subagent.back", { title: props.rootTitle || language.t("subagent.parent") })}
        </ButtonV2>

        {/* One tap from a doer to the vp that dispatched it. */}
        <Show when={props.dispatcher}>
          {(node) => (
            <ButtonV2
              type="button"
              variant="ghost-muted"
              size="small"
              data-slot="subagent-footer-dispatcher"
              onClick={() => go(node())}
            >
              <span data-slot="subagent-footer-up-caret" aria-hidden="true">
                <IconV2 name="chevron-down" />
              </span>
              {label(node(), props.agents)}
            </ButtonV2>
          )}
        </Show>
      </div>

      {/*
        Only when the roster is actually loaded. Arriving by deep link leaves
        the parent's transcript unfetched, and a disabled pair of arrows would
        claim there are no siblings when nobody has looked yet.
      */}
      <Show when={index() >= 0 && props.siblings.length > 1}>
        <div data-slot="subagent-footer-walk">
          <IconButtonV2
            type="button"
            size="small"
            variant="ghost-muted"
            data-slot="subagent-walk-prev"
            icon={<IconV2 name="chevron-down" />}
            aria-label={language.t("subagent.prev")}
            disabled={!prev()}
            onClick={() => go(prev())}
          />
          <span data-slot="subagent-footer-count" class="text-11-regular">
            {language.t("subagent.position", { index: index() + 1, total: props.siblings.length })}
          </span>
          <IconButtonV2
            type="button"
            size="small"
            variant="ghost-muted"
            data-slot="subagent-walk-next"
            icon={<IconV2 name="chevron-down" />}
            aria-label={language.t("subagent.next")}
            disabled={!next()}
            onClick={() => go(next())}
          />
        </div>
      </Show>
    </div>
  )
}
