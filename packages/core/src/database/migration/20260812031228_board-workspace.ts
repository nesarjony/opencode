import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20260812031228_board-workspace",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`board_session\` (
          \`board_id\` text NOT NULL,
          \`session_id\` text PRIMARY KEY NOT NULL,
          \`position\` integer NOT NULL,
          CONSTRAINT \`fk_board_session_board_id_board_id_fk\` FOREIGN KEY (\`board_id\`) REFERENCES \`board\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_board_session_session_id_session_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`board\` (
          \`id\` text PRIMARY KEY,
          \`name\` text NOT NULL,
          \`bookmarked\` integer DEFAULT false NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(
        `CREATE INDEX \`board_session_board_position_idx\` ON \`board_session\` (\`board_id\`,\`position\`);`,
      )
      yield* tx.run(`CREATE INDEX \`board_bookmarked_updated_idx\` ON \`board\` (\`bookmarked\`,\`time_updated\`);`)
      // Existing sessions must remain reachable once Boards become the entry
      // point. A stable system board lets people organise them gradually.
      yield* tx.run(`
        INSERT OR IGNORE INTO \`board\` (\`id\`, \`name\`, \`bookmarked\`, \`time_created\`, \`time_updated\`)
        VALUES ('brd_legacy', 'Imported sessions', false, unixepoch() * 1000, unixepoch() * 1000)
      `)
      yield* tx.run(`
        INSERT OR IGNORE INTO \`board_session\` (\`board_id\`, \`session_id\`, \`position\`)
        SELECT 'brd_legacy', \`id\`, row_number() OVER (ORDER BY \`time_updated\` DESC, \`id\` DESC) - 1
        FROM \`session\`
      `)
    })
  },
} satisfies DatabaseMigration.Migration
