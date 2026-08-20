import { BoardSchema } from "@/board/schema"
import { Session } from "@/session/session"
import { SessionID } from "@/session/schema"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { ApiNotFoundError, ConflictError } from "../errors"
import { Authorization } from "../middleware/authorization"
import { InstanceContextMiddleware } from "../middleware/instance-context"
import { WorkspaceRoutingMiddleware } from "../middleware/workspace-routing"
import { described } from "./metadata"

const root = "/board"
const CreatePayload = Schema.Struct({ name: Schema.String })
const UpdatePayload = Schema.Struct({
  name: Schema.optional(Schema.String),
  bookmarked: Schema.optional(Schema.Boolean),
})
const ReorderPayload = Schema.Struct({ sessionIDs: Schema.Array(SessionID) })
const WorkspacePayload = Schema.Struct({ name: Schema.String, directory: Schema.String })
const WorkspaceUpdatePayload = Schema.Struct({ name: Schema.optional(Schema.String), directory: Schema.optional(Schema.String) })
const SessionWorkspacePayload = Schema.Struct({ workspaceID: Schema.optional(BoardSchema.WorkspaceID) })
const SessionsQuery = Schema.Struct({
  limit: Schema.optional(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100))),
  offset: Schema.optional(Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))),
  search: Schema.optional(Schema.String),
})
const SessionPage = Schema.Struct({
  items: Schema.Array(Session.Info),
  total: Schema.Number,
})

export const BoardApi = HttpApi.make("board")
  .add(
    HttpApiGroup.make("board")
      .add(
        HttpApiEndpoint.get("list", root, {
          success: described(Schema.Array(BoardSchema.Info), "List of boards"),
        }),
        HttpApiEndpoint.post("create", root, {
          payload: CreatePayload,
          success: described(BoardSchema.Info, "Created board"),
        }),
        HttpApiEndpoint.get("get", `${root}/:boardID`, {
          params: { boardID: BoardSchema.BoardID },
          success: described(BoardSchema.Info, "Board"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.patch("update", `${root}/:boardID`, {
          params: { boardID: BoardSchema.BoardID },
          payload: UpdatePayload,
          success: described(BoardSchema.Info, "Updated board"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.delete("remove", `${root}/:boardID`, {
          params: { boardID: BoardSchema.BoardID },
          success: described(Schema.Boolean, "Deleted board"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.get("workspaces", `${root}/:boardID/workspace`, {
          params: { boardID: BoardSchema.BoardID },
          success: described(Schema.Array(BoardSchema.Workspace), "Board workspace targets"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.post("createWorkspace", `${root}/:boardID/workspace`, {
          params: { boardID: BoardSchema.BoardID },
          payload: WorkspacePayload,
          success: described(BoardSchema.Workspace, "Created workspace target"),
          error: Schema.Union([ApiNotFoundError, ConflictError]),
        }),
        HttpApiEndpoint.patch("updateWorkspace", `${root}/:boardID/workspace/:workspaceID`, {
          params: { boardID: BoardSchema.BoardID, workspaceID: BoardSchema.WorkspaceID },
          payload: WorkspaceUpdatePayload,
          success: described(BoardSchema.Workspace, "Updated workspace target"),
          error: Schema.Union([ApiNotFoundError, ConflictError]),
        }),
        HttpApiEndpoint.delete("removeWorkspace", `${root}/:boardID/workspace/:workspaceID`, {
          params: { boardID: BoardSchema.BoardID, workspaceID: BoardSchema.WorkspaceID },
          success: described(Schema.Boolean, "Deleted workspace target"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.get("sessions", `${root}/:boardID/session`, {
          params: { boardID: BoardSchema.BoardID },
          query: SessionsQuery,
          success: described(SessionPage, "Page of board sessions"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.get("session", `${root}/:boardID/session/:sessionID`, {
          params: { boardID: BoardSchema.BoardID, sessionID: SessionID },
          success: described(Session.Info, "Board session"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.put("moveSession", `${root}/:boardID/session/:sessionID`, {
          params: { boardID: BoardSchema.BoardID, sessionID: SessionID },
          success: described(Schema.Boolean, "Moved session into board"),
          error: Schema.Union([ApiNotFoundError, ConflictError]),
        }),
        HttpApiEndpoint.delete("removeSession", `${root}/:boardID/session/:sessionID`, {
          params: { boardID: BoardSchema.BoardID, sessionID: SessionID },
          success: described(Schema.Boolean, "Removed session from board"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.get("sessionWorkspace", `${root}/:boardID/session/:sessionID/workspace`, {
          params: { boardID: BoardSchema.BoardID, sessionID: SessionID },
          success: described(BoardSchema.SessionWorkspace, "Selected workspace target for a Board session"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.put("setSessionWorkspace", `${root}/:boardID/session/:sessionID/workspace`, {
          params: { boardID: BoardSchema.BoardID, sessionID: SessionID },
          payload: SessionWorkspacePayload,
          success: described(Schema.Boolean, "Selected workspace target updated; omit workspaceID to use the session directory"),
          error: ApiNotFoundError,
        }),
        HttpApiEndpoint.post("reorderSessions", `${root}/:boardID/session/reorder`, {
          params: { boardID: BoardSchema.BoardID },
          payload: ReorderPayload,
          success: described(Schema.Boolean, "Reordered board sessions"),
          error: ApiNotFoundError,
        }),
      )
      .annotateMerge(
        OpenApi.annotations({
          title: "board",
          description: "Durable Board workspace routes.",
        }),
      )
      .middleware(InstanceContextMiddleware)
      .middleware(WorkspaceRoutingMiddleware)
      .middleware(Authorization),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "opencode board HttpApi",
      version: "1.0.0",
    }),
  )
