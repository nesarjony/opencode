import { Schema } from "effect"

export const BoardID = Schema.String.check(Schema.isStartsWith("brd_")).pipe(Schema.brand("BoardID"))
export type BoardID = typeof BoardID.Type

export const WorkspaceID = Schema.String.check(Schema.isStartsWith("bws_")).pipe(Schema.brand("WorkspaceID"))
export type WorkspaceID = typeof WorkspaceID.Type

export const Info = Schema.Struct({
  id: BoardID,
  name: Schema.String,
  bookmarked: Schema.Boolean,
  sessionCount: Schema.Number,
  time: Schema.Struct({
    created: Schema.Number,
    updated: Schema.Number,
  }),
})
export type Info = typeof Info.Type

export const Workspace = Schema.Struct({
  id: WorkspaceID,
  boardID: BoardID,
  name: Schema.String,
  directory: Schema.String,
  time: Schema.Struct({
    created: Schema.Number,
    updated: Schema.Number,
  }),
})
export type Workspace = typeof Workspace.Type

/**
 * An optional wrapper is used instead of a nullable response because some
 * generated SDKs erase OpenAPI null unions. `workspace` being absent has one
 * unambiguous meaning: this Board session uses its original session directory.
 */
export const SessionWorkspace = Schema.Struct({
  workspace: Schema.optional(Workspace),
})
export type SessionWorkspace = typeof SessionWorkspace.Type

export * as BoardSchema from "./schema"
