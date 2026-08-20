import { Board } from "@/board/board"
import { Session } from "@/session/session"
import { Database } from "@opencode-ai/core/database/database"
import { BoardSessionTable } from "@opencode-ai/core/board/sql"
import { SessionTable } from "@opencode-ai/core/session/sql"
import { and, asc, count, eq, like } from "drizzle-orm"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../api"
import { ConflictError, notFound } from "../errors"

export const boardHandlers = HttpApiBuilder.group(InstanceHttpApi, "board", (handlers) =>
  Effect.gen(function* () {
    const boards = yield* Board.Service
    const sessions = yield* Session.Service
    const database = yield* Database.Service

    const mapNotFound = <A>(effect: Effect.Effect<A, Board.NotFoundError>) =>
      effect.pipe(
        Effect.catchTag("Board.NotFoundError", (error) => Effect.fail(notFound(`Board not found: ${error.boardID}`))),
      )

    const mapMoveError = <A>(effect: Effect.Effect<A, Board.NotFoundError | Board.CapacityExceededError>) =>
      effect.pipe(
        Effect.catchTag("Board.CapacityExceededError", () =>
          Effect.fail(new ConflictError({ message: `A Board can contain at most ${Board.SESSION_LIMIT} sessions.`, resource: "board" })),
        ),
        Effect.catchTag("Board.NotFoundError", (error) => Effect.fail(notFound(`Board not found: ${error.boardID}`))),
      )

    const mapWorkspaceNotFound = <A>(
      effect: Effect.Effect<A, Board.NotFoundError | Board.WorkspaceNotFoundError | Board.SessionNotFoundError>,
    ) =>
      effect.pipe(
        Effect.catchTag("Board.WorkspaceNotFoundError", (error) => Effect.fail(notFound(`Workspace target not found: ${error.workspaceID}`))),
        Effect.catchTag("Board.SessionNotFoundError", () => Effect.fail(notFound("Session does not belong to this board"))),
        Effect.catchTag("Board.NotFoundError", (error) => Effect.fail(notFound(`Board not found: ${error.boardID}`))),
      )

    const mapWorkspaceWriteError = <A>(
      effect: Effect.Effect<A, Board.NotFoundError | Board.WorkspaceNotFoundError | Board.WorkspaceDirectoryConflictError | Board.SessionNotFoundError>,
    ) =>
      effect.pipe(
        Effect.catchTag("Board.WorkspaceDirectoryConflictError", (error) =>
          Effect.fail(new ConflictError({ message: `Workspace directory is already configured for this Board: ${error.directory}`, resource: "board_workspace" })),
        ),
        Effect.catchTag("Board.WorkspaceNotFoundError", (error) => Effect.fail(notFound(`Workspace target not found: ${error.workspaceID}`))),
        Effect.catchTag("Board.SessionNotFoundError", () => Effect.fail(notFound("Session does not belong to this board"))),
        Effect.catchTag("Board.NotFoundError", (error) => Effect.fail(notFound(`Board not found: ${error.boardID}`))),
      )

    const getSession = (sessionID: Parameters<typeof sessions.get>[0]) =>
      sessions.get(sessionID).pipe(Effect.catchTag("NotFoundError", () => Effect.fail(notFound("Session not found"))))

    const requireBoardSession = Effect.fn("BoardHttpApi.requireBoardSession")(function* (input: {
      boardID: Parameters<typeof boards.contains>[0]["boardID"]
      sessionID: Parameters<typeof boards.contains>[0]["sessionID"]
    }) {
      const member = yield* mapNotFound(boards.contains(input))
      if (!member) return yield* Effect.fail(notFound("Session does not belong to this board"))
      return yield* getSession(input.sessionID)
    })

    return handlers
      .handle("list", () => boards.list())
      .handle("create", (ctx) => boards.create(ctx.payload))
      .handle("get", (ctx) => mapNotFound(boards.get(ctx.params.boardID)))
      .handle("update", (ctx) => mapNotFound(boards.update({ boardID: ctx.params.boardID, ...ctx.payload })))
      .handle("remove", (ctx) => mapNotFound(boards.remove(ctx.params.boardID).pipe(Effect.as(true))))
      .handle("workspaces", (ctx) => mapNotFound(boards.workspaces(ctx.params.boardID)))
      .handle("createWorkspace", (ctx) => mapWorkspaceWriteError(boards.createWorkspace({ boardID: ctx.params.boardID, ...ctx.payload })))
      .handle("updateWorkspace", (ctx) => mapWorkspaceWriteError(boards.updateWorkspace({ boardID: ctx.params.boardID, workspaceID: ctx.params.workspaceID, ...ctx.payload })))
      .handle("removeWorkspace", (ctx) => mapWorkspaceNotFound(boards.removeWorkspace(ctx.params).pipe(Effect.as(true))))
      .handle("sessions", (ctx) =>
        mapNotFound(boards.get(ctx.params.boardID)).pipe(
          Effect.flatMap(() =>
            Effect.gen(function* () {
              const limit = Math.min(ctx.query.limit ?? Board.SESSION_LIMIT, Board.SESSION_LIMIT)
              const offset = ctx.query.offset ?? 0
              const where = ctx.query.search
                ? and(eq(BoardSessionTable.board_id, ctx.params.boardID), like(SessionTable.title, `%${ctx.query.search}%`))
                : eq(BoardSessionTable.board_id, ctx.params.boardID)
              const [rows, result] = yield* Effect.all([
                database.db
                  .select({ session: SessionTable })
                  .from(BoardSessionTable)
                  .innerJoin(SessionTable, eq(BoardSessionTable.session_id, SessionTable.id))
                  .where(where)
                  .orderBy(asc(BoardSessionTable.position), asc(BoardSessionTable.session_id))
                  .limit(limit)
                  .offset(offset)
                  .all()
                  .pipe(Effect.orDie),
                database.db
                  .select({ total: count() })
                  .from(BoardSessionTable)
                  .innerJoin(SessionTable, eq(BoardSessionTable.session_id, SessionTable.id))
                  .where(where)
                  .get()
                  .pipe(Effect.orDie),
              ])
              return { items: rows.map((row) => Session.fromRow(row.session)), total: result?.total ?? 0 }
            }),
          ),
        ),
      )
      .handle("session", (ctx) => requireBoardSession(ctx.params))
      .handle("moveSession", (ctx) =>
        getSession(ctx.params.sessionID)
          .pipe(
            Effect.flatMap(() => mapMoveError(boards.moveSession(ctx.params))),
            Effect.as(true),
          ),
      )
      .handle("removeSession", (ctx) => mapNotFound(boards.removeSession(ctx.params).pipe(Effect.as(true))))
      .handle("sessionWorkspace", (ctx) => mapWorkspaceNotFound(boards.sessionWorkspace(ctx.params).pipe(Effect.map((workspace) => (workspace ? { workspace } : {})))))
      .handle("setSessionWorkspace", (ctx) =>
        mapWorkspaceNotFound(
          boards.setSessionWorkspace({ ...ctx.params, workspaceID: ctx.payload.workspaceID ?? undefined }).pipe(Effect.as(true)),
        ),
      )
      .handle("reorderSessions", (ctx) =>
        mapNotFound(boards.reorderSessions({ boardID: ctx.params.boardID, ...ctx.payload }).pipe(Effect.as(true))),
      )
  }),
)
