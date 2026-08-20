export * as Board from "./board"

import { BoardSessionTable, BoardTable, BoardWorkspaceTable } from "@opencode-ai/core/board/sql"
import { Database } from "@opencode-ai/core/database/database"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { SessionTable } from "@opencode-ai/core/session/sql"
import { Context, Effect, Layer, Schema } from "effect"
import { and, asc, count as rowCount, desc, eq, max } from "drizzle-orm"
import { Identifier } from "@/id/id"
import { SessionID } from "@/session/schema"
import { BoardID, WorkspaceID, type Info, type Workspace } from "./schema"

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("Board.NotFoundError", {
  boardID: BoardID,
}) {}

/** A Board is deliberately a small, glanceable workspace rather than a session archive. */
export const SESSION_LIMIT = 4

export class CapacityExceededError extends Schema.TaggedErrorClass<CapacityExceededError>()("Board.CapacityExceededError", {
  boardID: BoardID,
}) {}

export class WorkspaceNotFoundError extends Schema.TaggedErrorClass<WorkspaceNotFoundError>()("Board.WorkspaceNotFoundError", {
  workspaceID: WorkspaceID,
}) {}

export class WorkspaceDirectoryConflictError extends Schema.TaggedErrorClass<WorkspaceDirectoryConflictError>()("Board.WorkspaceDirectoryConflictError", {
  boardID: BoardID,
  directory: Schema.String,
}) {}

export class SessionNotFoundError extends Schema.TaggedErrorClass<SessionNotFoundError>()("Board.SessionNotFoundError", {
  boardID: BoardID,
  sessionID: SessionID,
}) {}

export interface Interface {
  readonly list: () => Effect.Effect<Info[]>
  readonly get: (boardID: BoardID) => Effect.Effect<Info, NotFoundError>
  readonly create: (input: { name: string }) => Effect.Effect<Info>
  readonly update: (input: { boardID: BoardID; name?: string; bookmarked?: boolean }) => Effect.Effect<Info, NotFoundError>
  readonly remove: (boardID: BoardID) => Effect.Effect<void, NotFoundError>
  readonly sessions: (boardID: BoardID) => Effect.Effect<{ sessionID: SessionID; position: number }[], NotFoundError>
  readonly workspaces: (boardID: BoardID) => Effect.Effect<Workspace[], NotFoundError>
  readonly createWorkspace: (input: { boardID: BoardID; name: string; directory: string }) => Effect.Effect<Workspace, NotFoundError | WorkspaceDirectoryConflictError>
  readonly updateWorkspace: (input: { boardID: BoardID; workspaceID: WorkspaceID; name?: string; directory?: string }) => Effect.Effect<Workspace, NotFoundError | WorkspaceNotFoundError | WorkspaceDirectoryConflictError>
  readonly removeWorkspace: (input: { boardID: BoardID; workspaceID: WorkspaceID }) => Effect.Effect<void, NotFoundError | WorkspaceNotFoundError>
  readonly sessionWorkspace: (input: { boardID: BoardID; sessionID: SessionID }) => Effect.Effect<Workspace | undefined, NotFoundError | SessionNotFoundError>
  readonly setSessionWorkspace: (input: { boardID: BoardID; sessionID: SessionID; workspaceID?: WorkspaceID }) => Effect.Effect<void, NotFoundError | WorkspaceNotFoundError | SessionNotFoundError>
  readonly contains: (input: { boardID: BoardID; sessionID: SessionID }) => Effect.Effect<boolean, NotFoundError>
  readonly moveSession: (
    input: { boardID: BoardID; sessionID: SessionID },
  ) => Effect.Effect<void, NotFoundError | CapacityExceededError>
  readonly removeSession: (input: { boardID: BoardID; sessionID: SessionID }) => Effect.Effect<void, NotFoundError>
  readonly reorderSessions: (input: { boardID: BoardID; sessionIDs: readonly SessionID[] }) => Effect.Effect<void, NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Board") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const { db } = yield* Database.Service

    const count = (boardID: BoardID) =>
      db
        .select({ value: rowCount() })
        .from(BoardSessionTable)
        .where(eq(BoardSessionTable.board_id, boardID))
        .get()
        .pipe(Effect.orDie, Effect.map((row) => row?.value ?? 0))

    const nextPosition = (boardID: BoardID) =>
      db
        .select({ value: max(BoardSessionTable.position) })
        .from(BoardSessionTable)
        .where(eq(BoardSessionTable.board_id, boardID))
        .get()
        .pipe(Effect.orDie, Effect.map((row) => (row?.value ?? -1) + 1))

    const info = Effect.fn("Board.info")(function* (boardID: BoardID) {
      const row = yield* db.select().from(BoardTable).where(eq(BoardTable.id, boardID)).get().pipe(Effect.orDie)
      if (!row) return yield* new NotFoundError({ boardID })
      return {
        id: BoardID.make(row.id),
        name: row.name,
        bookmarked: row.bookmarked,
        sessionCount: yield* count(boardID),
        time: { created: row.time_created, updated: row.time_updated },
      }
    })

    const sessions = Effect.fn("Board.sessions")(function* (boardID: BoardID) {
      yield* info(boardID)
      const rows = yield* db
        .select()
        .from(BoardSessionTable)
        .where(eq(BoardSessionTable.board_id, boardID))
        .orderBy(asc(BoardSessionTable.position), asc(BoardSessionTable.session_id))
        .all()
        .pipe(Effect.orDie)
      return rows.map((row) => ({ sessionID: SessionID.make(row.session_id), position: row.position }))
    })

    /**
     * Resolves the mounted Board session that owns a session lineage.
     *
     * Subagent sessions are not mounted as extra Board panes and must not count
     * toward the four-session limit. They inherit access and workspace from the
     * first explicitly mounted ancestor. An explicit mount on any Board is a
     * boundary: a session mounted elsewhere never leaks through its old parent.
     */
    const mountedSession = Effect.fn("Board.mountedSession")(function* (
      boardID: BoardID,
      sessionID: SessionID,
      visited: ReadonlySet<SessionID> = new Set(),
    ): Effect.fn.Return<{
      sessionID: SessionID
      workspaceID: WorkspaceID | undefined
    } | undefined> {
      if (visited.has(sessionID)) return undefined

      const mounted = yield* db
        .select({ boardID: BoardSessionTable.board_id, workspaceID: BoardSessionTable.workspace_id })
        .from(BoardSessionTable)
        .where(eq(BoardSessionTable.session_id, sessionID))
        .get()
        .pipe(Effect.orDie)
      if (mounted) {
        if (mounted.boardID !== boardID) return undefined
        return {
          sessionID,
          workspaceID: mounted.workspaceID ? WorkspaceID.make(mounted.workspaceID) : undefined,
        }
      }

      const session = yield* db
        .select({ parentID: SessionTable.parent_id })
        .from(SessionTable)
        .where(eq(SessionTable.id, sessionID))
        .get()
        .pipe(Effect.orDie)
      if (!session?.parentID) return undefined
      return yield* mountedSession(boardID, SessionID.make(session.parentID), new Set([...visited, sessionID]))
    })

    const workspace = Effect.fn("Board.workspace")(function* (boardID: BoardID, workspaceID: WorkspaceID) {
      const row = yield* db
        .select()
        .from(BoardWorkspaceTable)
        .where(and(eq(BoardWorkspaceTable.id, workspaceID), eq(BoardWorkspaceTable.board_id, boardID)))
        .get()
        .pipe(Effect.orDie)
      if (!row) return yield* new WorkspaceNotFoundError({ workspaceID })
      return {
        id: WorkspaceID.make(row.id),
        boardID: BoardID.make(row.board_id),
        name: row.name,
        directory: row.directory,
        time: { created: row.time_created, updated: row.time_updated },
      } satisfies Workspace
    })

    const touch = (boardID: BoardID) =>
      db.update(BoardTable).set({ time_updated: Date.now() }).where(eq(BoardTable.id, boardID)).run().pipe(Effect.orDie)

    return Service.of({
      list: Effect.fn("Board.list")(function* () {
        const rows = yield* db
          .select()
          .from(BoardTable)
          .orderBy(desc(BoardTable.bookmarked), desc(BoardTable.time_updated), asc(BoardTable.id))
          .all()
          .pipe(Effect.orDie)
        return yield* Effect.forEach(rows, (row) => info(BoardID.make(row.id)).pipe(Effect.orDie))
      }),
      get: info,
      create: Effect.fn("Board.create")(function* (input) {
        const name = input.name.trim()
        if (!name) return yield* Effect.die("Board names cannot be blank")
        const id = BoardID.make(Identifier.create("brd", "ascending"))
        const now = Date.now()
        yield* db.insert(BoardTable).values({ id, name, time_created: now, time_updated: now }).run().pipe(Effect.orDie)
        return yield* info(id).pipe(Effect.orDie)
      }),
      update: Effect.fn("Board.update")(function* (input) {
        yield* info(input.boardID)
        const name = input.name?.trim()
        if (name === "") return yield* Effect.die("Board names cannot be blank")
        yield* db
          .update(BoardTable)
          .set({
            ...(name === undefined ? {} : { name }),
            ...(input.bookmarked === undefined ? {} : { bookmarked: input.bookmarked }),
            time_updated: Date.now(),
          })
          .where(eq(BoardTable.id, input.boardID))
          .run()
          .pipe(Effect.orDie)
        return yield* info(input.boardID)
      }),
      remove: Effect.fn("Board.remove")(function* (boardID) {
        yield* info(boardID)
        yield* db.delete(BoardTable).where(eq(BoardTable.id, boardID)).run().pipe(Effect.orDie)
      }),
      sessions,
      workspaces: Effect.fn("Board.workspaces")(function* (boardID: BoardID) {
        yield* info(boardID)
        const rows = yield* db
          .select()
          .from(BoardWorkspaceTable)
          .where(eq(BoardWorkspaceTable.board_id, boardID))
          .orderBy(asc(BoardWorkspaceTable.name), asc(BoardWorkspaceTable.id))
          .all()
          .pipe(Effect.orDie)
        return rows.map((row) => ({
          id: WorkspaceID.make(row.id),
          boardID: BoardID.make(row.board_id),
          name: row.name,
          directory: row.directory,
          time: { created: row.time_created, updated: row.time_updated },
        }))
      }),
      createWorkspace: Effect.fn("Board.createWorkspace")(function* (input) {
        yield* info(input.boardID)
        const name = input.name.trim()
        const directory = input.directory.trim()
        if (!name || !directory) return yield* Effect.die("Workspace name and directory cannot be blank")
        const existing = yield* db
          .select({ id: BoardWorkspaceTable.id })
          .from(BoardWorkspaceTable)
          .where(and(eq(BoardWorkspaceTable.board_id, input.boardID), eq(BoardWorkspaceTable.directory, directory)))
          .get()
          .pipe(Effect.orDie)
        if (existing) return yield* new WorkspaceDirectoryConflictError({ boardID: input.boardID, directory })
        const id = WorkspaceID.make(Identifier.create("bws", "ascending"))
        const now = Date.now()
        yield* db.insert(BoardWorkspaceTable).values({ id, board_id: input.boardID, name, directory, time_created: now, time_updated: now }).run().pipe(Effect.orDie)
        yield* touch(input.boardID)
        return yield* workspace(input.boardID, id).pipe(Effect.orDie)
      }),
      updateWorkspace: Effect.fn("Board.updateWorkspace")(function* (input) {
        yield* info(input.boardID)
        const current = yield* workspace(input.boardID, input.workspaceID)
        const name = input.name === undefined ? current.name : input.name.trim()
        const directory = input.directory === undefined ? current.directory : input.directory.trim()
        if (!name || !directory) return yield* Effect.die("Workspace name and directory cannot be blank")
        if (directory !== current.directory) {
          const existing = yield* db
            .select({ id: BoardWorkspaceTable.id })
            .from(BoardWorkspaceTable)
            .where(and(eq(BoardWorkspaceTable.board_id, input.boardID), eq(BoardWorkspaceTable.directory, directory)))
            .get()
            .pipe(Effect.orDie)
          if (existing) return yield* new WorkspaceDirectoryConflictError({ boardID: input.boardID, directory })
        }
        yield* db
          .update(BoardWorkspaceTable)
          .set({ name, directory, time_updated: Date.now() })
          .where(eq(BoardWorkspaceTable.id, input.workspaceID))
          .run()
          .pipe(Effect.orDie)
        yield* touch(input.boardID)
        return yield* workspace(input.boardID, input.workspaceID).pipe(Effect.orDie)
      }),
      removeWorkspace: Effect.fn("Board.removeWorkspace")(function* (input) {
        yield* info(input.boardID)
        yield* workspace(input.boardID, input.workspaceID)
        // Do this explicitly as well as declaring ON DELETE SET NULL. It keeps
        // old SQLite files correct even if foreign-key enforcement was disabled.
        yield* db.transaction((tx) =>
          Effect.gen(function* () {
            yield* tx.update(BoardSessionTable).set({ workspace_id: null }).where(eq(BoardSessionTable.workspace_id, input.workspaceID)).run()
            yield* tx.delete(BoardWorkspaceTable).where(eq(BoardWorkspaceTable.id, input.workspaceID)).run()
          }),
        ).pipe(Effect.orDie)
        yield* touch(input.boardID)
      }),
      sessionWorkspace: Effect.fn("Board.sessionWorkspace")(function* (input) {
        yield* info(input.boardID)
        const mounted = yield* mountedSession(input.boardID, input.sessionID)
        if (!mounted) return yield* new SessionNotFoundError(input)
        if (!mounted.workspaceID) return undefined
        return yield* workspace(input.boardID, mounted.workspaceID).pipe(Effect.orDie)
      }),
      setSessionWorkspace: Effect.fn("Board.setSessionWorkspace")(function* (input) {
        yield* info(input.boardID)
        if (input.workspaceID) yield* workspace(input.boardID, input.workspaceID)
        const mounted = yield* mountedSession(input.boardID, input.sessionID)
        if (!mounted) return yield* new SessionNotFoundError(input)
        yield* db
          .update(BoardSessionTable)
          .set({ workspace_id: input.workspaceID ?? null })
          .where(and(eq(BoardSessionTable.board_id, input.boardID), eq(BoardSessionTable.session_id, mounted.sessionID)))
          .run()
          .pipe(Effect.orDie)
        yield* touch(input.boardID)
      }),
      contains: Effect.fn("Board.contains")(function* (input) {
        yield* info(input.boardID)
        return Boolean(yield* mountedSession(input.boardID, input.sessionID))
      }),
      moveSession: Effect.fn("Board.moveSession")(function* (input) {
        yield* info(input.boardID)
        const existing = yield* db
          .select({ boardID: BoardSessionTable.board_id })
          .from(BoardSessionTable)
          .where(eq(BoardSessionTable.session_id, input.sessionID))
          .get()
          .pipe(Effect.orDie)
        if (existing?.boardID === input.boardID) return
        if ((yield* count(input.boardID)) >= SESSION_LIMIT)
          return yield* new CapacityExceededError({ boardID: input.boardID })
        const position = yield* nextPosition(input.boardID)
        yield* db
          .insert(BoardSessionTable)
          .values({ board_id: input.boardID, session_id: input.sessionID, position })
          .onConflictDoUpdate({
            target: BoardSessionTable.session_id,
            // A target belongs to its Board. Moving a session must never leave
            // it inspecting a worktree configured by a different Board.
            set: { board_id: input.boardID, position, workspace_id: null },
          })
          .run()
          .pipe(Effect.orDie)
        if (existing?.boardID && existing.boardID !== input.boardID) {
          yield* db
            .update(BoardTable)
            .set({ time_updated: Date.now() })
            .where(eq(BoardTable.id, existing.boardID))
            .run()
            .pipe(Effect.orDie)
        }
        yield* db
          .update(BoardTable)
          .set({ time_updated: Date.now() })
          .where(eq(BoardTable.id, input.boardID))
          .run()
          .pipe(Effect.orDie)
      }),
      removeSession: Effect.fn("Board.removeSession")(function* (input) {
        yield* info(input.boardID)
        yield* db
          .delete(BoardSessionTable)
          .where(and(eq(BoardSessionTable.board_id, input.boardID), eq(BoardSessionTable.session_id, input.sessionID)))
          .run()
          .pipe(Effect.orDie)
        yield* db
          .update(BoardTable)
          .set({ time_updated: Date.now() })
          .where(eq(BoardTable.id, input.boardID))
          .run()
          .pipe(Effect.orDie)
      }),
      reorderSessions: Effect.fn("Board.reorderSessions")(function* (input) {
        const current = yield* sessions(input.boardID)
        const membership = new Set(current.map((item) => item.sessionID))
        if (current.length !== input.sessionIDs.length || membership.size !== new Set(input.sessionIDs).size)
          return yield* Effect.die("Board session reorder must contain every board session exactly once")
        if (input.sessionIDs.some((sessionID) => !membership.has(sessionID)))
          return yield* Effect.die("Board session reorder includes a session from another board")
        yield* db.transaction((tx) =>
          Effect.forEach(input.sessionIDs, (sessionID, position) =>
            tx.update(BoardSessionTable).set({ position }).where(eq(BoardSessionTable.session_id, sessionID)).run(),
          ),
        ).pipe(Effect.orDie)
        yield* db
          .update(BoardTable)
          .set({ time_updated: Date.now() })
          .where(eq(BoardTable.id, input.boardID))
          .run()
          .pipe(Effect.orDie)
      }),
    })
  }),
)

export const node = LayerNode.make({ service: Service, layer, deps: [Database.node] })
