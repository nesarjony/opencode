import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import { SessionTable } from "../session/sql"

/**
 * Boards are durable, server-owned workspaces. Session membership is deliberately
 * one-to-one: moving a session changes its board instead of creating an
 * ambiguous second copy of the same conversation.
 */
export const BoardTable = sqliteTable(
  "board",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    bookmarked: integer({ mode: "boolean" }).notNull().default(false),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [index("board_bookmarked_updated_idx").on(table.bookmarked, table.time_updated)],
)

/**
 * A workspace target is the repository/worktree a Board session is studying.
 * It intentionally does not mirror Session.directory: a conversation can be
 * created from one path and later review another checked-out worktree.
 */
export const BoardWorkspaceTable = sqliteTable(
  "board_workspace",
  {
    id: text().primaryKey(),
    board_id: text()
      .notNull()
      .references(() => BoardTable.id, { onDelete: "cascade" }),
    name: text().notNull(),
    directory: text().notNull(),
    time_created: integer().notNull(),
    time_updated: integer().notNull(),
  },
  (table) => [
    uniqueIndex("board_workspace_directory_idx").on(table.board_id, table.directory),
    index("board_workspace_board_updated_idx").on(table.board_id, table.time_updated),
  ],
)

export const BoardSessionTable = sqliteTable(
  "board_session",
  {
    board_id: text()
      .notNull()
      .references(() => BoardTable.id, { onDelete: "cascade" }),
    session_id: text()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    workspace_id: text().references(() => BoardWorkspaceTable.id, { onDelete: "set null" }),
    position: integer().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.session_id] }),
    index("board_session_board_position_idx").on(table.board_id, table.position),
  ],
)
