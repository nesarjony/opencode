import { Effect } from "effect"
import type { DatabaseMigration } from "../migration"

export default {
  id: "20260812114747_board-workspace-target",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`board_workspace\` (
          \`id\` text PRIMARY KEY,
          \`board_id\` text NOT NULL,
          \`name\` text NOT NULL,
          \`directory\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_board_workspace_board_id_board_id_fk\` FOREIGN KEY (\`board_id\`) REFERENCES \`board\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(
        `ALTER TABLE \`board_session\` ADD \`workspace_id\` text REFERENCES board_workspace(id) ON DELETE SET NULL;`,
      )
      yield* tx.run(
        `CREATE UNIQUE INDEX \`board_workspace_directory_idx\` ON \`board_workspace\` (\`board_id\`,\`directory\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`board_workspace_board_updated_idx\` ON \`board_workspace\` (\`board_id\`,\`time_updated\`);`,
      )
    })
  },
} satisfies DatabaseMigration.Migration
