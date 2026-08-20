import { createOpencodeClient, type Session } from "@opencode-ai/sdk/v2"
import type { BoardListResponses } from "@opencode-ai/sdk/v2/client"
import type { BoardWorkspacesResponses } from "@opencode-ai/sdk/v2/client"
import { ServerAuth } from "@/server/auth"
import { Locale } from "@/util/locale"
import type { Argv } from "yargs"
import { cmd } from "./cmd"

type Format = "table" | "json"
type Board = BoardListResponses[200][number]
type Workspace = BoardWorkspacesResponses[200][number]

function format(value: string): Format {
  return value === "json" ? "json" : "table"
}

function client(args: unknown) {
  const server =
    args && typeof args === "object" && "server" in args && typeof args.server === "string" ? args.server : undefined
  return createOpencodeClient({
    baseUrl: server ?? process.env.OPENCODE_SERVER_URL ?? "http://127.0.0.1:9898",
    headers: ServerAuth.headers(),
  })
}

function serverOption<T>(yargs: Argv<T>) {
  return yargs.option("server", {
    describe: "OpenCode server URL (defaults to OPENCODE_SERVER_URL or http://127.0.0.1:9898)",
    type: "string",
  })
}

function formatOption<T>(yargs: Argv<T>) {
  return yargs.option("format", {
    describe: "output format",
    type: "string",
    choices: ["table", "json"],
    default: "table",
  })
}

function printBoard(board: Board, output: Format) {
  if (output === "json") return console.log(JSON.stringify(board, null, 2))
  console.log(`Board ID:   ${board.id}`)
  console.log(`Name:       ${board.name}`)
  console.log(`Bookmarked: ${board.bookmarked ? "yes" : "no"}`)
  console.log(`Sessions:   ${board.sessionCount}/4`)
}

function printBoards(boards: readonly Board[], output: Format) {
  if (output === "json") return console.log(JSON.stringify(boards, null, 2))
  if (boards.length === 0) return
  const idWidth = Math.max(8, ...boards.map((board) => board.id.length))
  const nameWidth = Math.max(4, ...boards.map((board) => board.name.length))
  const header = `${"Board ID".padEnd(idWidth)}  ${"Name".padEnd(nameWidth)}  Sessions  Saved  Updated`
  console.log(header)
  console.log("─".repeat(header.length))
  for (const board of boards) {
    console.log(
      `${board.id.padEnd(idWidth)}  ${board.name.padEnd(nameWidth)}  ${`${board.sessionCount}/4`.padEnd(8)}  ${(board.bookmarked ? "yes" : "no").padEnd(5)}  ${Locale.todayTimeOrDateTime(Number(board.time.updated))}`,
    )
  }
}

function printSessions(sessions: readonly Session[], output: Format) {
  if (output === "json") return console.log(JSON.stringify(sessions, null, 2))
  if (sessions.length === 0) return
  const idWidth = Math.max(10, ...sessions.map((session) => session.id.length))
  const titleWidth = Math.max(5, ...sessions.map((session) => session.title.length))
  const header = `${"Session ID".padEnd(idWidth)}  ${"Title".padEnd(titleWidth)}  Updated`
  console.log(header)
  console.log("─".repeat(header.length))
  for (const session of sessions) {
    console.log(
      `${session.id.padEnd(idWidth)}  ${Locale.truncate(session.title, titleWidth).padEnd(titleWidth)}  ${Locale.todayTimeOrDateTime(session.time.updated)}`,
    )
  }
}

function printWorkspaces(workspaces: readonly Workspace[], output: Format) {
  if (output === "json") return console.log(JSON.stringify(workspaces, null, 2))
  if (workspaces.length === 0) return
  const idWidth = Math.max(12, ...workspaces.map((workspace) => workspace.id.length))
  const nameWidth = Math.max(4, ...workspaces.map((workspace) => workspace.name.length))
  const header = `${"Workspace ID".padEnd(idWidth)}  ${"Name".padEnd(nameWidth)}  Directory`
  console.log(header)
  console.log("─".repeat(header.length))
  for (const workspace of workspaces) {
    console.log(`${workspace.id.padEnd(idWidth)}  ${workspace.name.padEnd(nameWidth)}  ${workspace.directory}`)
  }
}

const BoardListCommand = cmd({
  command: "list",
  describe: "list Boards on the live server",
  builder: formatOption,
  async handler(args) {
    const result = await client(args).board.list({ throwOnError: true })
    printBoards(result.data ?? [], format(args.format))
  },
})

const BoardCreateCommand = cmd({
  command: "create <name>",
  describe: "create a Board on the live server",
  builder: (yargs) => formatOption(yargs.positional("name", { describe: "Board name", type: "string", demandOption: true })),
  async handler(args) {
    const result = await client(args).board.create({ name: args.name }, { throwOnError: true })
    if (!result.data) throw new Error("Server returned no Board")
    printBoard(result.data, format(args.format))
  },
})

const BoardShowCommand = cmd({
  command: "show <boardID>",
  describe: "show a Board",
  builder: (yargs) => formatOption(yargs.positional("boardID", { describe: "Board ID", type: "string", demandOption: true })),
  async handler(args) {
    const result = await client(args).board.get({ boardID: args.boardID }, { throwOnError: true })
    if (!result.data) throw new Error("Server returned no Board")
    printBoard(result.data, format(args.format))
  },
})

const BoardRenameCommand = cmd({
  command: "rename <boardID> <name>",
  describe: "rename a Board",
  builder: (yargs) =>
    formatOption(
      yargs
        .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
        .positional("name", { describe: "New Board name", type: "string", demandOption: true }),
    ),
  async handler(args) {
    const result = await client(args).board.update({ boardID: args.boardID, name: args.name }, { throwOnError: true })
    if (!result.data) throw new Error("Server returned no Board")
    printBoard(result.data, format(args.format))
  },
})

function bookmarkCommand(bookmarked: boolean, command: string, describe: string) {
  return cmd({
    command,
    describe,
    builder: (yargs) => formatOption(yargs.positional("boardID", { describe: "Board ID", type: "string", demandOption: true })),
    async handler(args) {
      const result = await client(args).board.update({ boardID: args.boardID, bookmarked }, { throwOnError: true })
      if (!result.data) throw new Error("Server returned no Board")
      printBoard(result.data, format(args.format))
    },
  })
}

const BoardDeleteCommand = cmd({
  command: "delete <boardID>",
  describe: "delete a Board without deleting its sessions",
  builder: (yargs) => yargs.positional("boardID", { describe: "Board ID", type: "string", demandOption: true }),
  async handler(args) {
    await client(args).board.remove({ boardID: args.boardID }, { throwOnError: true })
    console.log(`Board ${args.boardID} deleted`)
  },
})

const BoardSessionListCommand = cmd({
  command: "list <boardID>",
  describe: "list sessions in a Board",
  builder: (yargs) => formatOption(yargs.positional("boardID", { describe: "Board ID", type: "string", demandOption: true })),
  async handler(args) {
    const result = await client(args).board.sessions({ boardID: args.boardID, limit: "4", offset: "0" }, { throwOnError: true })
    printSessions(result.data?.items ?? [], format(args.format))
  },
})

const BoardSessionAddCommand = cmd({
  command: "add <boardID> <sessionID>",
  aliases: ["move <boardID> <sessionID>"],
  describe: "move an existing session into a Board",
  builder: (yargs) =>
    yargs
      .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
      .positional("sessionID", { describe: "Session ID", type: "string", demandOption: true }),
  async handler(args) {
    await client(args).board.moveSession({ boardID: args.boardID, sessionID: args.sessionID }, { throwOnError: true })
    console.log(`Session ${args.sessionID} is in Board ${args.boardID}`)
  },
})

const BoardSessionRenameCommand = cmd({
  command: "rename <boardID> <sessionID> <title>",
  describe: "rename a session that belongs to a Board",
  builder: (yargs) =>
    yargs
      .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
      .positional("sessionID", { describe: "Session ID", type: "string", demandOption: true })
      .positional("title", { describe: "New session title", type: "string", demandOption: true }),
  async handler(args) {
    const sdk = client(args)
    const session = await sdk.board.session({ boardID: args.boardID, sessionID: args.sessionID }, { throwOnError: true })
    if (!session.data) throw new Error("Server returned no session")
    const result = await sdk.session.update(
      { sessionID: args.sessionID, directory: session.data.directory, title: args.title },
      { throwOnError: true },
    )
    if (!result.data) throw new Error("Server returned no session")
    printSessions([result.data], "table")
  },
})

const BoardSessionCreateCommand = cmd({
  command: "create <boardID>",
  describe: "create a new session directly in a Board",
  builder: (yargs) =>
    formatOption(
      yargs
        .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
        .option("directory", { alias: "d", describe: "project directory on the live server", type: "string", demandOption: true })
        .option("workspace", { alias: "w", describe: "Board workspace target to study (may differ from the session directory)", type: "string" })
        .option("title", { describe: "session title", type: "string" }),
    ),
  async handler(args) {
    const sdk = client(args)
    const board = await sdk.board.get({ boardID: args.boardID }, { throwOnError: true })
    if (!board.data) throw new Error("Server returned no Board")
    if (Number(board.data.sessionCount) >= 4) throw new Error(`Board ${args.boardID} is full (maximum 4 sessions)`)
    const created = await sdk.session.create({ directory: args.directory, title: args.title }, { throwOnError: true })
    if (!created.data) throw new Error("Server returned no session")
    await sdk.board.moveSession({ boardID: args.boardID, sessionID: created.data.id }, { throwOnError: true })
    if (args.workspace) {
      await sdk.board.setSessionWorkspace({ boardID: args.boardID, sessionID: created.data.id, workspaceID: args.workspace }, { throwOnError: true })
    }
    printSessions([created.data], format(args.format))
  },
})

const BoardWorkspaceListCommand = cmd({
  command: "list <boardID>",
  describe: "list named workspace targets in a Board",
  builder: (yargs) => formatOption(yargs.positional("boardID", { describe: "Board ID", type: "string", demandOption: true })),
  async handler(args) {
    const result = await client(args).board.workspaces({ boardID: args.boardID }, { throwOnError: true })
    printWorkspaces(result.data ?? [], format(args.format))
  },
})

const BoardWorkspaceAddCommand = cmd({
  command: "add <boardID>",
  describe: "add a named repository or worktree target to a Board",
  builder: (yargs) =>
    formatOption(
      yargs
        .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
        .option("name", { alias: "n", describe: "short workspace label", type: "string", demandOption: true })
        .option("directory", { alias: "d", describe: "repository or worktree directory on the live server", type: "string", demandOption: true }),
    ),
  async handler(args) {
    const result = await client(args).board.createWorkspace({ boardID: args.boardID, name: args.name, directory: args.directory }, { throwOnError: true })
    if (!result.data) throw new Error("Server returned no workspace target")
    printWorkspaces([result.data], format(args.format))
  },
})

const BoardWorkspaceUpdateCommand = cmd({
  command: "update <boardID> <workspaceID>",
  describe: "rename or repoint a Board workspace target",
  builder: (yargs) =>
    formatOption(
      yargs
        .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
        .positional("workspaceID", { describe: "Workspace target ID", type: "string", demandOption: true })
        .option("name", { alias: "n", describe: "new workspace label", type: "string" })
        .option("directory", { alias: "d", describe: "new repository or worktree directory", type: "string" })
        .check((args) => (args.name || args.directory ? true : "provide --name or --directory")),
    ),
  async handler(args) {
    const result = await client(args).board.updateWorkspace({ boardID: args.boardID, workspaceID: args.workspaceID, name: args.name, directory: args.directory }, { throwOnError: true })
    if (!result.data) throw new Error("Server returned no workspace target")
    printWorkspaces([result.data], format(args.format))
  },
})

const BoardWorkspaceRemoveCommand = cmd({
  command: "remove <boardID> <workspaceID>",
  describe: "remove a Board workspace target and clear affected session selections",
  builder: (yargs) =>
    yargs
      .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
      .positional("workspaceID", { describe: "Workspace target ID", type: "string", demandOption: true }),
  async handler(args) {
    await client(args).board.removeWorkspace({ boardID: args.boardID, workspaceID: args.workspaceID }, { throwOnError: true })
    console.log(`Workspace ${args.workspaceID} removed from Board ${args.boardID}`)
  },
})

const BoardWorkspaceUseCommand = cmd({
  command: "use <boardID> <sessionID> [workspaceID]",
  describe: "set a session's study target; omit workspaceID to use the session directory",
  builder: (yargs) =>
    yargs
      .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
      .positional("sessionID", { describe: "Board session ID", type: "string", demandOption: true })
      .positional("workspaceID", { describe: "Workspace target ID", type: "string" }),
  async handler(args) {
    await client(args).board.setSessionWorkspace({ boardID: args.boardID, sessionID: args.sessionID, workspaceID: args.workspaceID }, { throwOnError: true })
    console.log(args.workspaceID ? `Session ${args.sessionID} now studies workspace ${args.workspaceID}` : `Session ${args.sessionID} now uses its session directory`)
  },
})

const BoardWorkspaceCommand = cmd({
  command: "workspace",
  describe: "manage Board repository and worktree targets",
  builder: (yargs: Argv) =>
    yargs
      .command(BoardWorkspaceListCommand)
      .command(BoardWorkspaceAddCommand)
      .command(BoardWorkspaceUpdateCommand)
      .command(BoardWorkspaceRemoveCommand)
      .command(BoardWorkspaceUseCommand)
      .demandCommand(),
  async handler() {},
})

const BoardSessionRemoveCommand = cmd({
  command: "remove <boardID> <sessionID>",
  describe: "remove a session from a Board without deleting the session",
  builder: (yargs) =>
    yargs
      .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
      .positional("sessionID", { describe: "Session ID", type: "string", demandOption: true }),
  async handler(args) {
    await client(args).board.removeSession({ boardID: args.boardID, sessionID: args.sessionID }, { throwOnError: true })
    console.log(`Session ${args.sessionID} removed from Board ${args.boardID}`)
  },
})

const BoardSessionReorderCommand = cmd({
  command: "reorder <boardID> <sessionIDs..>",
  describe: "set the complete session order for a Board",
  builder: (yargs) =>
    yargs
      .positional("boardID", { describe: "Board ID", type: "string", demandOption: true })
      .positional("sessionIDs", { describe: "Session IDs in the desired order", type: "string", array: true, demandOption: true }),
  async handler(args) {
    await client(args).board.reorderSessions({ boardID: args.boardID, sessionIDs: args.sessionIDs }, { throwOnError: true })
    console.log(`Session order updated for Board ${args.boardID}`)
  },
})

const BoardSessionCommand = cmd({
  command: "session",
  describe: "manage sessions in a Board",
  builder: (yargs: Argv) =>
    yargs
      .command(BoardSessionListCommand)
      .command(BoardSessionCreateCommand)
      .command(BoardSessionAddCommand)
      .command(BoardSessionRenameCommand)
      .command(BoardSessionRemoveCommand)
      .command(BoardSessionReorderCommand)
      .demandCommand(),
  async handler() {},
})

export const BoardCommand = cmd({
  command: "board",
  describe: "manage Boards and sessions on the live OpenCode server",
  builder: (yargs: Argv) =>
    serverOption(yargs)
      .command(BoardListCommand)
      .command(BoardCreateCommand)
      .command(BoardShowCommand)
      .command(BoardRenameCommand)
      .command(bookmarkCommand(true, "bookmark <boardID>", "bookmark a Board"))
      .command(bookmarkCommand(false, "unbookmark <boardID>", "remove a Board bookmark"))
      .command(BoardDeleteCommand)
      .command(BoardSessionCommand)
      .command(BoardWorkspaceCommand)
      .demandCommand(),
  async handler() {},
})
