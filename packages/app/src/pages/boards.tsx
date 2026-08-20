import type { Project, Session } from "@opencode-ai/sdk/v2"
import { Dialog } from "@opencode-ai/ui/dialog"
import { useDialog } from "@opencode-ai/ui/context/dialog"
import { createMutation, createQuery, useQueryClient } from "@tanstack/solid-query"
import { A, createMemoryHistory, MemoryRouter, Route, useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { createMediaQuery } from "@solid-primitives/media"
import { For, Show, createEffect, createMemo, createSignal, onCleanup, type ParentProps } from "solid-js"
import { useServerSDK } from "@/context/server-sdk"
import { useServer } from "@/context/server"
import { useDirectoryPicker } from "@/components/directory-picker"
import { BoardPaneActiveContext } from "@/context/board-pane"
import { useBoardBar } from "@/context/board-bar"
import { BoardScopeContext } from "@/context/board-scope"
import { TargetSessionRouteContent } from "@/pages/session"
import { sessionHref as serverSessionHref } from "@/utils/session-route"

type Board = {
  id: string
  name: string
  bookmarked: boolean
  sessionCount: number | string
  time: { created: number | string; updated: number | string }
}

type BoardSessionCreateInput = {
  title: string
  baseDirectory: string
  worktree: "main" | "create" | { directory: string }
}

const boardHref = (boardID: string) => `/boards/${encodeURIComponent(boardID)}`
const boardSessionHref = (boardID: string, sessionID: string) =>
  `${boardHref(boardID)}/sessions/${encodeURIComponent(sessionID)}`

function relativeTime(time: number | string) {
  const delta = Math.max(0, Date.now() - Number(time))
  if (delta < 60_000) return "just now"
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`
  return `${Math.floor(delta / 86_400_000)}d ago`
}

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase()
}

function boardAccent(id: string) {
  let hash = 0
  for (let index = 0; index < id.length; index++) hash = (hash * 31 + id.charCodeAt(index)) | 0
  return Math.abs(hash) % 360
}

function projectLabel(directory: string) {
  return directory.split("/").filter(Boolean).at(-1) ?? directory
}

function sessionPage(data: { items: Session[]; total: number | string } | undefined) {
  // A Board view is a strict projection of Board membership. Do not accept a
  // bare Session[] here: that is the global session API shape and allowing it
  // to render would leak non-members into a Board after a cache/refetch race.
  return { items: data?.items ?? [], total: data?.total ?? 0 }
}

function PageFrame(props: ParentProps<{ dense?: boolean }>) {
  return (
    <div
      class="m-0 min-h-0 flex-1 self-stretch bg-v2-background-bg-base sm:m-2 sm:rounded-[10px]"
      style={{ "font-family": "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" }}
      classList={{ "overflow-hidden": props.dense, "overflow-auto": !props.dense }}
    >
      {props.children}
    </div>
  )
}

function useBoards() {
  const serverSDK = useServerSDK()
  return createQuery(() => ({
    queryKey: ["boards", serverSDK().scope] as const,
    queryFn: ({ signal }) => serverSDK().client.board.list({ signal }).then((result) => result.data ?? []),
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: false,
  }))
}

/** Board discovery is the application home; no global session inventory leaks into it. */
export function BoardHome() {
  const serverSDK = useServerSDK()
  const dialog = useDialog()
  const navigate = useNavigate()
  const boards = useBoards()
  const [name, setName] = createSignal("")
  const [filter, setFilter] = createSignal("")
  const [creating, setCreating] = createSignal(false)
  let createInput: HTMLInputElement | undefined
  const visibleBoards = createMemo(() => {
    const needle = filter().trim().toLowerCase()
    const items = boards.data ?? []
    return items.filter((board) => !needle || board.name.toLowerCase().includes(needle))
  })
  const create = createMutation(() => ({
    mutationFn: async (value: string) => {
      const result = await serverSDK().client.board.create({ name: value })
      if (!result.data) throw result.error
      return result.data
    },
    onSuccess: (board) => navigate(boardHref(board.id)),
  }))
  const bookmark = createMutation(() => ({
    mutationFn: async (board: Board) => {
      const result = await serverSDK().client.board.update({ boardID: board.id, bookmarked: !board.bookmarked })
      if (!result.data) throw result.error
      return result.data
    },
    onSuccess: () => void boards.refetch(),
  }))
  const rename = createMutation(() => ({
    mutationFn: async (input: { board: Board; name: string }) => {
      const result = await serverSDK().client.board.update({ boardID: input.board.id, name: input.name })
      if (!result.data) throw result.error
      return result.data
    },
    onSuccess: () => void boards.refetch(),
  }))
  const remove = createMutation(() => ({
    mutationFn: async (board: Board) => {
      const result = await serverSDK().client.board.remove({ boardID: board.id })
      if (!result.data) throw result.error
      return result.data
    },
    onSuccess: () => void boards.refetch(),
  }))
  const pinnedBoards = createMemo(() => visibleBoards().filter((board) => board.bookmarked))
  const otherBoards = createMemo(() => visibleBoards().filter((board) => !board.bookmarked))

  createEffect(() => {
    if (!creating()) return
    queueMicrotask(() => createInput?.focus())
  })

  return (
    <PageFrame>
      <main class="mx-auto flex min-h-full w-full max-w-[1280px] flex-col px-5 pb-12 pt-10 sm:px-10 sm:pb-16 sm:pt-16">
        <header class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <p class="mb-3 text-[11px] font-medium uppercase tracking-[0.12em] text-v2-text-text-faint">OpenCode</p>
            <h1 class="text-[30px] font-semibold leading-none tracking-[-0.045em] text-v2-text-text-base sm:text-[38px]">Boards</h1>
            <p class="mt-3 max-w-xl text-[15px] leading-6 text-v2-text-text-muted">Focused groups of sessions, kept together across every device.</p>
          </div>
          <button
            type="button"
            class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-v2-background-bg-layer-01 px-3 text-[13px] font-medium text-v2-text-text-base transition-colors hover:bg-v2-background-bg-layer-02 active:bg-v2-background-bg-layer-03"
            onClick={() => setCreating(!creating())}
            aria-expanded={creating()}
          >
            <span aria-hidden="true" class="text-[17px] font-[400] leading-none">{creating() ? "×" : "+"}</span>
            <span class="hidden sm:inline">New Board</span>
            <span class="sm:hidden">New</span>
          </button>
        </header>

        <Show when={creating()}>
          <form
            class="mt-8 flex flex-col gap-2 rounded-xl bg-v2-background-bg-layer-01 p-3 sm:flex-row sm:items-center"
            onSubmit={(event) => {
              event.preventDefault()
              const value = name().trim()
              if (value) create.mutate(value)
            }}
          >
            <div class="flex min-w-0 flex-1 items-center gap-2 rounded-lg bg-v2-background-bg-base px-3 ring-1 ring-transparent focus-within:ring-v2-border-border-focus">
              <span aria-hidden="true" class="shrink-0 text-[17px] leading-none text-v2-icon-icon-muted">+</span>
              <input
                ref={createInput}
                class="h-10 min-w-0 flex-1 bg-transparent text-[14px] text-v2-text-text-base outline-none placeholder:text-v2-text-text-faint"
                placeholder="Give this Board a name"
                value={name()}
                onInput={(event) => setName(event.currentTarget.value)}
                onKeyDown={(event) => event.key === "Escape" && setCreating(false)}
              />
            </div>
            <div class="flex gap-2 sm:shrink-0">
              <button type="button" class="h-10 rounded-lg px-3 text-[13px] font-[530] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover" onClick={() => setCreating(false)}>Cancel</button>
              <button class="h-10 rounded-lg bg-v2-button-primary-base px-4 text-[13px] font-[530] text-v2-button-primary-content disabled:opacity-45" disabled={!name().trim() || create.isPending}>
                {create.isPending ? "Creating…" : "Create Board"}
              </button>
            </div>
          </form>
        </Show>

        <div class="relative mt-8 max-w-[560px]">
          <span aria-hidden="true" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[17px] leading-none text-v2-icon-icon-muted">⌕</span>
          <input
            class="h-10 w-full rounded-lg bg-v2-background-bg-layer-01 py-2 pl-9 pr-9 text-[13px] text-v2-text-text-base outline-none ring-1 ring-inset ring-v2-border-border-muted transition-colors placeholder:text-v2-text-text-faint focus:ring-v2-border-border-focus"
            placeholder="Search Boards"
            value={filter()}
            onInput={(event) => setFilter(event.currentTarget.value)}
          />
          <Show when={filter()}>
            <button type="button" class="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-v2-icon-icon-muted hover:bg-v2-overlay-simple-overlay-hover" onClick={() => setFilter("")} aria-label="Clear search">
              <span aria-hidden="true" class="text-[16px] leading-none">×</span>
            </button>
          </Show>
        </div>

        <Show when={!boards.isPending} fallback={<BoardHomeLoading />}>
          <Show when={visibleBoards().length} fallback={<EmptyBoards filtered={Boolean(filter().trim())} onCreate={() => setCreating(true)} />}>
            <Show when={pinnedBoards().length}>
              <BoardSection title="Pinned" count={pinnedBoards().length} class="mt-10">
                <For each={pinnedBoards()}>{(board) => <BoardCard board={board} onBookmark={() => bookmark.mutate(board)} onRename={() => dialog.show(() => <DialogRenameBoard board={board} onSubmit={(value) => rename.mutate({ board, name: value })} />)} onDelete={() => dialog.show(() => <DialogDeleteBoard board={board} onDelete={() => remove.mutate(board)} />)} pending={bookmark.isPending || rename.isPending || remove.isPending} />}</For>
              </BoardSection>
            </Show>
            <BoardSection title={pinnedBoards().length ? "All Boards" : "Your Boards"} count={otherBoards().length} class="mt-10">
              <For each={otherBoards()}>{(board) => <BoardCard board={board} onBookmark={() => bookmark.mutate(board)} onRename={() => dialog.show(() => <DialogRenameBoard board={board} onSubmit={(value) => rename.mutate({ board, name: value })} />)} onDelete={() => dialog.show(() => <DialogDeleteBoard board={board} onDelete={() => remove.mutate(board)} />)} pending={bookmark.isPending || rename.isPending || remove.isPending} />}</For>
            </BoardSection>
          </Show>
        </Show>
      </main>
    </PageFrame>
  )
}

function BoardSection(props: ParentProps<{ title: string; count: number; class?: string }>) {
  return (
    <section class={props.class}>
      <div class="mb-3 flex items-center gap-2">
        <h2 class="text-[13px] font-medium text-v2-text-text-base">{props.title}</h2>
        <span class="rounded-full bg-v2-background-bg-layer-01 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-v2-text-text-faint">{props.count}</span>
      </div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{props.children}</div>
    </section>
  )
}

function EmptyBoards(props: { filtered: boolean; onCreate: () => void }) {
  return (
    <section class="mt-12 flex max-w-[560px] flex-col items-start rounded-xl bg-v2-background-bg-layer-01 px-5 py-6">
      <div class="flex size-9 items-center justify-center rounded-lg bg-v2-overlay-simple-overlay-hover text-[18px] leading-none text-v2-icon-icon-muted">{props.filtered ? "⌕" : "+"}</div>
      <h2 class="mt-4 text-[15px] font-[560] text-v2-text-text-base">{props.filtered ? "No matching Boards" : "Your first Board starts here"}</h2>
      <p class="mt-1 text-[13px] leading-5 text-v2-text-text-muted">{props.filtered ? "Try another Board name or clear the search." : "Create one, then keep every related session in the same place."}</p>
      <Show when={!props.filtered}>
        <button type="button" class="mt-5 inline-flex h-8 items-center gap-1.5 rounded-md bg-v2-button-primary-base px-3 text-[12px] font-[530] text-v2-button-primary-content" onClick={props.onCreate}>
          <span aria-hidden="true" class="text-[16px] leading-none">+</span> Create Board
        </button>
      </Show>
    </section>
  )
}

function BoardSessionListRow(props: {
  boardID: string
  session: Session
  branch?: string
  index: number
  boards: Board[]
  reorderable: boolean
  dragging: boolean
  dragOver: { id: string; after: boolean } | undefined
  onDragStart: (event: PointerEvent & { currentTarget: HTMLButtonElement }) => void
  onDragMove: (event: PointerEvent & { currentTarget: HTMLButtonElement }) => void
  onDragEnd: () => void
  onMoveTo: (boardID: string) => void
  onRemove: () => void
  onDelete: () => void
}) {
  const [menuOpen, setMenuOpen] = createSignal(false)
  let menu: HTMLDivElement | undefined
  createEffect(() => {
    if (!menuOpen()) return
    const close = (event: MouseEvent) => {
      if (!menu?.contains(event.target as Node)) setMenuOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false)
    }
    window.addEventListener("mousedown", close)
    window.addEventListener("keydown", escape)
    onCleanup(() => {
      window.removeEventListener("mousedown", close)
      window.removeEventListener("keydown", escape)
    })
  })
  return (
    <article
      data-board-session-id={props.session.id}
      class="relative rounded-xl bg-v2-background-bg-layer-01 transition-[opacity,transform,box-shadow] duration-150"
      classList={{
        "opacity-45 scale-[0.985]": props.dragging,
        "ring-1 ring-v2-border-border-focus": Boolean(props.dragOver && !props.dragging),
        "before:absolute before:inset-x-3 before:-top-1 before:h-0.5 before:rounded-full before:bg-v2-border-border-focus": Boolean(props.dragOver?.after === false && !props.dragging),
        "after:absolute after:inset-x-3 after:-bottom-1 after:h-0.5 after:rounded-full after:bg-v2-border-border-focus": Boolean(props.dragOver?.after && !props.dragging),
      }}
    >
      <div class="flex min-h-[76px] items-center gap-2 px-2 py-2">
        <Show
          when={props.reorderable}
          fallback={<span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-v2-overlay-simple-overlay-hover text-[11px] font-[560] text-v2-text-text-muted">{props.index + 1}</span>}
        >
          <button
            type="button"
            class="flex size-9 shrink-0 touch-none items-center justify-center rounded-lg text-[16px] leading-none text-v2-text-text-faint outline-none hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base focus-visible:bg-v2-overlay-simple-overlay-hover active:cursor-grabbing"
            aria-label={`Reorder ${props.session.title || "session"}`}
            aria-description="Drag to change this session's position in the Board"
            onPointerDown={(event) => {
              event.preventDefault()
              props.onDragStart(event)
            }}
            onPointerMove={props.onDragMove}
            onPointerUp={props.onDragEnd}
            onPointerCancel={props.onDragEnd}
          >
            <span aria-hidden="true" class="tracking-[-0.12em]">⠿</span>
          </button>
        </Show>
        <A href={boardSessionHref(props.boardID, props.session.id)} class="min-w-0 flex-1 rounded-md px-1 py-1 outline-none focus-visible:bg-v2-overlay-simple-overlay-hover">
          <h2 class="line-clamp-2 text-[14px] font-[560] leading-5 text-v2-text-text-base">{props.session.title || "Untitled session"}</h2>
          <p class="mt-0.5 truncate font-mono text-[11px] leading-4 text-v2-text-text-faint">
            {projectLabel(props.session.directory)}
          </p>
          <p class="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] leading-4 text-v2-text-text-faint">
            <span class="shrink-0">Updated {relativeTime(props.session.time.updated)}</span>
            <Show when={props.branch}>
              <span aria-hidden="true" class="shrink-0 opacity-50">·</span>
              <span class="min-w-0 truncate">{props.branch}</span>
            </Show>
          </p>
        </A>
        <div ref={menu} class="relative shrink-0">
          <button
            type="button"
            class="flex size-9 items-center justify-center rounded-lg text-[17px] tracking-[0.08em] text-v2-text-text-faint outline-none hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base focus-visible:bg-v2-overlay-simple-overlay-hover aria-expanded:bg-v2-overlay-simple-overlay-hover"
            aria-label={`Actions for ${props.session.title || "session"}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen()}
            onClick={() => setMenuOpen(!menuOpen())}
          >
            •••
          </button>
          <Show when={menuOpen()}>
            <div class="absolute right-0 top-10 z-40 flex w-52 flex-col gap-1 rounded-xl bg-v2-background-bg-layer-01 p-1.5 shadow-[var(--v2-elevation-floating)]" role="menu" aria-label={`${props.session.title || "Session"} actions`}>
              <A href={boardSessionHref(props.boardID, props.session.id)} class="rounded-lg px-3 py-2 text-[13px] font-[530] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => setMenuOpen(false)}>Open session</A>
              <div class="px-1 pt-1">
                <label class="block px-2 pb-1 text-[11px] font-[530] text-v2-text-text-faint" for={`move-${props.session.id}`}>Move to Board</label>
                <select
                  id={`move-${props.session.id}`}
                  class="h-8 w-full rounded-md bg-v2-background-bg-base px-2 text-[12px] text-v2-text-text-base outline-none ring-1 ring-inset ring-v2-border-border-muted focus:ring-v2-border-border-focus"
                  value={props.boardID}
                  onChange={(event) => {
                    const boardID = event.currentTarget.value
                    if (boardID !== props.boardID) props.onMoveTo(boardID)
                    setMenuOpen(false)
                  }}
                >
                  <For each={props.boards}>{(board) => <option value={board.id} disabled={board.id !== props.boardID && Number(board.sessionCount) >= 4}>{board.id === props.boardID ? "This Board" : `${board.name}${Number(board.sessionCount) >= 4 ? " — full" : ""}`}</option>}</For>
                </select>
              </div>
              <div class="mx-2 my-0.5 border-t border-v2-border-border-muted" />
              <button type="button" class="rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-red-400 hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => { setMenuOpen(false); props.onRemove() }}>Remove from Board</button>
              <button type="button" class="rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-red-400 hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => { setMenuOpen(false); props.onDelete() }}>Delete session…</button>
            </div>
          </Show>
        </div>
      </div>
    </article>
  )
}

function MobileAddSessionMenu(props: {
  onCreate: () => void
  onAttach: () => void
  createDisabled: boolean
  attachDisabled: boolean
  creating: boolean
  atCapacity: boolean
}) {
  const [open, setOpen] = createSignal(false)
  let menu: HTMLDivElement | undefined
  createEffect(() => {
    if (!open()) return
    const close = (event: MouseEvent) => {
      if (!menu?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    window.addEventListener("mousedown", close)
    window.addEventListener("keydown", escape)
    onCleanup(() => {
      window.removeEventListener("mousedown", close)
      window.removeEventListener("keydown", escape)
    })
  })
  return (
    <div ref={menu} class="relative shrink-0">
      <button
        type="button"
        class="inline-flex h-10 items-center gap-1.5 rounded-lg bg-v2-button-primary-base px-3 text-[13px] font-[560] text-v2-button-primary-content outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-v2-border-border-focus aria-expanded:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
        aria-label={props.atCapacity ? "Board full: maximum four sessions" : "Add session to Board"}
        aria-haspopup="menu"
        aria-expanded={open()}
        disabled={props.creating || props.atCapacity}
        onClick={() => setOpen(!open())}
      >
        <Show when={props.creating} fallback={<Show when={!props.atCapacity}><span aria-hidden="true" class="text-[17px] font-[400] leading-none">+</span></Show>}>
          <span aria-hidden="true" class="size-3 animate-spin rounded-full border-2 border-v2-button-primary-content/30 border-t-v2-button-primary-content" />
        </Show>
        {props.creating ? "Opening" : props.atCapacity ? "Board full" : "Add"}
      </button>
      <Show when={open()}>
        <div class="absolute right-0 top-11 z-50 flex w-[248px] flex-col gap-1 rounded-xl bg-v2-background-bg-layer-01 p-1.5 shadow-[var(--v2-elevation-floating)]" role="menu" aria-label="Add a session">
          <button
            type="button"
            class="flex min-h-10 flex-col items-start rounded-lg px-3 py-2 text-left hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-45"
            role="menuitem"
            disabled={props.createDisabled}
            onClick={() => {
              setOpen(false)
              props.onCreate()
            }}
          >
            <span class="text-[13px] font-[560] text-v2-text-text-base">New session</span>
            <span class="mt-0.5 text-[11px] leading-4 text-v2-text-text-faint">Start a fresh conversation in this Board.</span>
          </button>
          <button
            type="button"
            class="flex min-h-10 flex-col items-start rounded-lg px-3 py-2 text-left hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-45"
            role="menuitem"
            disabled={props.attachDisabled}
            onClick={() => {
              setOpen(false)
              props.onAttach()
            }}
          >
            <span class="text-[13px] font-[560] text-v2-text-text-base">Add existing session</span>
            <span class="mt-0.5 text-[11px] leading-4 text-v2-text-text-faint">Attach a session that already exists.</span>
          </button>
        </div>
      </Show>
    </div>
  )
}

function BoardHomeLoading() {
  return (
    <section class="mt-10">
      <div class="mb-3 h-4 w-24 animate-pulse rounded bg-v2-overlay-simple-overlay-hover" />
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <For each={[0, 1, 2, 3]}>{() => <div class="h-[148px] animate-pulse rounded-xl bg-v2-overlay-simple-overlay-hover" />}</For>
      </div>
    </section>
  )
}

function BoardCard(props: { board: Board; onBookmark: () => void; onRename: () => void; onDelete: () => void; pending: boolean }) {
  const [menuOpen, setMenuOpen] = createSignal(false)
  let menu: HTMLDivElement | undefined
  createEffect(() => {
    if (!menuOpen()) return
    const close = (event: MouseEvent) => {
      if (!menu?.contains(event.target as Node)) setMenuOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false)
    }
    window.addEventListener("mousedown", close)
    window.addEventListener("keydown", escape)
    onCleanup(() => {
      window.removeEventListener("mousedown", close)
      window.removeEventListener("keydown", escape)
    })
  })
  return (
    <article class="group relative flex min-h-[148px] flex-col rounded-xl bg-v2-background-bg-layer-01 p-5 transition-[background-color,transform] duration-150 hover:-translate-y-px hover:bg-v2-background-bg-layer-02">
      <A href={boardHref(props.board.id)} class="absolute inset-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-v2-border-border-focus" aria-label={`Open Board ${props.board.name}`} />
      <div class="flex items-start gap-3">
        <span class="flex size-9 shrink-0 items-center justify-center rounded-lg text-[12px] font-[620] tracking-[-0.02em]" style={{ background: `hsl(${boardAccent(props.board.id)} 55% 52% / 0.16)`, color: `hsl(${boardAccent(props.board.id)} 75% 72%)` }}>
          {initials(props.board.name)}
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-[15px] font-medium leading-5 tracking-[-0.01em] text-v2-text-text-base">{props.board.name}</h2>
          <p class="mt-0.5 text-[12px] text-v2-text-text-faint">Updated {relativeTime(props.board.time.updated)}</p>
        </div>
        <button
          type="button"
          class="relative z-10 -mt-2 flex size-8 shrink-0 items-center justify-center rounded-md text-[16px] leading-none text-v2-text-text-faint outline-none transition-colors hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base focus-visible:bg-v2-overlay-simple-overlay-hover disabled:opacity-50"
          classList={{ "text-v2-text-text-base": props.board.bookmarked }}
          aria-label={props.board.bookmarked ? `Remove ${props.board.name} from pinned Boards` : `Pin ${props.board.name} to Boards`}
          aria-pressed={props.board.bookmarked}
          disabled={props.pending}
          onClick={props.onBookmark}
        >
          {props.board.bookmarked ? "★" : "☆"}
        </button>
        <div ref={menu} class="relative z-20 -mr-2 -mt-2 shrink-0">
          <button
            type="button"
            class="flex size-8 items-center justify-center rounded-md text-[17px] tracking-[0.08em] text-v2-text-text-faint outline-none transition-colors hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-text-text-base focus-visible:bg-v2-overlay-simple-overlay-hover aria-expanded:bg-v2-overlay-simple-overlay-hover"
            aria-label={`Actions for ${props.board.name}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen()}
            onClick={() => setMenuOpen(!menuOpen())}
          >
            •••
          </button>
          <Show when={menuOpen()}>
            <div class="absolute right-0 top-9 z-50 flex w-44 flex-col gap-0.5 rounded-xl bg-v2-background-bg-layer-01 p-1.5 shadow-[var(--v2-elevation-floating)]" role="menu" aria-label={`${props.board.name} actions`}>
              <button type="button" class="rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => { setMenuOpen(false); props.onRename() }}>Rename Board</button>
              <button type="button" class="rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => { setMenuOpen(false); props.onBookmark() }}>{props.board.bookmarked ? "Remove bookmark" : "Bookmark Board"}</button>
              <div class="mx-2 my-0.5 border-t border-v2-border-border-muted" />
              <button type="button" class="rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-red-400 hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => { setMenuOpen(false); props.onDelete() }}>Delete Board</button>
            </div>
          </Show>
        </div>
      </div>
      <div class="mt-auto flex items-center justify-between pt-4">
        <span class="text-[12px] font-medium tabular-nums text-v2-text-text-muted">{props.board.sessionCount} {props.board.sessionCount === 1 ? "session" : "sessions"}</span>
        <span class="inline-flex items-center gap-1 text-[12px] font-medium text-v2-text-text-faint transition-colors group-hover:text-v2-text-text-base">Open <span aria-hidden="true" class="text-[16px] leading-none">›</span></span>
      </div>
    </article>
  )
}

function DialogRenameBoard(props: { board: Board; onSubmit: (name: string) => void }) {
  const dialog = useDialog()
  const [name, setName] = createSignal(props.board.name)
  let input: HTMLInputElement | undefined
  createEffect(() => queueMicrotask(() => input?.select()))
  return (
    <Dialog title="Rename Board" description="Choose a clear name for this group of sessions." class="w-full max-w-[440px]">
      <form
        class="flex flex-col gap-4 p-4"
        onSubmit={(event) => {
          event.preventDefault()
          const value = name().trim()
          if (!value || value === props.board.name) return dialog.close()
          props.onSubmit(value)
          dialog.close()
        }}
      >
        <input ref={input} autofocus class="h-10 rounded-md bg-v2-background-bg-layer-01 px-3 text-[14px] text-v2-text-text-base outline-none ring-1 ring-inset ring-v2-border-border-muted focus:ring-v2-border-border-focus" aria-label="Board name" value={name()} onInput={(event) => setName(event.currentTarget.value)} />
        <div class="flex justify-end gap-2">
          <button type="button" class="h-9 rounded-md px-3 text-[13px] font-[530] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover" onClick={() => dialog.close()}>Cancel</button>
          <button class="h-9 rounded-md bg-v2-button-primary-base px-3.5 text-[13px] font-[530] text-v2-button-primary-content disabled:opacity-45" disabled={!name().trim()}>Save name</button>
        </div>
      </form>
    </Dialog>
  )
}

function DialogDeleteBoard(props: { board: Board; onDelete: () => void }) {
  const dialog = useDialog()
  return (
    <Dialog title="Delete Board?" description={`“${props.board.name}” will be removed. Its sessions stay intact, but will no longer belong to this Board.`} class="w-full max-w-[440px]">
      <div class="flex flex-col gap-4 p-4">
        <div class="flex justify-end gap-2">
          <button type="button" class="h-9 rounded-md px-3 text-[13px] font-[530] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover" onClick={() => dialog.close()}>Cancel</button>
          <button type="button" class="h-9 rounded-md bg-red-500 px-3.5 text-[13px] font-[530] text-white hover:bg-red-400" onClick={() => { props.onDelete(); dialog.close() }}>Delete Board</button>
        </div>
      </div>
    </Dialog>
  )
}

function DialogDeleteBoardSession(props: { session: Session; onDelete: () => void }) {
  const dialog = useDialog()
  return (
    <Dialog fit title="Delete session?" description={`This permanently deletes “${props.session.title || "Untitled session"}” and every message in it.`} class="w-full max-w-[420px]">
      <div class="flex items-center justify-end gap-2 border-t border-v2-border-border-muted px-4 py-3">
        <button type="button" class="h-8 rounded-md px-3 text-[13px] font-[530] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover" onClick={() => dialog.close()}>Keep session</button>
        <button type="button" class="h-8 rounded-md bg-red-500 px-3.5 text-[13px] font-[530] text-white hover:bg-red-400" onClick={() => { props.onDelete(); dialog.close() }}>Delete forever</button>
      </div>
    </Dialog>
  )
}

function DialogCreateBoardSession(props: {
  projects: Project[]
  initialProject: string
  initialWorktree?: string
  pending: boolean
  error?: unknown
  onProjectsChanged: () => void
  onCreate: (input: BoardSessionCreateInput) => void
}) {
  const dialog = useDialog()
  const serverSDK = useServerSDK()
  const pickDirectory = useDirectoryPicker()
  const [title, setTitle] = createSignal("")
  const [baseDirectory, setBaseDirectory] = createSignal(
    props.initialProject || props.projects.find((item) => item.worktree !== "/")?.worktree || "",
  )
  const [worktree, setWorktree] = createSignal(props.initialWorktree && props.initialWorktree !== props.initialProject ? "existing" : "main")
  const [existingDirectory, setExistingDirectory] = createSignal(props.initialWorktree && props.initialWorktree !== props.initialProject ? props.initialWorktree : "")
  const [worktreeFilter, setWorktreeFilter] = createSignal("")
  const [manualWorktree, setManualWorktree] = createSignal(false)
  const [discoveredProjects, setDiscoveredProjects] = createSignal<Project[]>([])
  const [resolvingProject, setResolvingProject] = createSignal(false)
  const [resolveError, setResolveError] = createSignal("")
  const projects = createMemo(() => [
    ...new Map(
      [...props.projects, ...discoveredProjects()]
        .filter((item) => item.worktree !== "/")
        .map((item) => [item.id, item]),
    ).values(),
  ])
  const project = createMemo(() => projects().find((item) => item.worktree === baseDirectory()))
  const customProject = createMemo(
    () => Boolean(baseDirectory() && !projects().some((item) => item.worktree === baseDirectory())),
  )
  const selectProject = (directory: string) => {
    setBaseDirectory(directory)
    setWorktree("main")
    setExistingDirectory("")
    setWorktreeFilter("")
    setManualWorktree(false)
    setResolveError("")
  }
  createEffect(() => {
    if (baseDirectory() || !projects().length) return
    selectProject((projects().find((item) => item.worktree !== "/") ?? projects()[0]).worktree)
  })
  const browseProject = () => {
    pickDirectory({
      server: serverSDK().server,
      title: "Choose repository or project folder",
      stack: true,
      onSelect: (result) => {
        const directory = Array.isArray(result) ? result[0] : result
        if (!directory) return
        setResolvingProject(true)
        setResolveError("")
        void serverSDK()
          .api.project.current({ location: { directory } })
          .then((current) =>
            serverSDK()
              .client.project.list()
              .then((response) => ({ current, projects: response.data ?? [] })),
          )
          .then((result) => {
            setDiscoveredProjects(result.projects)
            const resolved = result.projects.find((item) => item.id === result.current.id)
            selectProject(result.current.directory === "/" ? directory : resolved?.worktree ?? result.current.directory)
            props.onProjectsChanged()
          })
          .catch((cause: unknown) => {
            setResolveError(cause instanceof Error ? cause.message : "OpenCode could not open that folder.")
          })
          .finally(() => setResolvingProject(false))
      },
    })
  }
  const worktrees = createQuery(() => ({
    enabled: Boolean(baseDirectory() && project()?.vcs === "git"),
    queryKey: ["git-worktrees", serverSDK().scope, baseDirectory()] as const,
    queryFn: async () => {
      const root = baseDirectory()
      const result = await serverSDK().client.worktree.list({ directory: root })
      const directories = [...new Set([root, ...(project()?.sandboxes ?? []), ...(result.data ?? [])])]
      return Promise.all(
        directories.map((directory) =>
          serverSDK()
            .client.vcs.get({ directory })
            .then((vcs) => ({ directory, branch: vcs.data?.branch }))
            .catch(() => ({ directory, branch: undefined })),
        ),
      )
    },
    retry: false,
  }))
  const visibleWorktrees = createMemo(() => {
    const needle = worktreeFilter().trim().toLowerCase()
    return (worktrees.data ?? [])
      .filter((item) => item.directory !== baseDirectory())
      .filter((item) => !needle || `${projectLabel(item.directory)} ${item.directory} ${item.branch ?? ""}`.toLowerCase().includes(needle))
  })
  const targetDirectory = createMemo(() => {
    if (worktree() === "main") return baseDirectory()
    if (worktree() === "create") return "A new isolated worktree will be created"
    if (worktree() === "existing") return existingDirectory().trim() || "Enter an existing worktree path"
    return worktree()
  })
  const targetBranch = createMemo(() => {
    if (worktree() === "create") return "Created automatically"
    return worktrees.data?.find((item) => item.directory === targetDirectory())?.branch ?? "Not detected"
  })
  const valid = createMemo(() => Boolean(baseDirectory() && (worktree() !== "existing" || existingDirectory().trim())))
  const error = createMemo(() => {
    if (!props.error) return
    if (props.error instanceof Error) return props.error.message
    return String(props.error)
  })

  return (
    <Dialog
      title="New Board session"
      description="Choose exactly where the chat will run. The session stays attached to this Board."
      class="w-full max-w-[600px]"
    >
      <form
        class="flex max-h-[min(78vh,720px)] min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          if (!valid() || props.pending) return
          props.onCreate({
            title: title().trim(),
            baseDirectory: baseDirectory(),
            worktree: worktree() === "main" || worktree() === "create"
              ? worktree() as "main" | "create"
              : { directory: worktree() === "existing" ? existingDirectory().trim() : worktree() },
          })
        }}
      >
        <div class="min-h-0 space-y-5 overflow-y-auto px-4 py-4 sm:px-5">
          <label class="block">
            <span class="mb-1.5 block text-[12px] font-[560] text-v2-text-text-muted">Session title</span>
            <input
              autofocus
              class="h-10 w-full rounded-lg bg-v2-background-bg-base px-3 text-[13px] text-v2-text-text-base outline-none ring-1 ring-inset ring-v2-border-border-muted placeholder:text-v2-text-text-faint focus:ring-v2-border-border-focus"
              placeholder="New session"
              value={title()}
              onInput={(event) => setTitle(event.currentTarget.value)}
            />
            <span class="mt-1.5 block text-[11px] leading-4 text-v2-text-text-faint">Optional. You can rename it later from the session menu.</span>
          </label>

          <div>
            <span class="mb-1.5 block text-[12px] font-[560] text-v2-text-text-muted">Repository or project folder</span>
            <div class="flex min-w-0 gap-2">
              <select
                aria-label="Repository or project folder"
                class="h-10 min-w-0 flex-1 rounded-lg bg-v2-background-bg-base px-3 text-[13px] text-v2-text-text-base outline-none ring-1 ring-inset ring-v2-border-border-muted focus:ring-v2-border-border-focus disabled:text-v2-text-text-faint"
                value={baseDirectory()}
                disabled={!projects().length && !customProject()}
                onChange={(event) => selectProject(event.currentTarget.value)}
              >
                <Show when={!baseDirectory()}>
                  <option value="">Choose a folder…</option>
                </Show>
                <Show when={customProject()}>
                  <option value={baseDirectory()}>{projectLabel(baseDirectory())} — {baseDirectory()}</option>
                </Show>
                <For each={projects()}>
                  {(item) => <option value={item.worktree}>{projectLabel(item.worktree)} — {item.worktree}</option>}
                </For>
              </select>
              <button
                type="button"
                class="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-v2-background-bg-base px-3 text-[13px] font-[560] text-v2-text-text-base ring-1 ring-inset ring-v2-border-border-muted hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-45"
                disabled={resolvingProject()}
                onClick={browseProject}
              >
                <Show when={resolvingProject()}><span aria-hidden="true" class="size-3 animate-spin rounded-full border-2 border-v2-icon-icon-muted/30 border-t-v2-icon-icon-muted" /></Show>
                {resolvingProject() ? "Opening…" : "Browse"}
              </button>
            </div>
            <span class="mt-1.5 block break-all font-mono text-[11px] leading-4 text-v2-text-text-faint">
              {baseDirectory() || "Choose any folder on this server. OpenCode will resolve its repository and worktrees."}
            </span>
            <Show when={resolveError()}>
              <p class="mt-2 rounded-lg bg-red-500/10 px-3 py-2 text-[12px] leading-5 text-red-400" role="alert">{resolveError()}</p>
            </Show>
          </div>

          <fieldset>
            <legend class="mb-2 text-[12px] font-[560] text-v2-text-text-muted">Run chat in</legend>
            <div class="space-y-2">
              <WorkspaceChoice
                checked={worktree() === "main"}
                label={project()?.vcs === "git" ? "Main worktree" : "Selected folder"}
                description={baseDirectory()}
                branch={worktrees.data?.find((item) => item.directory === baseDirectory())?.branch}
                onSelect={() => setWorktree("main")}
              />
              <Show when={project()?.vcs === "git"}>
                <WorkspaceChoice
                  checked={worktree() === "create"}
                  label="Create isolated worktree"
                  description="Create a clean worktree for this session automatically."
                  onSelect={() => setWorktree("create")}
                />
                <WorkspaceChoice
                  checked={worktree() === "existing"}
                  label="Browse existing worktrees"
                  description="Find and select a worktree already attached to this Git repository."
                  onSelect={() => {
                    setWorktree("existing")
                    setManualWorktree(false)
                  }}
                />
                <Show when={worktree() === "existing"}>
                  <div class="ml-7 overflow-hidden rounded-lg bg-v2-background-bg-base ring-1 ring-inset ring-v2-border-border-muted">
                    <div class="border-b border-v2-border-border-muted p-2">
                      <input
                        autofocus
                        class="h-9 w-full rounded-md bg-v2-background-bg-layer-01 px-3 text-[12px] text-v2-text-text-base outline-none placeholder:text-v2-text-text-faint focus:ring-1 focus:ring-v2-border-border-focus"
                        placeholder="Search worktrees"
                        value={worktreeFilter()}
                        onInput={(event) => setWorktreeFilter(event.currentTarget.value)}
                      />
                    </div>
                    <div class="max-h-44 overflow-y-auto p-1.5">
                      <Show when={!worktrees.isPending} fallback={<p class="px-3 py-5 text-center text-[12px] text-v2-text-text-muted">Finding Git worktrees…</p>}>
                        <For each={visibleWorktrees()}>
                          {(item) => (
                            <button
                              type="button"
                              class="flex w-full min-w-0 items-center gap-3 rounded-md px-2.5 py-2 text-left hover:bg-v2-overlay-simple-overlay-hover"
                              classList={{ "bg-v2-overlay-simple-overlay-hover": existingDirectory() === item.directory }}
                              onClick={() => {
                                setExistingDirectory(item.directory)
                                setManualWorktree(false)
                              }}
                            >
                              <span class="flex size-4 shrink-0 items-center justify-center rounded-full ring-1 ring-inset ring-v2-border-border-base">
                                <Show when={existingDirectory() === item.directory}><span class="size-2 rounded-full bg-v2-icon-icon-base" /></Show>
                              </span>
                              <span class="min-w-0 flex-1">
                                <span class="flex min-w-0 items-center gap-2">
                                  <span class="min-w-0 flex-1 truncate text-[12px] font-[560] text-v2-text-text-base">{projectLabel(item.directory)}</span>
                                  <Show when={item.branch}><span class="max-w-[42%] shrink-0 truncate rounded bg-v2-overlay-simple-overlay-hover px-1.5 py-0.5 text-[10px] text-v2-text-text-muted">{item.branch}</span></Show>
                                </span>
                                <span class="mt-0.5 block truncate font-mono text-[10px] text-v2-text-text-faint">{item.directory}</span>
                              </span>
                            </button>
                          )}
                        </For>
                        <Show when={!visibleWorktrees().length}>
                          <p class="px-3 py-5 text-center text-[12px] leading-5 text-v2-text-text-muted">
                            {worktreeFilter() ? "No worktree matches this search." : "No additional Git worktrees were found."}
                          </p>
                        </Show>
                      </Show>
                    </div>
                    <div class="border-t border-v2-border-border-muted p-2">
                      <button type="button" class="w-full rounded-md px-2 py-1.5 text-left text-[11px] font-[530] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover" onClick={() => setManualWorktree(!manualWorktree())}>
                        {manualWorktree() ? "Hide manual path" : "Worktree not listed? Enter path"}
                      </button>
                      <Show when={manualWorktree()}>
                        <input
                          class="mt-1.5 h-9 w-full rounded-md bg-v2-background-bg-layer-01 px-3 font-mono text-[11px] text-v2-text-text-base outline-none ring-1 ring-inset ring-v2-border-border-muted placeholder:text-v2-text-text-faint focus:ring-v2-border-border-focus"
                          placeholder="/absolute/path/to/worktree"
                          value={existingDirectory()}
                          onInput={(event) => setExistingDirectory(event.currentTarget.value)}
                        />
                      </Show>
                    </div>
                  </div>
                </Show>
              </Show>
            </div>
          </fieldset>

          <div class="space-y-2.5 rounded-lg bg-v2-background-bg-base px-3 py-3 ring-1 ring-inset ring-v2-border-border-muted">
            <div>
              <span class="block text-[10px] font-[600] uppercase tracking-[0.08em] text-v2-text-text-faint">Repository / folder</span>
              <span class="mt-1 block break-all font-mono text-[11px] leading-4 text-v2-text-text-muted">{baseDirectory() || "Not selected"}</span>
            </div>
            <div>
              <span class="block text-[10px] font-[600] uppercase tracking-[0.08em] text-v2-text-text-faint">Chat directory</span>
              <span class="mt-1 block break-all font-mono text-[11px] leading-4 text-v2-text-text-muted">{targetDirectory()}</span>
            </div>
            <div>
              <span class="block text-[10px] font-[600] uppercase tracking-[0.08em] text-v2-text-text-faint">Branch</span>
              <span class="mt-1 block text-[11px] leading-4 text-v2-text-text-muted">{targetBranch()}</span>
            </div>
          </div>

          <Show when={error()}>
            <p class="rounded-lg bg-red-500/10 px-3 py-2 text-[12px] leading-5 text-red-400" role="alert">{error()}</p>
          </Show>
        </div>
        <div class="flex shrink-0 items-center justify-end gap-2 border-t border-v2-border-border-muted px-4 py-3 sm:px-5">
          <button type="button" class="h-9 rounded-md px-3 text-[13px] font-[530] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover" disabled={props.pending} onClick={() => dialog.close()}>Cancel</button>
          <button type="submit" class="inline-flex h-9 items-center gap-2 rounded-md bg-v2-button-primary-base px-3.5 text-[13px] font-[560] text-v2-button-primary-content disabled:opacity-45" disabled={!valid() || props.pending}>
            <Show when={props.pending}><span aria-hidden="true" class="size-3 animate-spin rounded-full border-2 border-v2-button-primary-content/30 border-t-v2-button-primary-content" /></Show>
            {props.pending ? "Creating…" : "Create session"}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

function WorkspaceChoice(props: { checked: boolean; label: string; description: string; branch?: string; onSelect: () => void }) {
  return (
    <label
      class="flex cursor-pointer gap-3 rounded-lg bg-v2-background-bg-base px-3 py-2.5 ring-1 ring-inset transition-colors hover:bg-v2-overlay-simple-overlay-hover"
      classList={{
        "ring-v2-border-border-focus": props.checked,
        "ring-v2-border-border-muted": !props.checked,
      }}
    >
      <input type="radio" name="board-session-worktree" class="mt-0.5 size-4 accent-current" checked={props.checked} onChange={props.onSelect} />
      <span class="min-w-0">
        <span class="flex min-w-0 items-center gap-2">
          <span class="min-w-0 flex-1 text-[13px] font-[560] text-v2-text-text-base">{props.label}</span>
          <Show when={props.branch}><span class="max-w-[46%] shrink-0 truncate rounded bg-v2-overlay-simple-overlay-hover px-1.5 py-0.5 text-[10px] text-v2-text-text-muted">{props.branch}</span></Show>
        </span>
        <span class="mt-0.5 block break-all font-mono text-[10px] leading-4 text-v2-text-text-faint">{props.description}</span>
      </span>
    </label>
  )
}

export function BoardPage() {
  const params = useParams<{ boardId: string }>()
  const [search, setSearch] = useSearchParams<{ create?: string; worktree?: string }>()
  const serverSDK = useServerSDK()
  const dialog = useDialog()
  const navigate = useNavigate()
  const desktop = createMediaQuery("(min-width: 768px)")
  const queryClient = useQueryClient()
  const [editing, setEditing] = createSignal(false)
  const [name, setName] = createSignal("")
  const boardBar = useBoardBar()
  const boards = useBoards()
  const board = createQuery(() => ({
    queryKey: ["board", serverSDK().scope, params.boardId] as const,
    queryFn: ({ signal }) => serverSDK().client.board.get({ boardID: params.boardId }, { signal }).then((result) => result.data),
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: false,
  }))
  const sessions = createQuery(() => ({
    // This is the Board's canonical membership. Both layouts depend on it for
    // capacity, attach state, and order; a filtered mobile view must not become
    // a second (and incomplete) source of truth.
    queryKey: ["board-sessions", serverSDK().scope, params.boardId] as const,
    queryFn: async ({ signal }) => {
      const input = { limit: 4, offset: 0 }
      const result = await serverSDK().client.board.sessions({ boardID: params.boardId, limit: String(input.limit), offset: String(input.offset) }, { signal })
      return sessionPage(result.data)
    },
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: false,
  }))
  const projects = createQuery(() => ({
    queryKey: ["projects", serverSDK().scope] as const,
    queryFn: () => serverSDK().client.project.list().then((result) => result.data ?? []),
    retry: false,
  }))
  createEffect(() => {
    if (name() || !board.data?.name) return
    setName(board.data.name)
  })
  const initialProject = createMemo(() => projects.data?.find((project) => project.worktree !== "/")?.worktree ?? "")
  const invalidateBoard = () => {
    void queryClient.invalidateQueries({ queryKey: ["boards", serverSDK().scope] })
    void queryClient.invalidateQueries({ queryKey: ["board", serverSDK().scope, params.boardId] })
    void queryClient.invalidateQueries({ queryKey: ["board-sessions", serverSDK().scope, params.boardId] })
  }
  const update = createMutation(() => ({
    mutationFn: async (input: { name?: string; bookmarked?: boolean }) => {
      const result = await serverSDK().client.board.update({ boardID: params.boardId, ...input })
      if (!result.data) throw result.error
      return result.data
    },
    onSuccess: () => {
      setEditing(false)
      invalidateBoard()
    },
  }))
  const remove = createMutation(() => ({
    mutationFn: () => serverSDK().client.board.remove({ boardID: params.boardId }),
    onSuccess: () => navigate("/"),
  }))
  const removeSession = createMutation(() => ({
    mutationFn: (sessionID: string) => serverSDK().client.board.removeSession({ boardID: params.boardId, sessionID }),
    onSuccess: invalidateBoard,
  }))
  const deleteSession = createMutation(() => ({
    mutationFn: async (session: Session) => {
      const result = await serverSDK().client.session.delete({ sessionID: session.id, directory: session.directory })
      if (!result.data) throw result.error
      return result.data
    },
    onSuccess: invalidateBoard,
  }))
  const createBoardSession = createMutation(() => ({
    mutationFn: async (input: BoardSessionCreateInput) => {
      const boardID = params.boardId
      if (!boardID) throw new Error("A Board is required to create a Board session")
      const directory = input.worktree === "main"
        ? input.baseDirectory
        : input.worktree === "create"
          ? await serverSDK()
              .client.worktree.create({ directory: input.baseDirectory })
              .then((result) => {
                if (!result.data?.directory) throw result.error ?? new Error("The worktree was not created")
                return result.data.directory
              })
          : input.worktree.directory
      const created = await serverSDK().client.session.create({ directory, title: input.title || "New session" })
      if (!created.data) throw created.error
      const moved = await serverSDK().client.board.moveSession({ boardID, sessionID: created.data.id })
      if (!moved.data) throw moved.error
      return { boardID, sessionID: created.data.id }
    },
    onSuccess: ({ boardID, sessionID }) => {
      dialog.close()
      invalidateBoard()
      navigate(boardSessionHref(boardID, sessionID))
    },
  }))
  const moveSession = createMutation(() => ({
    mutationFn: (input: { boardID: string; sessionID: string }) => serverSDK().client.board.moveSession(input),
    onSuccess: invalidateBoard,
  }))
  const reorderSessions = createMutation(() => ({
    mutationFn: async (sessionIDs: string[]) => {
      const result = await serverSDK().client.board.reorderSessions({ boardID: params.boardId, sessionIDs })
      if (!result.data) throw result.error
    },
    onSuccess: invalidateBoard,
  }))
  const title = createMemo(() => board.data?.name ?? "Board")
  const atCapacity = createMemo(() => Number(board.data?.sessionCount ?? 0) >= 4)

  const createSession = (initialWorktree?: string) => {
    if (atCapacity() || createBoardSession.isPending) return
    createBoardSession.reset()
    dialog.show(() => (
      <DialogCreateBoardSession
        projects={projects.data ?? []}
        initialProject={initialProject()}
        initialWorktree={initialWorktree}
        pending={createBoardSession.isPending}
        error={createBoardSession.error}
        onProjectsChanged={() => void projects.refetch()}
        onCreate={(input) => createBoardSession.mutate(input)}
      />
    ))
  }
  createEffect(() => {
    if (search.create !== "session" || atCapacity()) return
    const worktree = search.worktree
    setSearch({ create: undefined, worktree: undefined }, { replace: true })
    createSession(worktree)
  })
  const openAttachSession = () => {
    if (atCapacity()) return
    const memberIDs = sessions.data?.items.map((session) => session.id) ?? []
    dialog.show(() => (
      <DialogAttachSession
        boardID={params.boardId}
        memberIDs={memberIDs}
        onAttached={invalidateBoard}
      />
    ))
  }
  const openManageSessions = () => {
    dialog.show(() => (
      <DialogManageBoardSessions
        boardID={params.boardId}
        boardName={title()}
        boards={boards.data ?? []}
        sessions={sessions.data?.items ?? []}
        onChanged={invalidateBoard}
      />
    ))
  }
  return (
    <PageFrame dense={desktop()}>
      <main class="relative flex h-full min-h-0 w-full flex-col">
        <Show when={boardBar.visible()}>
          <BoardHeader
            board={board.data}
            title={title()}
            editing={editing()}
            name={name()}
            createDisabled={createBoardSession.isPending}
            atCapacity={atCapacity()}
            onName={setName}
            onEdit={() => setEditing(true)}
            onSave={() => name().trim() && update.mutate({ name: name().trim() })}
            onBookmark={() => update.mutate({ bookmarked: !board.data?.bookmarked })}
            onDelete={() => window.confirm(`Delete ${title()}? Its sessions stay intact but are no longer in a Board.`) && remove.mutate()}
            onCreate={() => void createSession()}
            onAttach={openAttachSession}
            onManage={openManageSessions}
          />
        </Show>
        <Show
          when={desktop()}
          fallback={
            <MobileSessionList
              boardID={params.boardId}
              boardName={title()}
              boards={boards.data ?? []}
              topbarHidden={!boardBar.visible()}
              onMoveTo={(sessionID, boardID) => moveSession.mutate({ sessionID, boardID })}
              onRemove={(sessionID) => removeSession.mutate(sessionID)}
              onDelete={(session) => dialog.show(() => <DialogDeleteBoardSession session={session} onDelete={() => deleteSession.mutate(session)} />)}
              onCreate={() => void createSession()}
              onAttach={openAttachSession}
              allSessions={sessions.data?.items ?? []}
              membersPending={sessions.isPending}
              onReorder={(sessionIDs) => reorderSessions.mutate(sessionIDs)}
              disabled={atCapacity() || createBoardSession.isPending}
              attachDisabled={atCapacity()}
              creating={createBoardSession.isPending}
              atCapacity={atCapacity()}
            />
          }
        >
          <Show when={!sessions.isPending} fallback={<div class="p-6 text-14-regular text-v2-text-text-muted">Loading sessions…</div>}>
            <Show
              when={sessions.data?.items.length}
              fallback={<EmptyBoard onCreate={() => void createSession()} onAttach={openAttachSession} disabled={createBoardSession.isPending} attachDisabled={atCapacity()} />}
            >
              <BoardDesktopGrid
                boardID={params.boardId}
                sessions={sessions.data?.items ?? []}
              />
            </Show>
          </Show>
        </Show>
      </main>
    </PageFrame>
  )
}

function BoardHeader(props: {
  board: Board | undefined
  title: string
  editing: boolean
  name: string
  createDisabled: boolean
  atCapacity: boolean
  onName: (value: string) => void
  onEdit: () => void
  onSave: () => void
  onBookmark: () => void
  onDelete: () => void
  onCreate: () => void
  onAttach: () => void
  onManage: () => void
}) {
  const [menuOpen, setMenuOpen] = createSignal(false)
  let menu: HTMLDivElement | undefined
  createEffect(() => {
    if (!menuOpen()) return
    const close = (event: MouseEvent) => {
      if (menu?.contains(event.target as Node)) return
      setMenuOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false)
    }
    window.addEventListener("mousedown", close)
    window.addEventListener("keydown", escape)
    onCleanup(() => {
      window.removeEventListener("mousedown", close)
      window.removeEventListener("keydown", escape)
    })
  })
  return (
    <header class="relative z-[100] shrink-0 bg-v2-background-bg-base">
      <div class="flex h-11 items-center gap-2 px-3 pr-[68px] sm:px-4">
        <A href="/" target="_blank" rel="noreferrer" class="shrink-0 rounded-md px-1.5 py-1 text-[13px] font-[530] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover" aria-label="Open all Boards in a new tab">← Boards ↗</A>
        <div class="min-w-0 max-w-[58vw] sm:max-w-md">
          <Show
            when={props.editing}
            fallback={<h1 class="truncate text-[15px] font-[560] text-v2-text-text-base">{props.title}</h1>}
          >
            <input
              class="h-7 w-full max-w-md rounded-md bg-v2-background-bg-layer-01 px-2 text-[14px] font-[560] text-v2-text-text-base outline-none ring-1 ring-inset ring-v2-border-border-focus"
              value={props.name}
              onInput={(event) => props.onName(event.currentTarget.value)}
              onKeyDown={(event) => event.key === "Enter" && props.onSave()}
            />
          </Show>
        </div>
        <div ref={menu} class="relative shrink-0">
          <button
            type="button"
            class="flex size-8 items-center justify-center rounded-md text-[17px] tracking-[0.08em] text-v2-text-text-muted hover:bg-v2-overlay-simple-overlay-hover aria-expanded:bg-v2-overlay-simple-overlay-hover"
            aria-label="Board actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen()}
            onClick={() => setMenuOpen(!menuOpen())}
          >
            •••
          </button>
          <Show when={menuOpen()}>
            <div class="absolute left-0 top-10 z-[60] flex w-56 flex-col gap-0.5 rounded-xl bg-v2-background-bg-layer-01 p-1.5 shadow-[var(--v2-elevation-floating)]" role="menu" aria-label="Board actions">
              <button class="rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => { setMenuOpen(false); props.editing ? props.onSave() : props.onEdit() }}>{props.editing ? "Save name" : "Rename Board"}</button>
              <button class="rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => { setMenuOpen(false); props.onBookmark() }}>{props.board?.bookmarked ? "Remove bookmark" : "Bookmark Board"}</button>
              <button class="rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-45" role="menuitem" disabled={props.atCapacity} onClick={() => { setMenuOpen(false); props.onAttach() }}>{props.atCapacity ? "Board full (max 4)" : "Add existing session"}</button>
              <button class="rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-v2-text-text-base hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => { setMenuOpen(false); props.onManage() }}>Manage sessions</button>
              <div class="mt-1 bg-v2-background-bg-base p-2">
                <button class="h-8 w-full rounded-md bg-v2-button-primary-base px-3 text-left text-[13px] font-[530] text-v2-button-primary-content disabled:opacity-50" role="menuitem" disabled={props.createDisabled || props.atCapacity} onClick={() => { setMenuOpen(false); props.onCreate() }}>
                  {props.atCapacity ? "Board full (max 4)" : "New session"}
                </button>
              </div>
              <button class="mt-1 rounded-lg px-3 py-2 text-left text-[13px] font-[530] text-red-400 hover:bg-v2-overlay-simple-overlay-hover" role="menuitem" onClick={() => { setMenuOpen(false); props.onDelete() }}>Delete Board</button>
            </div>
          </Show>
        </div>
      </div>
    </header>
  )
}

function EmptyBoard(props: { disabled: boolean; attachDisabled?: boolean; onCreate: () => void; onAttach: () => void }) {
  return (
    <div class="m-4 flex min-h-[240px] flex-col items-center justify-center rounded-xl bg-v2-background-bg-layer-01 p-8 text-center">
      <p class="text-[15px] font-[560] text-v2-text-text-base">This Board has no sessions yet.</p>
      <p class="mt-1 max-w-md text-[13px] leading-5 text-v2-text-text-muted">Start a session here. It will remain in this Board and open at its Board URL.</p>
      <div class="mt-5 flex flex-wrap justify-center gap-2">
        <button class="h-9 rounded-md bg-v2-button-primary-base px-3.5 text-[13px] font-[530] text-v2-button-primary-content disabled:opacity-50" disabled={props.disabled} onClick={props.onCreate}>
          Create session
        </button>
        <button class="h-9 rounded-md bg-v2-background-bg-base px-3.5 text-[13px] font-[530] text-v2-text-text-base ring-1 ring-inset ring-v2-border-border-muted hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-50" disabled={props.attachDisabled} onClick={props.onAttach}>
          Add existing session
        </button>
      </div>
    </div>
  )
}

function DialogAttachSession(props: { boardID: string; memberIDs: string[]; onAttached: () => void }) {
  const serverSDK = useServerSDK()
  const dialog = useDialog()
  const [search, setSearch] = createSignal("")
  const sessions = createQuery(() => ({
    queryKey: ["board-attach-sessions", serverSDK().scope] as const,
    queryFn: async ({ signal }) => {
      const projects = await serverSDK().client.project.list(undefined, { signal }).then((result) => result.data ?? [])
      const lists = await Promise.all(
        projects.map((project) =>
          serverSDK()
            .client.session.list({ directory: project.worktree, limit: 100, roots: true }, { signal })
            .then((result) => result.data ?? []),
        ),
      )
      const unique = new Map<string, Session>()
      for (const session of lists.flat()) if (!session.parentID) unique.set(session.id, session)
      return [...unique.values()].sort((a, b) => Number(b.time.updated) - Number(a.time.updated))
    },
    retry: false,
  }))
  const matches = createMemo(() => {
    const needle = search().trim().toLowerCase()
    return (sessions.data ?? []).filter((session) =>
      !needle || [session.title, projectLabel(session.directory), session.directory].some((value) => value.toLowerCase().includes(needle)),
    )
  })
  const attach = createMutation(() => ({
    mutationFn: async (sessionID: string) => {
      const result = await serverSDK().client.board.moveSession({ boardID: props.boardID, sessionID })
      if (!result.data) throw result.error
    },
    onSuccess: () => {
      props.onAttached()
      dialog.close()
    },
  }))
  const member = (sessionID: string) => props.memberIDs.includes(sessionID)
  return (
    <Dialog title="Add existing session" description="Search your root sessions, then add one to this Board." class="w-full max-w-[620px]">
      <div class="flex min-h-0 flex-col gap-3 p-3">
        <input
          autofocus
          class="h-10 w-full rounded-md bg-v2-background-bg-layer-01 px-3 text-[14px] text-v2-text-text-base outline-none ring-1 ring-inset ring-v2-border-border-muted placeholder:text-v2-text-text-faint focus:ring-v2-border-border-focus"
          placeholder="Search sessions"
          value={search()}
          onInput={(event) => setSearch(event.currentTarget.value)}
        />
        <div class="max-h-[min(480px,calc(100vh-260px))] overflow-y-auto rounded-lg bg-v2-background-bg-layer-01 p-1">
          <Show when={!sessions.isPending} fallback={<p class="px-3 py-8 text-center text-[13px] text-v2-text-text-muted">Finding sessions…</p>}>
            <Show when={matches().length} fallback={<p class="px-3 py-8 text-center text-[13px] text-v2-text-text-muted">No root sessions match that search.</p>}>
              <For each={matches()}>{(session) => (
                <button
                  type="button"
                  class="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left hover:bg-v2-overlay-simple-overlay-hover disabled:opacity-50"
                  disabled={member(session.id) || attach.isPending}
                  onClick={() => attach.mutate(session.id)}
                >
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-[14px] font-[560] text-v2-text-text-base">{session.title || "Untitled session"}</span>
                    <span class="mt-0.5 block truncate text-[12px] text-v2-text-text-faint">{projectLabel(session.directory)} · Updated {relativeTime(session.time.updated)}</span>
                  </span>
                  <span class="shrink-0 text-[12px] font-[530] text-v2-text-text-muted">{member(session.id) ? "In this Board" : "Add"}</span>
                </button>
              )}</For>
            </Show>
          </Show>
        </div>
      </div>
    </Dialog>
  )
}

/**
 * The grid deliberately has no permanent navigation chrome. This is the
 * complete, named membership control surface: it keeps Board administration
 * close to the Board title without taking space away from active work.
 */
function DialogManageBoardSessions(props: {
  boardID: string
  boardName: string
  boards: Board[]
  sessions: Session[]
  onChanged: () => void
}) {
  const serverSDK = useServerSDK()
  const dialog = useDialog()
  const navigate = useNavigate()
  const [members, setMembers] = createSignal(props.sessions)
  const remove = createMutation(() => ({
    mutationFn: async (sessionID: string) => {
      const result = await serverSDK().client.board.removeSession({ boardID: props.boardID, sessionID })
      if (!result.data) throw result.error
      return sessionID
    },
    onSuccess: (sessionID) => {
      setMembers((current) => current.filter((session) => session.id !== sessionID))
      props.onChanged()
    },
  }))
  const move = createMutation(() => ({
    mutationFn: async (input: { sessionID: string; boardID: string }) => {
      const result = await serverSDK().client.board.moveSession({ boardID: input.boardID, sessionID: input.sessionID })
      if (!result.data) throw result.error
      return input.sessionID
    },
    onSuccess: (sessionID) => {
      setMembers((current) => current.filter((session) => session.id !== sessionID))
      props.onChanged()
    },
  }))
  const reorder = createMutation(() => ({
    mutationFn: async (next: Session[]) => {
      const result = await serverSDK().client.board.reorderSessions({ boardID: props.boardID, sessionIDs: next.map((session) => session.id) })
      if (!result.data) throw result.error
      return next
    },
    onSuccess: (next) => {
      setMembers(next)
      props.onChanged()
    },
  }))
  const reorderBy = (sessionID: string, direction: -1 | 1) => {
    const current = members()
    const index = current.findIndex((session) => session.id === sessionID)
    const target = index + direction
    if (index < 0 || target < 0 || target >= current.length || reorder.isPending) return
    const next = [...current]
    ;[next[index], next[target]] = [next[target], next[index]]
    reorder.mutate(next)
  }
  const busy = () => remove.isPending || move.isPending || reorder.isPending
  return (
    <Dialog title="Manage sessions" description={`Organize the sessions in ${props.boardName}.`} class="w-full max-w-[620px]">
      <div class="flex min-h-0 flex-col gap-3 p-3">
        <Show when={members().length} fallback={<p class="px-3 py-8 text-center text-[13px] text-v2-text-text-muted">This Board has no sessions yet.</p>}>
          <div class="max-h-[min(480px,calc(100vh-220px))] overflow-y-auto rounded-lg bg-v2-background-bg-layer-01 p-1">
            <For each={members()}>{(session, index) => (
              <div class="flex min-w-0 items-center gap-2 rounded-md px-2 py-2 hover:bg-v2-overlay-simple-overlay-hover">
                <span class="flex size-7 shrink-0 items-center justify-center rounded-md bg-v2-background-bg-base text-[11px] font-[560] tabular-nums text-v2-text-text-faint">{index() + 1}</span>
                <button
                  type="button"
                  class="min-w-0 flex-1 text-left"
                  onClick={() => { dialog.close(); navigate(boardSessionHref(props.boardID, session.id)) }}
                >
                  <span class="block truncate text-[13px] font-[560] text-v2-text-text-base">{session.title || "Untitled session"}</span>
                  <span class="mt-0.5 block truncate text-[11px] text-v2-text-text-faint">{projectLabel(session.directory)} · Updated {relativeTime(session.time.updated)}</span>
                </button>
                <div class="flex shrink-0 items-center gap-0.5">
                  <button type="button" class="flex size-7 items-center justify-center rounded-md text-[15px] text-v2-text-text-muted hover:bg-v2-background-bg-base disabled:opacity-35" disabled={busy() || index() === 0} aria-label={`Move ${session.title} earlier`} onClick={() => reorderBy(session.id, -1)}>↑</button>
                  <button type="button" class="flex size-7 items-center justify-center rounded-md text-[15px] text-v2-text-text-muted hover:bg-v2-background-bg-base disabled:opacity-35" disabled={busy() || index() === members().length - 1} aria-label={`Move ${session.title} later`} onClick={() => reorderBy(session.id, 1)}>↓</button>
                </div>
                <select
                  class="h-7 max-w-[112px] rounded-md bg-v2-background-bg-base px-1.5 text-[11px] text-v2-text-text-muted outline-none ring-1 ring-inset ring-v2-border-border-muted focus:ring-v2-border-border-focus disabled:opacity-50"
                  value={props.boardID}
                  disabled={busy()}
                  aria-label={`Move ${session.title} to another Board`}
                  onChange={(event) => {
                    const boardID = event.currentTarget.value
                    if (boardID !== props.boardID) move.mutate({ sessionID: session.id, boardID })
                  }}
                >
                  <For each={props.boards}>{(board) => <option value={board.id} disabled={board.id !== props.boardID && Number(board.sessionCount) >= 4}>{board.id === props.boardID ? "Move to…" : `${board.name}${Number(board.sessionCount) >= 4 ? " — full" : ""}`}</option>}</For>
                </select>
                <button type="button" class="flex size-7 shrink-0 items-center justify-center rounded-md text-[15px] text-red-400 hover:bg-v2-background-bg-base disabled:opacity-35" disabled={busy()} aria-label={`Remove ${session.title} from Board`} onClick={() => remove.mutate(session.id)}>×</button>
              </div>
            )}</For>
          </div>
        </Show>
      </div>
    </Dialog>
  )
}

function BoardDesktopGrid(props: { boardID: string; sessions: Session[] }) {
  const [active, setActive] = createSignal(props.sessions[0]?.id)
  const panes = new Map<string, HTMLElement>()
  const gridClass = createMemo(() => {
    const count = props.sessions.length
    return {
      "lg:grid-cols-2": count > 1,
      "lg:grid-rows-2": count > 2,
    }
  })
  createEffect(() => {
    if (!props.sessions.some((session) => session.id === active())) setActive(props.sessions[0]?.id)
  })

  const currentIndex = () => Math.max(0, props.sessions.findIndex((session) => session.id === active()))
  const focusSession = (index: number, composer = true) => {
    const session = props.sessions[index]
    if (!session) return
    setActive(session.id)
    requestAnimationFrame(() => {
      const pane = panes.get(session.id)
      if (!pane) return
      const editor = pane.querySelector<HTMLElement>('[data-component="prompt-input"]')
      if (composer && editor) {
        editor.focus({ preventScroll: true })
        return
      }
      pane.focus({ preventScroll: true })
    })
  }
  const cycle = (direction: 1 | -1) => {
    const count = props.sessions.length
    if (!count) return
    focusSession((currentIndex() + direction + count) % count)
  }
  const move = (key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown") => {
    const count = props.sessions.length
    const index = currentIndex()
    const columns = count > 1 ? 2 : 1
    let next = index
    if (key === "ArrowLeft" && index % columns !== 0) next = index - 1
    if (key === "ArrowRight" && index % columns !== columns - 1 && index + 1 < count) next = index + 1
    if (key === "ArrowUp" && index - columns >= 0) next = index - columns
    if (key === "ArrowDown" && index + columns < count) next = index + columns
    if (next !== index) focusSession(next)
  }
  const editable = (target: EventTarget | null) =>
    target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
  const interactive = (target: EventTarget | null) =>
    target instanceof HTMLElement && Boolean(target.closest('a, button, input, textarea, select, [contenteditable="true"], [role="button"]'))
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey) return
    if (event.key === "Tab") {
      event.preventDefault()
      cycle(event.shiftKey ? -1 : 1)
      return
    }
    if (event.altKey && /^[1-4]$/.test(event.key)) {
      event.preventDefault()
      focusSession(Number(event.key) - 1)
      return
    }
    if (event.key === "Escape" && editable(event.target)) {
      event.preventDefault()
      focusSession(currentIndex(), false)
      return
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return
    if (editable(event.target) && !event.altKey) return
    event.preventDefault()
    move(event.key as "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown")
  }
  return (
    <section
      class="flex min-h-0 flex-1 flex-col overflow-hidden"
      aria-label="Board session grid. Tab cycles sessions. Alt plus arrow keys moves between sessions."
      aria-keyshortcuts="Tab Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+1 Alt+2 Alt+3 Alt+4"
      onKeyDown={onKeyDown}
    >
      <div class="grid min-h-0 flex-1 grid-cols-1 gap-px overflow-auto bg-v2-background-bg-layer-01" classList={gridClass()}>
      <For each={props.sessions}>
        {(session) => (
          <BoardDesktopPane
            boardID={props.boardID}
            session={session}
            active={active() === session.id}
            setPane={(element) => panes.set(session.id, element)}
            onFocus={() => setActive(session.id)}
            onSelect={() => setActive(session.id)}
            onActivate={(focusComposer) => {
              const index = props.sessions.findIndex((item) => item.id === session.id)
              if (index >= 0) focusSession(index, focusComposer)
            }}
          />
        )}
      </For>
      </div>
    </section>
  )
}

/** A Board pane mounts the real session route, but is sourced from Board membership rather than tabs. */
function BoardDesktopPane(props: {
  boardID: string
  session: Session
  active: boolean
  setPane: (element: HTMLElement) => void
  onFocus: () => void
  onSelect: () => void
  onActivate: (focusComposer: boolean) => void
}) {
  const server = useServer()
  const history = createMemoryHistory()
  createEffect(() => {
    history.set({ value: serverSessionHref(server.key, props.session.id), replace: true, scroll: false })
  })
  return (
    <article
      ref={props.setPane}
      tabindex="-1"
      class="relative min-h-0 min-w-0 overflow-hidden bg-v2-background-bg-base"
      classList={{ "ring-2 ring-inset ring-v2-border-border-strong": props.active }}
      onFocusIn={props.onFocus}
      onPointerDown={props.onSelect}
      onClick={(event) => {
        if (!isInteractiveTarget(event.target)) props.onActivate(true)
      }}
    >
      <div class="absolute right-12 top-2 z-50">
        <A
          href={boardSessionHref(props.boardID, props.session.id)}
          class="flex size-7 items-center justify-center rounded-md text-v2-icon-icon-muted outline-none transition-colors hover:bg-v2-overlay-simple-overlay-hover hover:text-v2-icon-icon-base focus-visible:bg-v2-overlay-simple-overlay-hover"
          aria-label={`Open ${props.session.title || "session"} full screen`}
          title="Open full screen"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
            <path d="M8 3h3v3M11 3 7.75 6.25M6 11H3V8M3 11l3.25-3.25" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </A>
      </div>
      <BoardPaneActiveContext.Provider value={() => props.active}>
        <BoardScopeContext.Provider value={() => props.boardID}>
          <MemoryRouter history={history}>
            <Route path="/server/:serverKey/session/:id" component={TargetSessionRouteContent} />
          </MemoryRouter>
        </BoardScopeContext.Provider>
      </BoardPaneActiveContext.Provider>
    </article>
  )
}

function isInteractiveTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && Boolean(target.closest('a, button, input, textarea, select, [contenteditable="true"], [role="button"]'))
}

function MobileSessionList(props: {
  boardID: string
  boardName: string
  boards: Board[]
  topbarHidden: boolean
  onMoveTo: (sessionID: string, boardID: string) => void
  onRemove: (sessionID: string) => void
  onDelete: (session: Session) => void
  onCreate: () => void
  onAttach: () => void
  allSessions: Session[]
  membersPending: boolean
  onReorder: (sessionIDs: string[]) => void
  disabled: boolean
  attachDisabled: boolean
  creating: boolean
  atCapacity: boolean
}) {
  const serverSDK = useServerSDK()
  const [filter, setFilter] = createSignal("")
  const sessions = createQuery(() => ({
    enabled: Boolean(filter().trim()),
    queryKey: ["board-sessions", serverSDK().scope, props.boardID, "mobile", filter()] as const,
    queryFn: async ({ signal }) => {
      const input = { limit: 4, offset: 0, search: filter().trim() || undefined }
      const result = await serverSDK().client.board.sessions({
        boardID: props.boardID,
        limit: String(input.limit),
        offset: String(input.offset),
        search: input.search,
      }, { signal })
      return sessionPage(result.data)
    },
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: false,
  }))
  const visibleSessions = createMemo(() => filter().trim() ? sessions.data?.items ?? [] : props.allSessions)
  const loading = createMemo(() => filter().trim() ? sessions.isPending : props.membersPending)
  const branches = createQuery(() => ({
    enabled: Boolean(props.allSessions.length),
    queryKey: ["board-session-branches", serverSDK().scope, props.boardID, props.allSessions.map((session) => session.directory).join("\0")] as const,
    queryFn: () =>
      Promise.all(
        props.allSessions.map((session) =>
          serverSDK()
            .client.vcs.get({ directory: session.directory })
            .then((result) => [session.directory, result.data?.branch] as const)
            .catch(() => [session.directory, undefined] as const),
        ),
      ).then((items) => Object.fromEntries(items)),
    retry: false,
  }))
  const [dragging, setDragging] = createSignal<string>()
  const [dragOver, setDragOver] = createSignal<{ id: string; after: boolean }>()
  const finishDrag = () => {
    const sessionID = dragging()
    const target = dragOver()
    setDragging()
    setDragOver()
    if (!sessionID || !target || sessionID === target.id) return
    const current = props.allSessions
    const from = current.findIndex((session) => session.id === sessionID)
    const targetIndex = current.findIndex((session) => session.id === target.id)
    if (from < 0 || targetIndex < 0) return
    const next = [...current]
    const [moved] = next.splice(from, 1)
    let insertAt = targetIndex + (target.after ? 1 : 0)
    if (from < insertAt) insertAt--
    next.splice(insertAt, 0, moved)
    if (next.some((session, index) => session.id !== current[index]?.id)) props.onReorder(next.map((session) => session.id))
  }
  return (
    <section class="flex min-h-0 flex-1 flex-col overflow-auto p-3">
      <div class="sticky top-0 z-10 -mx-3 -mt-3 bg-v2-background-bg-base px-3 pb-3" classList={{ "pt-3": !props.topbarHidden, "pt-9": props.topbarHidden }}>
        <div class="flex gap-2">
          <div class="relative min-w-0 flex-1">
          <span aria-hidden="true" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[17px] leading-none text-v2-icon-icon-muted">⌕</span>
          <input
            class="h-10 w-full rounded-lg bg-v2-background-bg-layer-01 py-2 pl-9 pr-3 text-[13px] text-v2-text-text-base outline-none ring-1 ring-inset ring-v2-border-border-muted placeholder:text-v2-text-text-faint focus:ring-v2-border-border-focus"
            placeholder={`Search ${props.boardName}`}
            value={filter()}
            onInput={(event) => setFilter(event.currentTarget.value)}
          />
          </div>
          <Show when={!props.atCapacity}>
            <MobileAddSessionMenu
              onCreate={props.onCreate}
              onAttach={props.onAttach}
              createDisabled={props.disabled}
              attachDisabled={props.attachDisabled}
              creating={props.creating}
              atCapacity={props.atCapacity}
            />
          </Show>
        </div>
      </div>
      <Show when={!loading()} fallback={<p class="py-10 text-center text-[13px] text-v2-text-text-muted">Loading sessions…</p>}>
        <Show
          when={visibleSessions().length}
          fallback={
            <Show
              when={filter().trim()}
              fallback={<EmptyBoard disabled={props.disabled} onCreate={props.onCreate} onAttach={props.onAttach} attachDisabled={props.attachDisabled} />}
            >
              <p class="py-10 text-center text-[13px] text-v2-text-text-muted">No session matches that search.</p>
            </Show>
          }
        >
          <div class="mt-3 flex flex-col gap-2">
            <For each={visibleSessions()}>
              {(session, index) => (
                <BoardSessionListRow
                  boardID={props.boardID}
                  session={session}
                  branch={branches.data?.[session.directory]}
                  index={index()}
                  boards={props.boards}
                  reorderable={!filter().trim()}
                  dragging={dragging() === session.id}
                  dragOver={dragOver()?.id === session.id ? dragOver() : undefined}
                  onDragStart={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId)
                    setDragging(session.id)
                    setDragOver({ id: session.id, after: false })
                  }}
                  onDragMove={(event) => {
                    if (dragging() !== session.id) return
                    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-board-session-id]")
                    const id = target?.dataset.boardSessionId
                    if (!id) return
                    const bounds = target.getBoundingClientRect()
                    setDragOver({ id, after: event.clientY > bounds.top + bounds.height / 2 })
                  }}
                  onDragEnd={finishDrag}
                  onMoveTo={(boardID) => props.onMoveTo(session.id, boardID)}
                  onRemove={() => props.onRemove(session.id)}
                  onDelete={() => props.onDelete(session)}
                />
              )}
            </For>
          </div>
        </Show>
      </Show>
    </section>
  )
}
