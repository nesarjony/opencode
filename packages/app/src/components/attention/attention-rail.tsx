import { createMemo, createSignal, For, Show } from "solid-js"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { IconButtonV2 } from "@opencode-ai/ui/v2/icon-button-v2"
import { Icon } from "@opencode-ai/ui/icon"
import { Icon as IconV2 } from "@opencode-ai/ui/v2/icon"
import { useAttention, type AttentionItem } from "@/context/attention"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { ServerConnection } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { showToast } from "@/utils/toast"
import "./attention-rail.css"

type PermissionAttentionItem = AttentionItem & { permission: NonNullable<AttentionItem["permission"]> }

function isPermissionAttentionItem(item: AttentionItem): item is PermissionAttentionItem {
  return !!item.permission
}

/** App-global permission queue. Questions render only in their owning session. */
export function AttentionRail() {
  const attention = useAttention()
  const language = useLanguage()

  // Questions belong to their session composer. Rendering or answering them
  // here creates a second, app-global owner that collides with Board panes.
  const queue = createMemo(() => attention.blocked().filter(isPermissionAttentionItem))
  const top = createMemo(() => queue()[0])

  /**
   * Number keys pick the nth row while the rail holds focus. Scoped to this
   * element on purpose - a global digit handler would eat keystrokes out of
   * every composer in the window.
   */
  const onKeyDown = (event: KeyboardEvent) => {
    if (!attention.expanded()) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const index = Number(event.key) - 1
    if (!Number.isInteger(index) || index < 0) return
    const row = queue()[index]
    if (!row) return
    event.preventDefault()
    const target = event.currentTarget as HTMLElement
    const body = target.querySelectorAll<HTMLElement>('[data-slot="attention-row-body"]')[index]
    body?.focus()
    body?.click()
  }

  return (
    <Show when={top()}>
      {(first) => (
        <div
          data-slot="attention-rail"
          data-expanded={attention.expanded() ? "" : undefined}
          role="region"
          aria-label={language.t("attention.rail.title")}
          onKeyDown={onKeyDown}
        >
          <Show
            when={attention.expanded()}
            fallback={
              <div data-slot="attention-rail-row">
                <AttentionRow item={first()} />
                <AttentionRailControls
                  total={queue().length}
                  expanded={false}
                  onToggle={() => attention.setExpanded(true)}
                  label={language.t("attention.rail.show")}
                />
              </div>
            }
          >
            <div data-slot="attention-rail-list">
              <div data-slot="attention-rail-head">
                <span data-slot="attention-rail-title" class="text-11-regular">
                  {queue().length === 1
                    ? language.t("attention.rail.count.one")
                    : language.t("attention.rail.count", { count: queue().length })}
                </span>
                <AttentionRailControls
                  total={queue().length}
                  expanded
                  onToggle={() => attention.setExpanded(false)}
                  label={language.t("attention.rail.hide")}
                />
              </div>
              <For each={queue()}>
                {(item) => (
                  <div data-slot="attention-rail-row">
                    <AttentionRow item={item} />
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      )}
    </Show>
  )
}

function AttentionRailControls(props: { total: number; expanded: boolean; onToggle: () => void; label: string }) {
  return (
    <div data-slot="attention-rail-controls">
      <Show when={!props.expanded && props.total > 1}>
        <span data-slot="attention-rail-count" class="text-11-regular">
          {`1/${props.total}`}
        </span>
      </Show>
      <IconButtonV2
        type="button"
        size="small"
        variant="ghost-muted"
        icon={<IconV2 name={props.expanded ? "collapse" : "expand"} />}
        aria-label={props.label}
        aria-expanded={props.expanded}
        onClick={props.onToggle}
      />
    </div>
  )
}

function AttentionRow(props: { item: PermissionAttentionItem }) {
  const attention = useAttention()
  const global = useGlobal()
  const tabs = useTabs()
  const language = useLanguage()
  const [busy, setBusy] = createSignal(false)

  const server = () => props.item.server as ServerConnection.Key

  const sdk = () => {
    const conn = global.servers.list().find((item) => ServerConnection.key(item) === server())
    if (!conn) return
    return global.ensureServerCtx(conn).sdk
  }

  const fail = (err: unknown) => {
    showToast({
      title: language.t("common.requestFailed"),
      description: err instanceof Error ? err.message : String(err),
    })
  }

  // The row disappears the moment the server drops the request, so there is no
  // success path to render - only the failure needs saying. A disconnected
  // server drops out of the registry, so the action is simply unavailable
  // rather than reported as a failed reply.
  const run = (action: (client: NonNullable<ReturnType<typeof sdk>>) => Promise<unknown>) => {
    if (busy()) return
    const client = sdk()
    if (!client) return
    setBusy(true)
    action(client)
      .catch(fail)
      .finally(() => setBusy(false))
  }

  const open = () => {
    const tab = tabs.addSessionTab({ server: server(), sessionId: props.item.sessionID })
    tabs.select(tab)
    attention.acknowledge(props.item.server, props.item.sessionID)
  }

  const title = () => props.item.title || language.t("attention.rail.untitled")

  const summary = () => props.item.permission.patterns[0] ?? props.item.permission.permission

  return (
    <>
      <button type="button" data-slot="attention-row-body" onClick={open} title={language.t("attention.rail.open")}>
        <span data-slot="attention-row-icon" data-kind={props.item.kind}>
          <Icon name="warning" size="small" />
        </span>
        <span data-slot="attention-row-title" class="text-12-medium">
          {title()}
        </span>
        <span data-slot="attention-row-tool" class="text-11-regular">
          {props.item.permission.permission}
        </span>
        <span data-slot="attention-row-summary" class="text-11-regular">
          {summary()}
        </span>
      </button>

      <div data-slot="attention-row-actions">
        <ButtonV2
          variant="ghost-muted"
          size="small"
          disabled={busy()}
          onClick={() =>
            run((client) =>
              client.api.permission.reply({
                sessionID: props.item.permission.sessionID,
                requestID: props.item.permission.id,
                reply: "reject",
              }),
            )
          }
        >
          {language.t("ui.permission.deny")}
        </ButtonV2>
        <ButtonV2
          variant="outline"
          size="small"
          disabled={busy()}
          onClick={() =>
            run((client) =>
              client.api.permission.reply({
                sessionID: props.item.permission.sessionID,
                requestID: props.item.permission.id,
                reply: "always",
              }),
            )
          }
        >
          {language.t("ui.permission.allowAlways")}
        </ButtonV2>
        <ButtonV2
          variant="neutral"
          size="small"
          disabled={busy()}
          onClick={() =>
            run((client) =>
              client.api.permission.reply({
                sessionID: props.item.permission.sessionID,
                requestID: props.item.permission.id,
                reply: "once",
              }),
            )
          }
        >
          {language.t("ui.permission.allowOnce")}
        </ButtonV2>
      </div>
    </>
  )
}
