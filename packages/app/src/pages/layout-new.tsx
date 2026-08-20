import { createEffect, createSignal, on, Show, Suspense, type ParentProps } from "solid-js"
import { createStore } from "solid-js/store"
import { useLocation } from "@solidjs/router"
import { AttentionCommands } from "@/components/attention/attention-commands"
import { AttentionNotifier } from "@/components/attention/attention-notifier"
import { AttentionRail } from "@/components/attention/attention-rail"
import { DebugBar } from "@/components/debug-bar"
import { TabsInfoPopup } from "@/components/help-button"
import { Titlebar, type TitlebarUpdate } from "@/components/titlebar"
import { AttentionProvider } from "@/context/attention"
import { BoardBarContext } from "@/context/board-bar"
import { usePlatform } from "@/context/platform"
import { setV2Toast, ToastRegion } from "@/utils/toast"

export default function NewLayout(props: ParentProps) {
  const platform = usePlatform()
  const location = useLocation()
  const [state, setState] = createStore({ debugTools: true })
  const [boardBarVisible, setBoardBarVisible] = createSignal(false)

  createEffect(() => setV2Toast(true))

  const boardRoute = () => location.pathname === "/" || location.pathname.startsWith("/boards/")
  const boardBarRoute = () => location.pathname.startsWith("/boards/")
  const boardSessionRoute = () => /^\/boards\/[^/]+\/sessions\/[^/]+/.test(location.pathname)
  createEffect(
    on(
      () => location.pathname,
      (pathname) => {
        if (pathname === "/" || pathname.startsWith("/boards/")) setBoardBarVisible(false)
      },
    ),
  )

  const update: TitlebarUpdate = {
    version: () => {
      const state = platform.updater?.state()
      if (state?.status !== "ready") return
      return state.version
    },
    installing: () => platform.updater?.state().status === "installing",
    install: () => void platform.updater?.install(),
  }

  return (
    // Attention is app-wide; Board pages build their own server-backed session
    // surface instead of sharing a client-local pane inventory with the shell.
    <AttentionProvider>
      <BoardBarContext.Provider value={{ visible: boardBarVisible, setVisible: setBoardBarVisible }}>
        <div
          class="relative bg-v2-background-bg-deep flex-1 min-h-0 min-w-0 flex flex-col select-none [&_input]:select-text [&_textarea]:select-text [&_[contenteditable]]:select-text"
          style={{
            "padding-top": "env(safe-area-inset-top, 0px)",
            "padding-bottom": "env(safe-area-inset-bottom, 0px)",
          }}
        >
          <Show when={!boardRoute()}>
            <Titlebar
              update={update}
              debugTools={
                import.meta.env.DEV
                  ? { visible: state.debugTools, toggle: () => setState("debugTools", (value) => !value) }
                  : undefined
              }
            />
          </Show>
          <AttentionCommands />
          <AttentionNotifier />
          <AttentionRail />
          <Show when={boardBarRoute()}>
            <button
              type="button"
              class="fixed z-[120] flex size-8 items-center justify-center rounded-full border border-v2-border-border-muted bg-v2-background-bg-layer-01/95 text-v2-icon-icon-muted shadow-[var(--v2-elevation-raised)] backdrop-blur-md transition-[background-color,color,transform] hover:bg-v2-background-bg-layer-02 hover:text-v2-icon-icon-base active:scale-95 sm:size-7"
              classList={{
                "left-1/2 top-2 -translate-x-1/2": !boardSessionRoute() && !boardBarVisible(),
                "right-2 top-2": boardBarVisible(),
                "right-2 top-14": boardSessionRoute() && !boardBarVisible(),
              }}
              aria-label={boardBarVisible() ? "Hide Board bar" : "Show Board bar"}
              title={boardBarVisible() ? "Hide Board bar" : "Show Board bar"}
              onClick={() => setBoardBarVisible(!boardBarVisible())}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                <path
                  d={boardBarVisible() ? "M3.5 8.5 7 5l3.5 3.5" : "M3.5 5.5 7 9l3.5-3.5"}
                  stroke="currentColor"
                  stroke-width="1.25"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </button>
          </Show>
          <main class="flex-1 min-h-0 min-w-0 overflow-x-hidden flex flex-col items-start contain-strict">
            <Suspense fallback={<RouteLoading />}>{props.children}</Suspense>
          </main>
          {import.meta.env.DEV && state.debugTools && <DebugBar inline />}
          <TabsInfoPopup />
          <ToastRegion v2 />
        </div>
      </BoardBarContext.Provider>
    </AttentionProvider>
  )
}
function RouteLoading() {
  return (
    <div class="flex size-full min-h-0 flex-col bg-v2-background-bg-base p-4" aria-busy="true" aria-label="Loading">
      <div class="h-3 w-32 animate-pulse rounded bg-v2-overlay-simple-overlay-hover" />
      <div class="mt-6 space-y-3">
        <div class="h-3 w-4/5 animate-pulse rounded bg-v2-overlay-simple-overlay-hover" />
        <div class="h-3 w-3/5 animate-pulse rounded bg-v2-overlay-simple-overlay-hover" />
      </div>
      <div class="mt-auto h-16 animate-pulse rounded-xl bg-v2-background-bg-layer-01" />
    </div>
  )
}
