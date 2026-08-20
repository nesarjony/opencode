import { describe, expect } from "bun:test"
import { Board } from "@/board/board"
import { AbsolutePath } from "@opencode-ai/core/schema"
import { SessionID } from "@/session/schema"
import { BoardSessionTable } from "@opencode-ai/core/board/sql"
import { Database } from "@opencode-ai/core/database/database"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { ProjectV2 } from "@opencode-ai/core/project"
import { ProjectTable } from "@opencode-ai/core/project/sql"
import { SessionTable } from "@opencode-ai/core/session/sql"
import { Effect } from "effect"
import { TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(LayerNode.group([Board.node, Database.node])))

describe("Board session lineage", () => {
  it.instance("makes mounted descendants accessible without consuming Board slots", () =>
    Effect.gen(function* () {
      const fixture = yield* createFixture()

      expect(yield* fixture.boards.contains({ boardID: fixture.board.id, sessionID: fixture.rootID })).toBe(true)
      expect(yield* fixture.boards.contains({ boardID: fixture.board.id, sessionID: fixture.childID })).toBe(true)
      expect(yield* fixture.boards.contains({ boardID: fixture.board.id, sessionID: fixture.grandchildID })).toBe(true)
      expect((yield* fixture.boards.sessions(fixture.board.id)).map((item) => item.sessionID)).toEqual([fixture.rootID])
      expect((yield* fixture.boards.get(fixture.board.id)).sessionCount).toBe(1)
    }),
  )

  it.instance("inherits workspace settings from the mounted ancestor", () =>
    Effect.gen(function* () {
      const fixture = yield* createFixture()
      const workspace = yield* fixture.boards.createWorkspace({
        boardID: fixture.board.id,
        name: "Review worktree",
        directory: "/tmp/review-worktree",
      })

      yield* fixture.boards.setSessionWorkspace({
        boardID: fixture.board.id,
        sessionID: fixture.grandchildID,
        workspaceID: workspace.id,
      })

      expect((yield* fixture.boards.sessionWorkspace({ boardID: fixture.board.id, sessionID: fixture.childID }))?.id).toBe(workspace.id)
      expect((yield* fixture.boards.sessionWorkspace({ boardID: fixture.board.id, sessionID: fixture.rootID }))?.id).toBe(workspace.id)
    }),
  )

  it.instance("stops lineage access at an explicit mount in another Board", () =>
    Effect.gen(function* () {
      const fixture = yield* createFixture()
      const other = yield* fixture.boards.create({ name: "Other" })
      yield* fixture.boards.moveSession({ boardID: other.id, sessionID: fixture.childID })

      expect(yield* fixture.boards.contains({ boardID: fixture.board.id, sessionID: fixture.childID })).toBe(false)
      expect(yield* fixture.boards.contains({ boardID: fixture.board.id, sessionID: fixture.grandchildID })).toBe(false)
      expect(yield* fixture.boards.contains({ boardID: other.id, sessionID: fixture.grandchildID })).toBe(true)
    }),
  )
})

function createFixture() {
  return Effect.gen(function* () {
    const { db } = yield* Database.Service
    const test = yield* TestInstance
    const boards = yield* Board.Service
    const projectID = ProjectV2.ID.make("project_board_lineage")
    const rootID = SessionID.make("ses_board_root")
    const childID = SessionID.make("ses_board_child")
    const grandchildID = SessionID.make("ses_board_grandchild")
    const now = Date.now()

    yield* db
      .insert(ProjectTable)
      .values({
        id: projectID,
        worktree: AbsolutePath.make(test.directory),
        name: "board-lineage",
        sandboxes: [],
        time_created: now,
        time_updated: now,
      })
      .run()
      .pipe(Effect.orDie)
    yield* db
      .insert(SessionTable)
      .values(
        [
          { id: rootID, parent_id: null, title: "Root" },
          { id: childID, parent_id: rootID, title: "Child" },
          { id: grandchildID, parent_id: childID, title: "Grandchild" },
        ].map((session) => ({
          ...session,
          project_id: projectID,
          slug: session.id,
          directory: test.directory,
          version: "test",
          time_created: now,
          time_updated: now,
        })),
      )
      .run()
      .pipe(Effect.orDie)

    const board = yield* boards.create({ name: "Lineage" })
    yield* boards.moveSession({ boardID: board.id, sessionID: rootID })
    expect((yield* db.select().from(BoardSessionTable).all().pipe(Effect.orDie)).length).toBe(1)

    return { boards, board, rootID, childID, grandchildID }
  })
}
