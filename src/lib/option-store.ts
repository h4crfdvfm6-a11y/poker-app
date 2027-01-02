import { writeAdminLog } from "./admin-audit";
import { sql, withTransaction, type SqlFn } from "./db";
import {
  checkOptions,
  describeOptions,
  optionDefs,
  withDefaults,
  type OptionDef,
  type OptionKind,
  type OptionValues,
} from "./play-options";

/**
 * Where extra table and tournament options are saved: one row for each table or
 * tournament in app_settings.
 *
 * app_settings also holds the notification signing key. Every query here uses
 * full keys made by optionsKey(), so it can never touch another setting. Never
 * list the table or search it by pattern.
 */
const PREFIX: Record<OptionKind, string> = {
  table: "table-options:",
  tournament: "tournament-options:",
};

export function optionsKey(kind: OptionKind, id: string) {
  if (!id) throw new Error("id required");
  return PREFIX[kind] + id;
}

function parse(text: string | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Every option for one table or tournament, with defaults for what isn't saved. */
export async function readOptions(
  kind: OptionKind,
  id: string,
  defs: readonly OptionDef[] = optionDefs(kind),
  q: SqlFn = sql,
): Promise<OptionValues> {
  const [row] = defs.length
    ? await q<{ value: string }>("select value from app_settings where key = $1", [optionsKey(kind, id)])
    : [];
  return withDefaults(defs, parse(row?.value));
}

/** The same for a list of tables or tournaments, in one query. */
export async function readManyOptions(
  kind: OptionKind,
  ids: string[],
  defs: readonly OptionDef[] = optionDefs(kind),
  q: SqlFn = sql,
): Promise<Map<string, OptionValues>> {
  const rows =
    defs.length && ids.length
      ? await q<{ key: string; value: string }>(
          "select key, value from app_settings where key = any($1::text[])",
          [ids.map((id) => optionsKey(kind, id))],
        )
      : [];
  const saved = new Map(rows.map((r) => [r.key, r.value]));
  return new Map(ids.map((id) => [id, withDefaults(defs, parse(saved.get(optionsKey(kind, id))))]));
}

/**
 * Save options for a table or tournament of this club. Only the values sent are
 * changed. A cash table must be open, and a tournament must not have started
 * (players have paid to enter by then). The line in the admin log is part of the
 * same step: no line, no change. Pass `q` to make it part of a bigger step.
 */
export async function saveOptions(
  kind: OptionKind,
  id: string,
  clubId: string,
  sent: unknown,
  defs: readonly OptionDef[] = optionDefs(kind),
  tx?: SqlFn,
): Promise<OptionValues> {
  const changes = checkOptions(defs, sent);
  if (!Object.keys(changes).length) return changes;
  const key = optionsKey(kind, id);
  const save = async (q: SqlFn) => {
    // the lock keeps two saves, or a save and a delete, from crossing over
    const [own] = await q(
      kind === "table"
        ? `select 1 from cash_tables where id = $1 and club_id = $2 and status = 'open'
             and coalesce(format, 'ring') <> 'tournament' for update`
        : `select 1 from tournaments where id = $1 and club_id = $2 and status = 'scheduled' for update`,
      [id, clubId],
    );
    if (!own) {
      throw new Error(
        kind === "table"
          ? "Options can only be changed on an open cash table in your club"
          : "Options can only be changed before a tournament in your club starts",
      );
    }
    const [row] = await q<{ value: string }>("select value from app_settings where key = $1", [key]);
    await q(
      `insert into app_settings (key, value) values ($1, $2)
       on conflict (key) do update set value = excluded.value`,
      [key, JSON.stringify({ ...parse(row?.value), ...changes })],
    );
    if (kind === "table" && (Object.hasOwn(changes, "minimumVpip") || Object.hasOwn(changes, "minimumVpipHands"))) {
      await q("delete from app_settings where key = $1", [`table-vpip-warnings:${id}`]);
    }
    await writeAdminLog(
      q,
      kind === "table" ? "Table options" : "Tournament options",
      `${id} · ${describeOptions(defs, changes)}`,
      clubId,
    );
  };
  await (tx ? save(tx) : withTransaction(save));
  return changes;
}

/** Forget the options of one table or tournament. */
export async function removeOptions(kind: OptionKind, id: string, q: SqlFn = sql) {
  await q("delete from app_settings where key = $1", [optionsKey(kind, id)]);
  if (kind === "table") await q("delete from app_settings where key = $1", [`table-vpip-warnings:${id}`]);
}

/** Give a new table or tournament the same options as another one (repeating Sit & Go). */
export async function copyOptions(kind: OptionKind, fromId: string, toId: string, q: SqlFn = sql) {
  await q(
    `insert into app_settings (key, value) select $2, value from app_settings where key = $1
     on conflict (key) do nothing`,
    [optionsKey(kind, fromId), optionsKey(kind, toId)],
  );
}
