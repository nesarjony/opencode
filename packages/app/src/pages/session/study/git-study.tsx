import { createInfiniteQuery, createQuery, useMutation, useQueryClient } from "@tanstack/solid-query"
import { Icon } from "@opencode-ai/ui/icon"
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { useSearchParams } from "@solidjs/router"
import { useServerSDK } from "@/context/server-sdk"
import { diffRows, fileParts, filesFromPatch, patchStats } from "./git-study-model"

type StudySearch = { study?: string; commit?: string; parent?: string; layout?: "chat-top" }

function shortHash(hash: string) {
  return hash.slice(0, 10)
}

function formatCommitDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date)
}

function DiffPatch(props: { patch: string; loading: boolean }) {
  return (
    <Show when={props.patch.length > 0} fallback={<span>{props.loading ? "Loading change…" : "No file changes"}</span>}>
      <code class="block min-w-0 font-mono">
        <For each={diffRows(props.patch)}>
          {(row) => (
            <span
              class="grid min-w-0 grid-cols-[28px_28px_minmax(0,1fr)] border-l-2 border-transparent sm:grid-cols-[32px_32px_minmax(0,1fr)]"
              classList={{
                "git-study-diff-add": row.kind === "add",
                "git-study-diff-delete": row.kind === "delete",
                "git-study-diff-hunk my-1 py-0.5": row.kind === "hunk",
                "text-v2-text-text-muted": row.kind === "context",
                "text-v2-text-text-faint": row.kind === "meta",
              }}
            >
              <span class="select-none px-1 text-right text-[9px] tabular-nums text-v2-text-text-faint/70 sm:text-[10px]">
                {row.oldLine ?? ""}
              </span>
              <span class="select-none border-r border-v2-border-border-muted px-1 text-right text-[9px] tabular-nums text-v2-text-text-faint/70 sm:text-[10px]">
                {row.newLine ?? ""}
              </span>
              <span class="min-w-0 whitespace-pre-wrap break-words px-2 md:whitespace-pre">{row.text || " "}</span>
            </span>
          )}
        </For>
      </code>
    </Show>
  )
}

function heightKey() {
  return `opencode:board-git-study-height:${typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches ? "desktop" : "mobile"}`
}

function storedHeight() {
  if (typeof window === "undefined") return 52
  const value = Number(window.localStorage.getItem(heightKey()))
  return Number.isFinite(value) && value >= 28 && value <= 78 ? value : 52
}

/**
 * A read-only Git study surface. Its client is explicitly bound to a Board
 * workspace target, while the chat below remains bound to Session.directory.
 */
export function BoardGitStudy(props: {
  boardID: string
  sessionID: string
  directory: string
  position: "top" | "bottom"
}) {
  const serverSDK = useServerSDK()
  const queryClient = useQueryClient()
  const [search, setSearch] = useSearchParams<StudySearch>()
  const [height, setHeight] = createSignal(storedHeight())
  const [activeFile, setActiveFile] = createSignal<string>()
  const [settingsOpen, setSettingsOpen] = createSignal(false)
  const [pickerOpen, setPickerOpen] = createSignal(false)
  const [commitFilter, setCommitFilter] = createSignal("")
  let historyPane: HTMLElement | undefined
  let reviewPane: HTMLElement | undefined
  let pickerRoot: HTMLDivElement | undefined
  let pickerInput: HTMLInputElement | undefined
  const client = createMemo(() => serverSDK().createClient({ directory: props.directory, throwOnError: true }))
  const history = createInfiniteQuery(() => ({
    queryKey: ["board-git-history", serverSDK().scope, props.directory] as const,
    queryFn: ({ pageParam, signal }) =>
      client()
        .vcs.history({ limit: "40", offset: String(pageParam) }, { signal })
        .then((result) => {
          if (!result.data) throw new Error("Git history returned no data")
          return result.data
        }),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.hasMore ? page.offset + page.items.length : undefined),
    retry: false,
  }))
  const workspaces = createQuery(() => ({
    queryKey: ["board-workspaces", serverSDK().scope, props.boardID] as const,
    queryFn: () =>
      serverSDK()
        .client.board.workspaces({ boardID: props.boardID })
        .then((result) => result.data ?? []),
    retry: false,
  }))
  const selectedWorkspace = createQuery(() => ({
    queryKey: ["board-session-workspace", serverSDK().scope, props.boardID, props.sessionID] as const,
    queryFn: () =>
      serverSDK()
        .client.board.sessionWorkspace({ boardID: props.boardID, sessionID: props.sessionID })
        .then((result) => result.data),
    retry: false,
  }))
  const setWorkspace = useMutation(() => ({
    mutationFn: (workspaceID?: string) =>
      serverSDK().client.board.setSessionWorkspace({ boardID: props.boardID, sessionID: props.sessionID, workspaceID }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["board-session-workspace", serverSDK().scope, props.boardID, props.sessionID],
      })
    },
  }))
  const commits = createMemo(() => history.data?.pages.flatMap((page) => page.items) ?? [])
  const filteredCommits = createMemo(() => {
    const needle = commitFilter().trim().toLowerCase()
    if (!needle) return commits()
    return commits().filter((commit) =>
      [commit.subject, commit.hash, commit.author, ...commit.refs].some((value) => value.toLowerCase().includes(needle)),
    )
  })
  const selected = createMemo(() => commits().find((commit) => commit.hash === search.commit) ?? commits()[0])
  const parent = createMemo(() => {
    const commit = selected()
    if (!commit) return undefined
    return commit.parents.includes(search.parent ?? "") ? search.parent : commit.parents[0]
  })
  const patch = createQuery(() => {
    const commit = selected()
    return {
      enabled: Boolean(commit),
      queryKey: ["board-git-patch", serverSDK().scope, props.directory, commit?.hash, parent()] as const,
      queryFn: () =>
        client()
          .vcs.commit.patch({ commit: commit!.hash, parent: parent(), context: "3" })
          .then((result) => result.data),
      retry: false,
    }
  })
  const files = createMemo(() => filesFromPatch(patch.data?.patch ?? ""))
  const stats = createMemo(() => patchStats(patch.data?.patch ?? ""))
  const currentFile = createMemo(() => files().find((file) => file.path === activeFile()) ?? files()[0])

  createEffect(() => {
    const commit = selected()
    if (!commit || search.commit === commit.hash) return
    // Search-param writes are patches. Spreading Solid Router's reactive
    // params proxy can race a navigation and drop an unrelated key (notably
    // `layout`), which made the Swap control appear to do nothing.
    setSearch({ study: "git", commit: commit.hash, parent: commit.parents[0] })
  })
  onMount(() => window.localStorage.setItem(heightKey(), String(height())))
  createEffect(() => {
    window.localStorage.setItem(heightKey(), String(height()))
  })
  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      )
        return
      if (!(event.ctrlKey || event.metaKey) || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return
      const offset = event.key === "ArrowDown" ? 1 : -1
      if ((offset < 0 && !hasNewer()) || (offset > 0 && !hasOlder())) return
      event.preventDefault()
      void moveCommit(offset)
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))
  })
  createEffect(() => {
    if (!pickerOpen()) return
    queueMicrotask(() => pickerInput?.focus())
    const close = (event: MouseEvent) => {
      if (!pickerRoot?.contains(event.target as Node)) setPickerOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      setPickerOpen(false)
      setCommitFilter("")
    }
    window.addEventListener("mousedown", close)
    window.addEventListener("keydown", escape)
    onCleanup(() => {
      window.removeEventListener("mousedown", close)
      window.removeEventListener("keydown", escape)
    })
  })

  const resize = (event: PointerEvent) => {
    event.preventDefault()
    const start = event.clientY
    const initial = height()
    const move = (next: PointerEvent) => {
      const ratio = initial + ((next.clientY - start) / window.innerHeight) * 100
      setHeight(Math.max(28, Math.min(78, ratio)))
    }
    const end = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", end)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", end, { once: true })
  }
  const choose = (hash: string) => {
    const commit = commits().find((item) => item.hash === hash)
    setPickerOpen(false)
    setCommitFilter("")
    setSearch({ study: "git", commit: hash, parent: commit?.parents[0] })
  }
  async function moveCommit(offset: number) {
    const items = commits()
    const index = items.findIndex((commit) => commit.hash === selected()?.hash)
    const next = items[index + offset]
    if (next) return choose(next.hash)
    if (offset < 1 || !history.hasNextPage || history.isFetchingNextPage) return
    const result = await history.fetchNextPage()
    const loaded = result.data?.pages.flatMap((page) => page.items) ?? []
    const older = loaded[index + offset]
    if (older) choose(older.hash)
  }
  const resizeBy = (amount: number) => setHeight((current) => Math.max(28, Math.min(78, current + amount)))

  const activeIndex = createMemo(() => commits().findIndex((item) => item.hash === selected()?.hash))
  const commitCount = createMemo(() => commits().length)
  const hasNewer = createMemo(() => activeIndex() > 0)
  const hasOlder = createMemo(
    () => activeIndex() >= 0 && (activeIndex() < commitCount() - 1 || Boolean(history.hasNextPage)),
  )
  const positionLabel = createMemo(() =>
    activeIndex() < 0 ? "No commit" : `${activeIndex() + 1} of ${commitCount()}${history.hasNextPage ? "+" : ""}`,
  )

  createEffect(() => {
    const hash = selected()?.hash
    if (!hash) return
    setActiveFile(undefined)
    queueMicrotask(() => {
      reviewPane?.scrollTo({ top: 0 })
      historyPane?.querySelector<HTMLElement>(`[data-commit-hash="${hash}"]`)?.scrollIntoView({ block: "nearest" })
    })
    const items = commits()
    const index = items.findIndex((item) => item.hash === hash)
    for (const neighbor of [items[index - 1], items[index + 1]]) {
      if (!neighbor) continue
      const neighborParent = neighbor.parents[0]
      void queryClient.prefetchQuery({
        queryKey: ["board-git-patch", serverSDK().scope, props.directory, neighbor.hash, neighborParent] as const,
        queryFn: () =>
          client()
            .vcs.commit.patch({ commit: neighbor.hash, parent: neighborParent, context: "3" })
            .then((result) => result.data),
        staleTime: 60_000,
      })
    }
  })
  onMount(() => {
    const alignHistory = () => {
      const hash = selected()?.hash
      if (!hash) return
      historyPane?.querySelector<HTMLElement>(`[data-commit-hash="${hash}"]`)?.scrollIntoView({ block: "nearest" })
    }
    window.addEventListener("resize", alignHistory)
    onCleanup(() => window.removeEventListener("resize", alignHistory))
  })

  return (
    <section
      class="relative flex shrink-0 flex-col overflow-visible border-b border-v2-border-border-muted bg-v2-background-bg-base"
      classList={{
        "order-2": props.position === "bottom",
        "z-[90]": pickerOpen() || settingsOpen(),
        "z-20": !pickerOpen() && !settingsOpen(),
      }}
      style={{ height: `${height()}%` }}
      aria-label="Git commit study"
    >
      <header class="relative z-40 shrink-0 border-b border-v2-border-border-muted bg-v2-background-bg-base">
        <div class="flex h-10 items-center gap-0.5 px-2 sm:gap-1 sm:px-3">
          <div class="mr-1 hidden min-w-0 items-center gap-2 md:flex">
            <Icon name="branch" size="small" class="shrink-0 text-v2-icon-icon-muted" />
            <span class="text-[12px] font-[600] text-v2-text-text-base">Commit study</span>
            <span
              class="rounded bg-v2-background-bg-layer-01 px-1.5 py-0.5 text-[10px] tabular-nums text-v2-text-text-muted"
              aria-live="polite"
            >
              {positionLabel()}
            </span>
          </div>
          <button
            type="button"
            aria-label="Newer commit"
            title="Newer commit"
            class="flex size-8 shrink-0 items-center justify-center rounded-md text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-30"
            disabled={!hasNewer()}
            onClick={() => moveCommit(-1)}
          >
            <Icon name="chevron-left" size="small" />
          </button>
          <div ref={pickerRoot} class="relative min-w-0 flex-1 md:hidden">
            <button
              type="button"
              aria-label="Choose commit"
              aria-haspopup="listbox"
              aria-expanded={pickerOpen()}
              class="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-v2-border-border-muted bg-v2-background-bg-layer-01 px-2 text-left outline-none hover:bg-v2-background-bg-layer-02 focus-visible:border-v2-border-border-focus aria-expanded:border-v2-border-border-focus"
              onClick={() => {
                setSettingsOpen(false)
                setPickerOpen(!pickerOpen())
              }}
            >
              <span class="shrink-0 rounded bg-v2-background-bg-layer-02 px-1.5 py-0.5 text-[9px] font-[600] tabular-nums text-v2-text-text-muted">
                {activeIndex() + 1}/{commitCount()}{history.hasNextPage ? "+" : ""}
              </span>
              <span class="min-w-0 flex-1 truncate text-[11px] font-[550] text-v2-text-text-base">
                {selected()?.subject || "Choose commit"}
              </span>
              <Icon name="chevron-down" size="small" class="shrink-0 text-v2-icon-icon-muted" />
            </button>
            <Show when={pickerOpen()}>
              <div
                class="absolute left-[-35px] top-9 z-[70] w-[calc(100vw-16px)] max-w-[420px] overflow-hidden rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 shadow-[var(--v2-elevation-floating)]"
                role="listbox"
                aria-label="Commit history"
              >
                <div class="border-b border-v2-border-border-muted p-2">
                  <div>
                    <input
                      ref={pickerInput}
                      type="search"
                      aria-label="Filter commits"
                      placeholder="Find by message, hash, author, or branch"
                      class="h-8 w-full rounded-md border border-v2-border-border-muted bg-v2-background-bg-base px-2.5 text-[11px] text-v2-text-text-base outline-none placeholder:text-v2-text-text-faint focus:border-v2-border-border-focus"
                      value={commitFilter()}
                      onInput={(event) => setCommitFilter(event.currentTarget.value)}
                    />
                  </div>
                </div>
                <div class="git-study-scroll max-h-[min(52vh,420px)] overflow-y-auto p-1.5">
                  <For each={filteredCommits()}>
                    {(commit) => {
                      const originalIndex = () => commits().findIndex((item) => item.hash === commit.hash)
                      const active = () => selected()?.hash === commit.hash
                      return (
                        <button
                          type="button"
                          role="option"
                          aria-selected={active()}
                          class="relative flex min-h-12 w-full min-w-0 items-start gap-2 rounded-md border-l-2 border-l-transparent px-2 py-1.5 text-left hover:bg-v2-overlay-simple-overlay-hover"
                          classList={{
                            "border-l-v2-border-border-focus bg-v2-overlay-simple-overlay-hover": active(),
                          }}
                          onClick={() => choose(commit.hash)}
                        >
                          <span class="mt-0.5 w-6 shrink-0 text-right text-[9px] tabular-nums text-v2-text-text-faint">
                            {originalIndex() + 1}
                          </span>
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-[11px] font-[550] text-v2-text-text-base">
                              {commit.subject || "Untitled commit"}
                            </span>
                            <span class="mt-0.5 flex min-w-0 items-center gap-1.5 text-[9px] text-v2-text-text-faint">
                              <code class="shrink-0 text-v2-text-text-muted">{shortHash(commit.hash)}</code>
                              <span aria-hidden="true">·</span>
                              <span class="truncate">{commit.author}</span>
                            </span>
                          </span>
                          <Show when={active()}>
                            <Icon name="check-small" size="small" class="mt-0.5 shrink-0 text-v2-text-text-accent" />
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                  <Show when={filteredCommits().length === 0}>
                    <p class="px-3 py-8 text-center text-[11px] text-v2-text-text-muted">No matching commits</p>
                  </Show>
                  <Show when={!commitFilter().trim() && history.hasNextPage}>
                    <button
                      type="button"
                      class="mt-1 flex h-9 w-full items-center justify-center rounded-md text-[10px] font-[550] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-40"
                      disabled={history.isFetchingNextPage}
                      onClick={() => void history.fetchNextPage()}
                    >
                      {history.isFetchingNextPage ? "Loading older commits…" : "Load older commits"}
                    </button>
                  </Show>
                </div>
              </div>
            </Show>
          </div>
          <button
            type="button"
            aria-label="Older commit"
            title="Older commit"
            class="flex size-8 shrink-0 items-center justify-center rounded-md text-[17px] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-30"
            disabled={!hasOlder()}
            onClick={() => moveCommit(1)}
          >
            <Icon name="chevron-right" size="small" />
          </button>
          <div class="relative ml-auto shrink-0 md:ml-0">
            <button
              type="button"
              aria-label="Git review settings"
              aria-expanded={settingsOpen()}
              class="flex size-8 items-center justify-center rounded-md text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover aria-expanded:bg-v2-overlay-simple-overlay-hover"
              onClick={() => setSettingsOpen(!settingsOpen())}
            >
              <Icon name="dot-grid" size="small" />
            </button>
            <Show when={settingsOpen()}>
              <div class="absolute right-0 top-9 z-50 w-[min(260px,calc(100vw-16px))] rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-2 shadow-[var(--v2-elevation-floating)]">
                <label class="block">
                  <span class="px-1 text-[10px] font-[560] uppercase tracking-[0.06em] text-v2-text-text-faint">
                    Review repository
                  </span>
                  <select
                    aria-label="Study workspace"
                    class="mt-1 h-8 w-full truncate rounded-md bg-v2-background-bg-base px-2 text-[11px] text-v2-text-text-base outline-none focus:ring-1 focus:ring-v2-border-border-strong"
                    value={selectedWorkspace.data?.workspace?.id ?? ""}
                    disabled={setWorkspace.isPending}
                    onChange={(event) => {
                      setWorkspace.mutate(event.currentTarget.value || undefined)
                      setSettingsOpen(false)
                    }}
                  >
                    <option value="">Session directory</option>
                    <For each={workspaces.data ?? []}>
                      {(workspace) => <option value={workspace.id}>{workspace.name}</option>}
                    </For>
                  </select>
                </label>
                <div class="my-2 border-t border-v2-border-border-muted" />
                <button
                  type="button"
                  class="flex h-9 w-full items-center justify-between rounded-md px-2 text-left text-[12px] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover"
                  onClick={() => {
                    setSearch({ layout: search.layout === "chat-top" ? undefined : "chat-top" })
                    setSettingsOpen(false)
                  }}
                >
                  <span>Move review</span>
                  <span class="text-v2-text-text-faint">{props.position === "top" ? "below chat" : "above chat"}</span>
                </button>
                <button
                  type="button"
                  class="flex h-9 w-full items-center rounded-md px-2 text-left text-[12px] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover"
                  onClick={() => setSearch({ study: undefined, commit: undefined, parent: undefined, layout: undefined })}
                >
                  Close commit review
                </button>
                <p class="hidden px-2 pb-1 pt-2 text-[10px] text-v2-text-text-faint md:block">
                  Ctrl/⌘ ↑↓ moves through commits
                </p>
              </div>
            </Show>
          </div>
        </div>
      </header>
      <Show when={settingsOpen()}>
        <button
          type="button"
          class="absolute inset-0 z-30 cursor-default"
          aria-label="Close Git review settings"
          onClick={() => setSettingsOpen(false)}
        />
      </Show>
      <div class="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(200px,26%)_minmax(0,1fr)]">
        <aside
          ref={historyPane}
          class="git-study-scroll hidden min-h-0 overflow-auto border-r border-v2-border-border-muted md:block"
          aria-label="Commit history"
        >
          <Show
            when={!history.isPending}
            fallback={
              <div class="space-y-2 p-3" aria-label="Loading commit history">
                <div class="h-9 animate-pulse rounded-md bg-v2-overlay-simple-overlay-hover" />
                <div class="h-9 animate-pulse rounded-md bg-v2-overlay-simple-overlay-hover" />
                <div class="h-9 animate-pulse rounded-md bg-v2-overlay-simple-overlay-hover" />
              </div>
            }
          >
            <Show
              when={!history.isError}
              fallback={<p class="p-3 text-[12px] text-v2-text-text-muted">Commit history could not be loaded.</p>}
            >
              <For each={commits()}>
                {(commit, index) => (
                  <button
                    type="button"
                    data-commit-hash={commit.hash}
                    aria-current={selected()?.hash === commit.hash ? "true" : undefined}
                    onClick={() => choose(commit.hash)}
                    class="relative block w-full border-b border-l-2 border-b-v2-border-border-muted border-l-transparent px-3 py-2.5 text-left hover:bg-v2-overlay-simple-overlay-hover"
                    classList={{
                      "border-l-v2-border-border-focus bg-v2-overlay-simple-overlay-hover":
                        selected()?.hash === commit.hash,
                    }}
                  >
                    <div class="flex items-center gap-2">
                      <span class="w-5 shrink-0 text-right text-[10px] tabular-nums text-v2-text-text-faint">
                        {index() + 1}
                      </span>
                      <div class="min-w-0 flex-1 truncate text-[12px] font-[530] text-v2-text-text-base">
                        {commit.subject || "Untitled commit"}
                      </div>
                    </div>
                    <div class="mt-1 flex gap-2 pl-7 text-[10px] text-v2-text-text-faint">
                      <code>{shortHash(commit.hash)}</code>
                      <span class="truncate">{commit.author}</span>
                    </div>
                  </button>
                )}
              </For>
              <Show when={history.hasNextPage}>
                <button
                  type="button"
                  class="flex h-10 w-full items-center justify-center border-b border-v2-border-border-muted text-[11px] font-[530] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-40"
                  disabled={history.isFetchingNextPage}
                  onClick={() => void history.fetchNextPage()}
                >
                  {history.isFetchingNextPage ? "Loading older commits…" : "Load older commits"}
                </button>
              </Show>
            </Show>
          </Show>
        </aside>
        <main ref={reviewPane} class="git-study-scroll min-h-0 overflow-auto overscroll-contain">
          <Show
            when={!history.isPending}
            fallback={
              <div class="space-y-3 p-4" aria-label="Loading commit">
                <div class="h-4 w-3/4 animate-pulse rounded bg-v2-overlay-simple-overlay-hover" />
                <div class="h-3 w-2/5 animate-pulse rounded bg-v2-overlay-simple-overlay-hover" />
                <div class="h-24 animate-pulse rounded-lg bg-v2-background-bg-layer-01" />
              </div>
            }
          >
            <Show
              when={selected()}
              fallback={
                <p class="p-4 text-[13px] text-v2-text-text-muted">
                  {history.isError ? "Git history is unavailable for this workspace." : "No commits in this workspace."}
                </p>
              }
            >
              {(commit) => (
                <article class="px-3 py-2.5 sm:px-4 sm:py-3">
                  <div class="flex items-start gap-2">
                    <div class="min-w-0 flex-1">
                      <h2 class="text-[14px] font-[600] leading-[19px] text-v2-text-text-base">
                        {commit().subject || "Untitled commit"}
                      </h2>
                      <p class="mt-0.5 truncate text-[10px] text-v2-text-text-muted">
                        {commit().author} · {formatCommitDate(commit().date)}
                      </p>
                    </div>
                    <code
                      class="shrink-0 rounded bg-v2-background-bg-layer-01 px-1.5 py-1 text-[10px] text-v2-text-text-muted"
                      title={commit().hash}
                    >
                      {shortHash(commit().hash)}
                    </code>
                  </div>
                  <Show when={commit().refs.length > 0}>
                    <div class="mt-1.5 flex flex-wrap gap-1">
                      <For each={commit().refs.slice(0, 3)}>
                        {(ref) => (
                          <span class="shrink-0 rounded bg-v2-background-bg-layer-01 px-1.5 py-0.5 font-mono text-[9px] text-v2-text-text-muted">
                            {ref}
                          </span>
                        )}
                      </For>
                      <Show when={commit().refs.length > 3}>
                        <span class="rounded bg-v2-background-bg-layer-01 px-1.5 py-0.5 text-[9px] text-v2-text-text-faint">
                          +{commit().refs.length - 3}
                        </span>
                      </Show>
                    </div>
                  </Show>
                  <Show when={commit().parents.length > 1}>
                    <label class="mt-3 flex items-center gap-2 text-[11px] text-v2-text-text-muted">
                      Diff against parent
                      <select
                        class="min-w-0 rounded bg-v2-background-bg-layer-01 px-2 py-1 font-mono text-[11px] outline-none focus:ring-1 focus:ring-v2-border-border-strong"
                        value={parent()}
                        onChange={(event) =>
                          setSearch({ study: "git", commit: commit().hash, parent: event.currentTarget.value })
                        }
                      >
                        <For each={commit().parents}>
                          {(candidate, index) => (
                            <option value={candidate}>
                              Parent {index() + 1}: {shortHash(candidate)}
                            </option>
                          )}
                        </For>
                      </select>
                    </label>
                  </Show>
                  <Show when={commit().body}>
                    <section class="mt-2 border-l-2 border-v2-border-border-muted pl-2">
                      <p class="whitespace-pre-wrap text-[11px] leading-[17px] text-v2-text-text-muted">
                        {commit().body}
                      </p>
                    </section>
                  </Show>
                  <div class="mt-2 grid grid-cols-3 rounded-md bg-v2-background-bg-layer-01 px-3 py-2 text-[10px] tabular-nums sm:max-w-[360px]">
                    <div>
                      <div class="text-[9px] uppercase tracking-[0.06em] text-v2-text-text-faint">Files</div>
                      <div class="mt-0.5 font-[600] text-v2-text-text-base">{files().length}</div>
                    </div>
                    <div>
                      <div class="text-[9px] uppercase tracking-[0.06em] text-v2-text-text-faint">Added</div>
                      <div class="mt-0.5 font-[600] text-v2-state-fg-success">+{stats().additions}</div>
                    </div>
                    <div>
                      <div class="text-[9px] uppercase tracking-[0.06em] text-v2-text-text-faint">Removed</div>
                      <div class="mt-0.5 font-[600] text-v2-state-fg-danger">−{stats().deletions}</div>
                    </div>
                  </div>
                  <div class="mt-3">
                    <h3 class="mb-1.5 text-[9px] font-[600] uppercase tracking-[0.08em] text-v2-text-text-faint">
                      Changed files
                    </h3>
                    <nav
                      class="git-study-scroll max-h-[132px] space-y-0.5 overflow-y-auto rounded-md"
                      aria-label="Changed files"
                    >
                      <For each={files()}>
                        {(file) => {
                          const parts = fileParts(file.path)
                          const changes = patchStats(file.patch)
                          return (
                            <button
                              type="button"
                              title={file.path}
                              aria-current={currentFile()?.path === file.path ? "true" : undefined}
                              onClick={() => setActiveFile(file.path)}
                              class="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-transparent px-2 text-left text-[10px] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover"
                              classList={{
                                "border-v2-border-border-muted bg-v2-background-bg-layer-01 text-v2-text-text-base":
                                  currentFile()?.path === file.path,
                              }}
                            >
                              <span
                                class="flex size-4 shrink-0 items-center justify-center rounded-sm bg-v2-background-bg-layer-02 font-mono text-[9px] font-[600] text-v2-text-text-muted"
                                classList={{
                                  "text-v2-state-fg-success": file.status === "A",
                                  "text-v2-state-fg-danger": file.status === "D",
                                  "text-v2-state-fg-info": file.status === "R",
                                }}
                              >
                                {file.status}
                              </span>
                              <span class="min-w-0 flex-1 truncate">
                                <span class="text-v2-text-text-faint">{parts.directory}</span>
                                <span class="font-[530]">{parts.name}</span>
                              </span>
                              <span class="shrink-0 tabular-nums">
                                <span class="text-v2-state-fg-success">+{changes.additions}</span>
                                <span class="px-0.5 text-v2-text-text-faint">/</span>
                                <span class="text-v2-state-fg-danger">−{changes.deletions}</span>
                              </span>
                            </button>
                          )
                        }}
                      </For>
                    </nav>
                    <div class="git-study-scroll mt-2 overflow-x-auto rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 py-2 text-[10px] leading-[17px] text-v2-text-text-muted sm:py-3 sm:text-[11px] sm:leading-5">
                      <DiffPatch patch={currentFile()?.patch ?? ""} loading={patch.isPending} />
                    </div>
                  </div>
                  <Show when={patch.data?.truncated}>
                    <p class="mt-2 text-[11px] text-amber-500">Diff is truncated; only the captured prefix is shown.</p>
                  </Show>
                </article>
              )}
            </Show>
          </Show>
        </main>
      </div>
      <div
        class="group absolute inset-x-0 bottom-0 z-20 h-2 cursor-row-resize touch-none outline-none"
        aria-label="Resize Git study"
        role="separator"
        aria-orientation="horizontal"
        tabIndex={0}
        onPointerDown={resize}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp") {
            event.preventDefault()
            resizeBy(-3)
          }
          if (event.key === "ArrowDown") {
            event.preventDefault()
            resizeBy(3)
          }
          if (event.key === "Home") {
            event.preventDefault()
            setHeight(28)
          }
          if (event.key === "End") {
            event.preventDefault()
            setHeight(78)
          }
        }}
      >
        <span class="absolute bottom-0 left-1/2 h-0.5 w-9 -translate-x-1/2 rounded-full bg-v2-border-border-strong opacity-60 transition-colors group-hover:bg-v2-border-border-focus group-focus-visible:bg-v2-border-border-focus" />
      </div>
    </section>
  )
}
