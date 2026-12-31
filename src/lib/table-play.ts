import { sql, withTransaction, type SqlFn } from "./db";
import { applyStraddles } from "./poker/straddle";
import { straddleOptions } from "./straddle-settings";
import { id } from "./ids";
import { ensureTablePlaySchema } from "./table-schema";
import {
  DEFAULT_CLUB_ID,
  bumpBbjpCollections,
  creditBotFloat,
  debitBotFloat,
  ensureClubSeeded,
  getBbjp,
  num,
  sendChips,
  tableClubId,
} from "./club";
import {
  applyAction,
  settleRunVote,
  voteRunMore,
  foldSeatNow,
  stampHistory,
  nextButton,
  potLimitMaxTo,
  publicPot,
  serializeCards,
  startHand,
  type ActionType,
  type EngineState,
} from "./poker/engine";
import {
  applyOfcSet,
  decideOfcBot,
  serializeOfcCards,
  startOfcHand,
  type OfcPlacement,
  type OfcState,
} from "./poker/ofc";
import { PROFILES, botDecisionMs, decideBotAction, ofcBotDecisionMs, pickBotPersona } from "./poker/bots";
import { describeMadeHand } from "./poker/hand-display";
import {
  isAllInOrFold,
  isGameType,
  isOfc,
  isBombPot,
  isOmaha,
  isPotLimit,
  type GameType,
} from "./poker/variants";
import { tableVpip } from "./table-vpip";
import { OMAHA_BBJP_TRIGGER } from "./poker/eval";
import { getMemberCosmetics } from "./shop";
import { readOptions } from "./option-store";
import { TABLE_OPTIONS } from "./play-options";
import { countHandPlayed } from "./time-bank";
import { applyPendingAddOns, pendingAddOn } from "./table-addon";
import { isTournamentPaused } from "./admin-tools";
import {
  hasRebuyDecision,
  offerTournamentRebuys,
  tournamentRebuyView,
} from "./tournament-rebuy";
import { cardId } from "./poker/cards";
import { recordHandFees } from "./club-fees";
import {
  getTournamentByTable,
  markBustedPlayers,
  maybeAdvanceTournamentBlinds,
  maybeFinishTournament,
} from "./tournament";
import {
  markHumanActed,
  noteFacedDecision,
  sitOutIdleHumans,
} from "./sit-out-idle";

/** Pause after a hand before the next deal: see who won and show your cards. */
export const SHOWDOWN_PAUSE_MS = 3000;

export type SeatRow = {
  table_id: string;
  seat_no: number;
  member_id: string | null;
  display_name: string;
  stack: string | number;
  is_bot: boolean;
  sitting_out: boolean;
};

export type TableRow = {
  id: string;
  club_id: string;
  title: string;
  sb: string | number;
  bb: string | number;
  seats: number;
  buyin_min: string | number;
  buyin_max: string | number;
  rake_percent: string | number;
  rake_cap_bb: string | number;
  bbjp_enabled: boolean;
  is_private: boolean;
  status: string;
  format: string;
  game_type: string;
  squid_enabled?: boolean;
  squid_target?: number;
  cucurucho_enabled?: boolean;
  cucurucho_ante_bb?: string | number;
  cucurucho_every_hands?: number;
};

export type SquidRuntime = {
  pot: number;
  scores: Record<string, number>;
  target: number;
  lastEvent: string | null;
};

async function ensureRuntime(tableId: string) {
  await ensureTablePlaySchema();
  const rows = await sql(
    "select table_id from table_runtime where table_id = $1",
    [tableId],
  );
  if (!rows.length) {
    // Two players opening a new table at the same moment must not clash.
    await sql(
      `insert into table_runtime (table_id, hand_no, button_seat, version, phase, state_json)
       values ($1, 0, 0, 0, 'waiting', '{}')
       on conflict (table_id) do nothing`,
      [tableId],
    );
  }
}

async function getTable(tableId: string, allowClosed = false) {
  const [table] = await sql<TableRow>(
    "select * from cash_tables where id = $1",
    [tableId],
  );
  if (!table) throw new Error("Table not found");
  if (!allowClosed && table.status !== "open")
    throw new Error("Table not open");
  return table;
}

async function getSeats(tableId: string) {
  return sql<SeatRow>(
    `select * from table_seats where table_id = $1 order by seat_no asc`,
    [tableId],
  );
}

async function readSquid(tableId: string, target = 3): Promise<SquidRuntime> {
  await ensureRuntime(tableId);
  const [row] = await sql<{ squid_json: string }>(
    `select squid_json from table_runtime where table_id = $1`,
    [tableId],
  );
  try {
    const parsed = JSON.parse(row?.squid_json || "{}") as Partial<SquidRuntime>;
    return {
      pot: Number(parsed.pot || 0),
      scores:
        parsed.scores && typeof parsed.scores === "object" ? parsed.scores : {},
      target: Number(parsed.target || target) || target,
      lastEvent: parsed.lastEvent ?? null,
    };
  } catch {
    return { pot: 0, scores: {}, target, lastEvent: null };
  }
}

async function writeSquid(tableId: string, squid: SquidRuntime) {
  await sql(
    `update table_runtime r
     set squid_json = $2, updated_at = now()
     from cash_tables t
     where r.table_id = $1
       and t.id = r.table_id
       and t.status = 'open'`,
    [tableId, JSON.stringify(squid)],
  );
}

async function claimSquidColumn(
  tableId: string,
  handNo: number,
  column: "squid_hand_no" | "squid_ante_hand_no",
): Promise<boolean> {
  await ensureRuntime(tableId);
  // Only while the table is still open — closeTable claims closed first.
  const claimed = await sql(
    `update table_runtime r
     set ${column} = $2
     from cash_tables t
     where r.table_id = $1
       and t.id = r.table_id
       and t.status = 'open'
       and r.hand_no = $2
       and r.${column} <> $2
     returning r.table_id`,
    [tableId, handNo],
  );
  return claimed.length > 0;
}

/**
 * Award a squid to the main-pot winner.
 * When payStacks is true, credit the squid pot onto the winner's stack
 * (call before writeRuntime). Settlement after write persists JSON only.
 */
function awardSquid(
  state: EngineState,
  squid: SquidRuntime,
  payStacks = true,
): SquidRuntime {
  if (!state.result?.winners?.length) return squid;
  const winnerSeat = state.result.winners[0]!.seat;
  const winner = state.seats.find((s) => s.seat === winnerSeat);
  if (!winner?.memberId) return squid;
  const scores = { ...squid.scores };
  scores[winner.memberId] = (scores[winner.memberId] || 0) + 1;
  const count = scores[winner.memberId]!;
  if (count >= squid.target && squid.pot > 0) {
    if (payStacks) {
      winner.stack += squid.pot;
      state.squidPaidOut = (state.squidPaidOut || 0) + squid.pot;
    }
    state.log.push(
      `${winner.name} wins squid pot ${squid.pot} (${count}/${squid.target})`,
    );
    return {
      pot: 0,
      scores: {},
      target: squid.target,
      lastEvent: `${winner.name} claimed squid pot`,
    };
  }
  state.log.push(`${winner.name} earns a squid (${count}/${squid.target})`);
  return {
    ...squid,
    scores,
    lastEvent: `${winner.name} squid ${count}/${squid.target}`,
  };
}

/** Bank this hand's squid ante into the pot (once per hand, atomic). */
async function bankSquidAnte(
  tableId: string,
  state: EngineState,
  table: TableRow,
) {
  if (!table.squid_enabled || table.format === "tournament") return;
  const collected = state.squidCollected || 0;
  if (collected <= 0) return;
  await ensureRuntime(tableId);
  await withTransaction(async (q) => {
    const open = await q(
      `select 1 from cash_tables where id = $1 and status = 'open' for update`,
      [tableId],
    );
    if (!open.length) return;
    const claimed = await q<{ squid_json: string }>(
      `update table_runtime
       set squid_ante_hand_no = $2
       where table_id = $1
         and hand_no = $2
         and squid_ante_hand_no <> $2
       returning squid_json`,
      [tableId, state.handNo],
    );
    if (!claimed.length) return;
    let squid: SquidRuntime;
    try {
      const parsed = JSON.parse(
        claimed[0]!.squid_json || "{}",
      ) as Partial<SquidRuntime>;
      squid = {
        pot: Number(parsed.pot || 0),
        scores:
          parsed.scores && typeof parsed.scores === "object"
            ? parsed.scores
            : {},
        target: Number(parsed.target || table.squid_target || 3) || 3,
        lastEvent: parsed.lastEvent ?? null,
      };
    } catch {
      squid = {
        pot: 0,
        scores: {},
        target: Number(table.squid_target || 3) || 3,
        lastEvent: null,
      };
    }
    squid = {
      ...squid,
      pot: squid.pot + collected,
      lastEvent: `Squid ante +${collected}`,
    };
    await q(
      `update table_runtime set squid_json = $2, updated_at = now() where table_id = $1`,
      [tableId, JSON.stringify(squid)],
    );
  });
}

/**
 * Persist squid scores once per showdown after a successful runtime write.
 * Credits the pot onto stacks here (after version claim) so closeTable cannot
 * double-pay stacks + squid_json.pot in the same window.
 */
async function settleSquidShowdown(
  tableId: string,
  state: EngineState,
  table: TableRow,
) {
  if (!table.squid_enabled || table.format === "tournament") return;
  if (state.street !== "showdown" || !state.result) return;
  if (!(await claimSquidColumn(tableId, state.handNo, "squid_hand_no"))) return;
  // bankSquidAnte runs first; if it lost a race, fold unbanked ante into the award.
  let squid = await readSquid(tableId, Number(table.squid_target || 3));
  const anteRows = await sql<{ squid_ante_hand_no: number }>(
    `select squid_ante_hand_no from table_runtime where table_id = $1`,
    [tableId],
  );
  const anteBanked =
    Number(anteRows[0]?.squid_ante_hand_no || 0) === state.handNo;
  if (!anteBanked && state.squidCollected > 0) {
    squid = { ...squid, pot: squid.pot + state.squidCollected };
  }
  squid = awardSquid(state, squid, true);
  await writeSquid(tableId, squid);
  // Keep showdown state_json stacks in sync — only for this hand.
  await sql(
    `update table_runtime r
     set state_json = $2, updated_at = now()
     from cash_tables t
     where r.table_id = $1
       and t.id = r.table_id
       and t.status = 'open'
       and r.hand_no = $3
       and r.phase = 'showdown'`,
    [tableId, JSON.stringify(state), state.handNo],
  );
}

type RuntimeState = EngineState | OfcState;

function isOfcState(state: RuntimeState | null | undefined): state is OfcState {
  return Boolean(state && typeof state === "object" && "dealRound" in state);
}

async function readRuntime(tableId: string) {
  await ensureRuntime(tableId);
  const [row] = await sql<{
    hand_no: number;
    button_seat: number;
    version: number;
    phase: string;
    settled_hand_no: number;
    state_json: string;
    idle_ms: string | number | null;
  }>(
    `select hand_no, button_seat, version, phase, settled_hand_no, state_json,
            extract(epoch from (now() - updated_at)) * 1000 as idle_ms
     from table_runtime where table_id = $1`,
    [tableId],
  );
  const state =
    row.state_json && row.state_json !== "{}"
      ? (JSON.parse(row.state_json) as RuntimeState)
      : null;
  return { ...row, idleMs: Number(row.idle_ms ?? 0), state };
}

async function writeRuntime(
  tableId: string,
  patch: {
    handNo?: number;
    button?: number;
    phase: string;
    state: RuntimeState | null;
    version: number;
  },
): Promise<boolean> {
  const expected = patch.version - 1;
  if (patch.state) noteFacedDecision(patch.state);
  const rows = await sql(
    `update table_runtime r
     set hand_no = coalesce($2, hand_no),
         button_seat = coalesce($3, button_seat),
         phase = $4,
         state_json = $5,
         version = $6,
         updated_at = now()
     from cash_tables t
     where r.table_id = $1
       and t.id = r.table_id
       and t.status = 'open'
       and r.version = $7
     returning r.version`,
    [
      tableId,
      patch.handNo ?? null,
      patch.button ?? null,
      patch.phase,
      JSON.stringify(patch.state ?? {}),
      patch.version,
      expected,
    ],
  );
  return rows.length > 0;
}

async function syncStacksFromState(
  tableId: string,
  state: { handNo: number },
  settled = false,
) {
  await withTransaction(async (q) => {
    const open = await q(
      "select id from cash_tables where id = $1 and status = 'open' for update",
      [tableId],
    );
    if (!open.length) return;
    await q(
      "select table_id from table_runtime where table_id = $1 for update",
      [tableId],
    );
    // Read the current stored hand under its lock. A slow earlier action must
    // never overwrite a newer action, a funded top-up, or a successful rebuy.
    await q(
      `update table_seats ts set stack = (h ->> 'stack')::numeric
      from table_runtime r, jsonb_array_elements(r.state_json::jsonb -> 'seats') h
      where r.table_id = $1 and ts.table_id = r.table_id
        and ts.member_id = h ->> 'memberId' and ts.seat_no = (h ->> 'seat')::int`,
      [tableId],
    );
    if (settled) {
      await q(
        `update table_runtime set settled_hand_no = $2
        where table_id = $1 and hand_no = $2 and phase = 'showdown'`,
        [tableId, state.handNo],
      );
    }
  });
}

async function claimHandEconomy(
  tableId: string,
  handNo: number,
): Promise<boolean> {
  await ensureRuntime(tableId);
  const claimed = await sql(
    `update table_runtime r
     set economy_hand_no = $2
     from cash_tables t
     where r.table_id = $1
       and t.id = r.table_id
       and t.status = 'open'
       and r.hand_no = $2
       and r.economy_hand_no <> $2
     returning r.table_id`,
    [tableId, handNo],
  );
  return claimed.length > 0;
}

async function handEconomyCommitted(tableId: string, handNo: number) {
  await sql(
    `create table if not exists hand_economy (
       table_id text not null,
       hand_no int not null,
       primary key (table_id, hand_no)
     )`,
  );
  const rows = await sql(
    "select 1 from hand_economy where table_id = $1 and hand_no = $2",
    [tableId, handNo],
  );
  return rows.length > 0;
}

async function applyHandEconomy(tableId: string, state: EngineState) {
  if (!state.result) return;
  // Only one poller may settle rake/BBJP for a given hand.
  const claimed = await claimHandEconomy(tableId, state.handNo);
  if (!claimed) {
    // A claim with no committed money row means the previous settle stopped
    // before it finished. Finish it. A committed row means the money already
    // moved, so reload that result and never pay again.
    if (await handEconomyCommitted(tableId, state.handNo)) {
      const [saved] = await sql<{ state_json: string }>(
        "select state_json from table_runtime where table_id = $1",
        [tableId],
      );
      if (saved?.state_json) {
        const parsed = JSON.parse(saved.state_json) as EngineState;
        if (parsed.handNo === state.handNo) {
          state.seats = parsed.seats;
          state.result = parsed.result;
          state.log = parsed.log;
        }
      }
      await syncStacksFromState(tableId, state);
      return;
    }
    const [live] = await sql<{ hand_no: number; status: string }>(
      `select r.hand_no, t.status
       from table_runtime r
       join cash_tables t on t.id = r.table_id
       where r.table_id = $1`,
      [tableId],
    );
    // Do not settle a closed table or a hand that is no longer current.
    if (!live || live.status !== "open" || Number(live.hand_no) !== state.handNo) return;
  }
  const rake = state.result.rake || 0;
  const bbjpFee = state.result.bbjpFee || 0;
  const clubId = await tableClubId(tableId);
  await recordHandFees(tableId, clubId, state);
  try {
    await settleHandMoney(tableId, state, clubId, rake, bbjpFee);
  } catch (error) {
    // Let the next poll settle this hand instead of leaving the table stuck.
    await sql(
      `update table_runtime set economy_hand_no = 0
       where table_id = $1 and hand_no = $2 and economy_hand_no = $2`,
      [tableId, state.handNo],
    ).catch(() => undefined);
    throw error;
  }
}

/**
 * Finish a showdown that was written but not settled. Safe to call from any
 * poll: rake, jackpot money and the hand record are claimed once per hand.
 */
async function recoverShowdown(tableId: string) {
  const runtime = await readRuntime(tableId);
  if (
    runtime.phase !== "showdown" ||
    runtime.settled_hand_no === runtime.hand_no ||
    !runtime.state ||
    isOfcState(runtime.state) ||
    runtime.state.street !== "showdown" ||
    !runtime.state.result
  )
    return;
  const table = await getTable(tableId, true);
  if (table.status !== "open") return;
  const state = runtime.state;
  await bankSquidAnte(tableId, state, table);
  await settleSquidShowdown(tableId, state, table);
  await applyHandEconomy(tableId, state);
  await markBustedPlayers(tableId);
  const fresh = await readRuntime(tableId);
  if (
    fresh.state &&
    !isOfcState(fresh.state) &&
    fresh.hand_no === state.handNo &&
    fresh.phase === "showdown"
  ) {
    await syncStacksFromState(tableId, fresh.state, true);
  }
}

async function settleHandMoney(
  tableId: string,
  state: EngineState,
  clubId: string,
  rake: number,
  bbjpFee: number,
) {
  await sql(
    `create table if not exists hand_economy (
       table_id text not null,
       hand_no int not null,
       primary key (table_id, hand_no)
     )`,
  );
  await sql(
    `create unique index if not exists bbjp_hits_table_hand_uidx on bbjp_hits (table_id, hand_no)`,
  ).catch(() => undefined);

  const settled = structuredClone(state);
  let ladderFee = 0;
  await withTransaction(async (q) => {
    const claimed = await q<{ table_id: string }>(
      `insert into hand_economy (table_id, hand_no) values ($1, $2)
       on conflict do nothing returning table_id`,
      [tableId, state.handNo],
    );
    if (!claimed.length) {
      const [saved] = await q<{ state_json: string }>(
        "select state_json from table_runtime where table_id = $1",
        [tableId],
      );
      if (saved?.state_json) {
        const parsed = JSON.parse(saved.state_json) as EngineState;
        settled.seats = parsed.seats;
        settled.result = parsed.result;
        settled.log = parsed.log;
      }
      return;
    }
    if (rake > 0) {
      await q(
        `update club_rake set total_rake = total_rake + $1, updated_at = now() where club_id = $2`,
        [rake, clubId],
      );
    }
    // Omaha games have their own jackpot (see migration 038)
    const omaha = isOmaha(settled.gameType);
    if (bbjpFee > 0) {
      const [cfg] = await q<{ backup_pct: string | null }>(
        `select backup_pct from bbjp_settings where club_id = $1 for update`,
        [clubId],
      );
      const pct = Math.max(0, Math.min(50, num(cfg?.backup_pct ?? 20)));
      const toBackup = Math.round(bbjpFee * pct) / 100;
      const toPot = Math.round((bbjpFee - toBackup) * 100) / 100;
      ladderFee = omaha ? 0 : bbjpFee;
      if (omaha) {
        await q(
          `update bbjp_settings
           set omaha_balance = omaha_balance + $1, omaha_backup = omaha_backup + $2, updated_at = now()
           where club_id = $3`,
          [toPot, toBackup, clubId],
        );
      } else {
        await q(
          `update bbjp_settings
           set balance = balance + $1, backup = backup + $2, updated_at = now()
           where club_id = $3`,
          [toPot, toBackup, clubId],
        );
      }
    }
    if (settled.result?.bbjpHit) {
      const col = omaha ? "omaha_balance" : "balance";
      const [locked] = await q<{ pool: string }>(
        `select ${col} as pool from bbjp_settings
         where club_id = $1 and enabled = true for update`,
        [clubId],
      );
      const pool = num(locked?.pool ?? 0);
      const [already] = await q<{ id: string }>(
        "select id::text as id from bbjp_hits where table_id = $1 and hand_no = $2",
        [tableId, settled.handNo],
      );
      if (pool > 0 && !already) {
        await q(
          `update bbjp_settings set ${col} = 0, updated_at = now() where club_id = $1`,
          [clubId],
        );
        const hit = settled.result.bbjpHit;
        const loserPay = Math.floor(pool * hit.loserShare * 100) / 100;
        const winnerPay = Math.floor(pool * hit.winnerShare * 100) / 100;
        const othersPool = Math.max(0, pool - loserPay - winnerPay);
        const loser = settled.seats.find((s) => s.seat === hit.loserSeat)!;
        const winner = settled.seats.find((s) => s.seat === hit.winnerSeat)!;
        loser.stack += loserPay;
        winner.stack += winnerPay;
        const others = hit.others
          .map((seat) => settled.seats.find((s) => s.seat === seat))
          .filter(Boolean);
        if (others.length) {
          const each = Math.floor((othersPool / others.length) * 100) / 100;
          let paid = 0;
          others.forEach((o, i) => {
            const amt =
              i === others.length - 1
                ? Math.round((othersPool - paid) * 100) / 100
                : each;
            paid += amt;
            o!.stack += amt;
          });
        }
        if (!omaha) {
          await q(
            `update bbjp_settings
             set cycle_collections = 0, ladder_base_idx = 0, ladder_base_balance = 0,
                 trigger_hand = case when frozen and frozen_hand is not null then frozen_hand else 'AAAKK' end,
                 updated_at = now()
             where club_id = $1`,
            [clubId],
          );
        }
        const [restart] = await q<{ start: string }>(
          omaha
            ? `update bbjp_settings
               set omaha_balance = omaha_balance + omaha_backup, omaha_backup = 0, updated_at = now()
               where club_id = $1 returning omaha_balance as start`
            : `update bbjp_settings
               set balance = balance + backup, ladder_base_balance = balance + backup, backup = 0,
                   updated_at = now()
               where club_id = $1 returning balance as start`,
          [clubId],
        );
        hit.pool = pool;
        hit.loserName = loser.name;
        hit.winnerName = winner.name;
        await q(
          `insert into bbjp_hits (club_id, table_id, table_title, game_type, hand_no, pot_kind, pool,
             loser_name, loser_hand, loser_pay, winner_name, winner_hand, winner_pay,
             others_pay, others_count, next_start)
           values ($1, $2, coalesce((select title from cash_tables where id = $2), ''), $3, $4, $5, $6,
             $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            clubId,
            tableId,
            settled.gameType,
            settled.handNo,
            omaha ? "omaha" : "holdem",
            pool,
            loser.name,
            hit.loserHand ?? "",
            loserPay,
            winner.name,
            hit.winnerHand ?? "",
            winnerPay,
            othersPool,
            others.length,
            num(restart?.start ?? 0),
          ],
        );
        settled.log.push(
          `BBJP paid ${loserPay} to ${loser.name}, ${winnerPay} to ${winner.name} · ladder reset`,
        );
      }
    }
    await q(
      `update table_runtime r
       set state_json = $2, updated_at = now()
       from cash_tables t
       where r.table_id = $1
         and t.id = r.table_id
         and t.status = 'open'
         and r.hand_no = $3
         and r.phase = 'showdown'`,
      [tableId, JSON.stringify(settled), settled.handNo],
    );
  });
  if (ladderFee > 0) await bumpBbjpCollections(0, clubId).catch(() => undefined);
  state.seats = settled.seats;
  state.result = settled.result;
  state.log = settled.log;
  await syncStacksFromState(tableId, state);
}

function maskMemberId(
  memberId: string | null | undefined,
  viewerMemberId: string | null,
) {
  if (!memberId) return null;
  if (viewerMemberId && memberId === viewerMemberId) return memberId;
  return null;
}

/** An empty seat has no member. A visitor with no login is not that empty seat. */
function isViewerSeat(
  memberId: string | null | undefined,
  viewerMemberId: string | null,
) {
  return Boolean(viewerMemberId && memberId === viewerMemberId);
}

function maskState(state: RuntimeState | null, viewerMemberId: string | null) {
  if (!state) return null;
  if (isOfcState(state)) {
    return {
      handNo: state.handNo,
      street: state.street,
      mode: "ofc" as const,
      board: [] as string[],
      button: state.button,
      sb: 0,
      bb: state.unit,
      toAct: state.toAct,
      currentBet: 0,
      minRaise: 0,
      pot: 0,
      pots: [] as Array<{ amount: number }>,
      log: state.log.slice(-12),
      result: state.result
        ? {
            rows: state.result.rows.map((r) => {
              const seatNo =
                state.seats.find((s) => s.memberId === r.memberId)?.seat ?? -1;
              return {
                seat: seatNo,
                memberId: maskMemberId(r.memberId, viewerMemberId),
                front: r.front,
                middle: r.middle,
                back: r.back,
                fouled: r.fouled,
                fantasyNext: r.fantasyNext,
                delta: state.result!.deltas[r.memberId] || 0,
              };
            }),
          }
        : null,
      cucurucho: false,
      draft:
        state.toAct != null &&
        state.seats.some(
          (s) => s.seat === state.toAct && isViewerSeat(s.memberId, viewerMemberId),
        )
          ? serializeOfcCards(state.draft)
          : state.draft.map(() => "xx"),
      unit: state.unit,
      dealRound: state.dealRound,
      seats: state.seats.map((s) => {
        const isSelf = Boolean(viewerMemberId && s.memberId === viewerMemberId);
        const show = isSelf || !s.inFantasy || state.street === "showdown";
        const rows = {
          front: show ? serializeOfcCards(s.front) : s.front.map(() => "xx"),
          middle: show ? serializeOfcCards(s.middle) : s.middle.map(() => "xx"),
          back: show ? serializeOfcCards(s.back) : s.back.map(() => "xx"),
        };
        return {
          seat: s.seat,
          memberId: maskMemberId(s.memberId, viewerMemberId),
          name: s.name,
          stack: s.stack,
          bet: 0,
          folded: false,
          allIn: false,
          sittingOut: false,
          isBot: s.isBot,
          hole: [...rows.front, ...rows.middle, ...rows.back],
          ofc: rows,
          fouled: s.fouled,
          fantasyNext: s.fantasyNext,
        };
      }),
    };
  }
  return {
    handNo: state.handNo,
    street: state.street,
    mode: "holdem" as const,
    board: serializeCards(state.board),
    boards: state.boards?.map((board) => serializeCards(board)),
    runVote: state.runVote
      ? { deadline: state.runVote.deadline, votes: state.runVote.votes }
      : null,
    button: state.button,
    sb: state.sb,
    bb: state.bb,
    toAct: state.toAct,
    currentBet: state.currentBet,
    minRaise: state.minRaise,
    pot: publicPot(state),
    pots: state.pots,
    log: state.log.slice(-12),
    result: state.result,
    cucurucho: Boolean(state.cucurucho),
    seats: state.seats.map((s) => {
      const isSelf = Boolean(viewerMemberId && s.memberId === viewerMemberId);
      const showdownShow =
        state.street === "showdown" &&
        !s.folded &&
        s.hole.length > 0 &&
        Boolean(state.result);
      const show = isSelf || showdownShow;
      return {
        seat: s.seat,
        memberId: maskMemberId(s.memberId, viewerMemberId),
        name: s.name,
        stack: s.stack,
        bet: s.bet,
        folded: s.folded,
        allIn: s.allIn,
        sittingOut: s.sittingOut,
        isBot: s.isBot,
        hole: show
          ? serializeCards(s.hole)
          : s.hole.length
            ? Array.from({ length: s.hole.length }, () => "xx")
            : [],
      };
    }),
  };
}

async function bombHandsLeft(
  table: { id: string; format: string; game_type: string },
  handNo: number,
) {
  if (table.format === "tournament") return null;
  const game = (isGameType(table.game_type) ? table.game_type : "NLH") as GameType;
  if (isOfc(game) || isBombPot(game) || (game !== "NLH" && !isOmaha(game))) return null;
  const opts = await readOptions("table", table.id, TABLE_OPTIONS).catch(() => null);
  const every = Number(opts?.bombEvery) || 0;
  if (every <= 0) return null;
  const next = handNo % every === 0 ? 0 : every - (handNo % every);
  return next;
}

export async function getTableView(
  tableId: string,
  viewerMemberId: string | null,
  opts: { advance?: boolean; admin?: boolean; trusted?: boolean } = {},
) {
  await ensureClubSeeded();
  let tournament = await getTournamentByTable(tableId);
  const finished = tournament?.status === "finished";
  const table = await getTable(tableId, finished);
  await ensureRuntime(tableId);
  let seats = await getSeats(tableId);
  const viewerSeatedEarly = Boolean(
    viewerMemberId && seats.some((s) => s.member_id === viewerMemberId),
  );
  if (!opts.admin && !opts.trusted && !viewerSeatedEarly) {
    if (!viewerMemberId) {
      if (table.is_private || table.club_id !== DEFAULT_CLUB_ID) {
        throw new Error("Private table — join the club first");
      }
    } else {
      const [viewer] = await sql<{ club_id: string }>(
        "select club_id from members where id = $1 and status <> 'removed'",
        [viewerMemberId],
      );
      if (!viewer || viewer.club_id !== table.club_id) {
        throw new Error("This table belongs to another club");
      }
    }
  }
  if (seats.length !== table.seats) {
    for (let i = 0; i < table.seats; i++) {
      await sql(
        `insert into table_seats (table_id, seat_no, display_name, stack, is_bot, sitting_out)
         values ($1,$2,'',0,false,false)
         on conflict (table_id, seat_no) do nothing`,
        [tableId, i],
      );
    }
    seats = await getSeats(tableId);
  }
  let runtime = await readRuntime(tableId);
  const viewerSeated = Boolean(
    viewerMemberId && seats.some((s) => s.member_id === viewerMemberId),
  );
  // Only seated players (or explicit admin advance) may drive bots / next hand / MTT finish.
  const canAdvance = Boolean(opts.advance) || viewerSeated;

  if (
    canAdvance &&
    table.status === "open" &&
    tournament?.status === "running"
  ) {
    tournament = (await maybeAdvanceTournamentBlinds(tableId)) ?? tournament;
  }

  // all-in run choice: bots answer at once, and a late vote deals the board once
  if (
    canAdvance &&
    runtime.state &&
    !isOfcState(runtime.state) &&
    (runtime.state as EngineState).runVote &&
    table.status === "open"
  ) {
    runtime = await advanceRunVote(tableId, runtime);
  }

  // auto-run bot actions
  if (
    canAdvance &&
    runtime.state &&
    runtime.state.toAct != null &&
    table.status === "open"
  ) {
    runtime = await maybeRunBots(tableId, runtime);
  }

  if (tournament?.status === "running" && runtime.phase === "showdown") {
    await offerTournamentRebuys(tableId);
  }

  if (
    canAdvance &&
    table.format !== "tournament" &&
    runtime.phase === "waiting"
  ) {
    if (await applyPendingAddOns(tableId)) {
      seats = await getSeats(tableId);
      runtime = await readRuntime(tableId);
    }
  }

  // A showdown written before settlement finished must settle before the next deal.
  if (canAdvance && table.status === "open") {
    await recoverShowdown(tableId);
    runtime = await readRuntime(tableId);
  }

  // humans who never acted this hand sit out once it is settled; chips stay on the seat
  if (
    runtime.state &&
    runtime.state.street === "showdown" &&
    runtime.settled_hand_no === runtime.hand_no
  ) {
    await sitOutIdleHumans(tableId, runtime.state);
    seats = await getSeats(tableId);
  }

  // auto-start next hand after short showdown pause
  if (canAdvance && table.status === "open") {
    if (
      runtime.state &&
      runtime.state.street === "showdown" &&
      runtime.settled_hand_no === runtime.hand_no &&
      runtime.state.endedAt &&
      // long enough for everyone to see the result and tap SHOW on their cards
      Date.now() - runtime.state.endedAt > SHOWDOWN_PAUSE_MS
    ) {
      await markBustedPlayers(tableId);
      const finishedNow = await maybeFinishTournament(tableId);
      if (!finishedNow && !(await hasRebuyDecision(tableId))) {
        await beginNextHand(tableId);
      }
      runtime = await readRuntime(tableId);
      tournament = (await getTournamentByTable(tableId)) ?? tournament;
    } else if (!runtime.state || runtime.phase === "waiting") {
      // players sitting out don't count: no point dealing until 2 can play
      const occupied = seats.filter(
        (s) => s.member_id && num(s.stack) > 0 && !s.sitting_out,
      );
      if (occupied.length >= 2) {
        await beginNextHand(tableId);
        runtime = await readRuntime(tableId);
      } else if (tournament?.status === "running") {
        await maybeFinishTournament(tableId);
        tournament = (await getTournamentByTable(tableId)) ?? tournament;
        runtime = await readRuntime(tableId);
      }
    }
  }

  const refreshed = await getTable(tableId, true);
  seats = await getSeats(tableId);
  const bbjp = await getBbjp(refreshed.club_id);
  const mySeat = runtime.state?.seats.find((s) =>
    isViewerSeat(s.memberId, viewerMemberId),
  );
  const ofcHand = isOfcState(runtime.state);
  const legal =
    runtime.state && mySeat && refreshed.status === "open" && !ofcHand
      ? legalActions(runtime.state as EngineState, mySeat.seat)
      : { actions: [], sizing: null };
  const myTableSeat = seats.find((s) =>
    isViewerSeat(s.member_id, viewerMemberId),
  );
  const gameType = (
    isGameType(refreshed.game_type) ? refreshed.game_type : "NLH"
  ) as GameType;
  const masked = maskState(runtime.state, viewerMemberId);
  const myLive = masked?.seats.find((s) =>
    isViewerSeat(s.memberId, viewerMemberId),
  );
  const handStrength =
    !ofcHand && myLive && myLive.hole.length && !myLive.hole.includes("xx")
      ? describeMadeHand(myLive.hole, masked?.board ?? [], gameType)
      : null;
  let cosmetics: Awaited<ReturnType<typeof getMemberCosmetics>> | null = null;
  if (viewerMemberId) {
    try {
      cosmetics = await getMemberCosmetics(viewerMemberId);
    } catch {
      cosmetics = null;
    }
  }
  // VPIP by each seat: cash games only, because tournament hands are not saved
  const vpip =
    refreshed.format === "tournament" || ofcHand
      ? null
      : await tableVpip(
          tableId,
          runtime.hand_no,
          seats.flatMap((s) => (s.member_id ? [s.member_id] : [])),
        ).catch(() => null);

  return {
    meMemberId: viewerMemberId,
    meSeat: myTableSeat ? myTableSeat.seat_no : null,
    table: {
      id: refreshed.id,
      title: refreshed.title,
      sb: num(refreshed.sb),
      bb: num(refreshed.bb),
      seats: refreshed.seats,
      buyinMin: num(refreshed.buyin_min),
      buyinMax: num(refreshed.buyin_max),
      rakePercent: num(refreshed.rake_percent),
      rakeCapBb: num(refreshed.rake_cap_bb),
      bbjpEnabled: refreshed.bbjp_enabled,
      format: refreshed.format,
      gameType: refreshed.game_type || "NLH",
      status: refreshed.status,
      squidEnabled: Boolean(refreshed.squid_enabled),
      squidTarget: Number(refreshed.squid_target || 3),
      cucuruchoEnabled: Boolean(refreshed.cucurucho_enabled),
      cucuruchoAnteBb: num(refreshed.cucurucho_ante_bb || 5),
      cucuruchoEveryHands: Number(refreshed.cucurucho_every_hands || 1),
    },
    bombHandsLeft: await bombHandsLeft(refreshed, runtime.hand_no),
    squid: refreshed.squid_enabled
      ? await readSquid(tableId, Number(refreshed.squid_target || 3))
      : null,
    tournament: tournament
      ? {
          id: tournament.id,
          title: tournament.title,
          status: tournament.status,
          blindLevel: tournament.blind_level ?? 1,
          blindMinutes: tournament.blind_minutes,
          prizePool: num(tournament.prize_pool ?? 0),
          winnerMemberId: tournament.winner_member_id ?? null,
          paused: Boolean(tournament.paused_at),
        }
      : null,
    seats: seats.map((s) => ({
      seat: s.seat_no,
      memberId: maskMemberId(s.member_id, viewerMemberId),
      name: s.display_name,
      stack: num(s.stack),
      isBot: s.is_bot,
      sittingOut: s.sitting_out,
      empty: !s.member_id,
      // whole %, null until there are enough hands; left out where it doesn't apply
      ...(vpip && s.member_id ? { vpip: vpip.get(s.member_id) ?? null } : {}),
    })),
    hand: masked,
    handStrength,
    cosmetics: cosmetics
      ? {
          avatar: cosmetics.equipped_avatar,
          felt: cosmetics.equipped_felt,
          cardBack: cosmetics.equipped_card_back,
        }
      : null,
    rebuy: tournament
      ? await tournamentRebuyView(tableId, viewerMemberId)
      : null,
    rebuyWaiting: tournament ? await hasRebuyDecision(tableId) : false,
    /** chips you asked to add, waiting for the next deal */
    addonPending: await pendingAddOn(tableId, viewerMemberId),
    actions: legal.actions,
    sizing: legal.sizing,
    phase: runtime.phase,
    version: runtime.version,
    // Omaha tables show the Omaha jackpot (Four of a Kind or better)
    bbjp: isOmaha(gameType)
      ? {
          balance: num(bbjp.omaha_balance),
          enabled: bbjp.enabled,
          trigger: "QUADS",
          collections: 0,
          minimumHand: "QUADS",
        }
      : {
          balance: num(bbjp.balance),
          enabled: bbjp.enabled,
          trigger: bbjp.minimum_hand ?? bbjp.trigger_hand,
          collections: num(bbjp.cycle_collections ?? 0),
          minimumHand: bbjp.minimum_hand ?? bbjp.trigger_hand,
        },
  };
}

async function maybeRunBots(
  tableId: string,
  runtime: Awaited<ReturnType<typeof readRuntime>>,
) {
  let current = runtime;
  for (let guard = 0; guard < 24; guard++) {
    const state = current.state;
    if (!state || state.toAct == null || state.street === "showdown") break;
    const actor = state.seats.find((s) => s.seat === state.toAct);
    if (!actor?.isBot) break;
    // Think like a person: the bot only acts once its thinking time has passed
    // since the table last changed. Nobody sleeps on the server; a later poll
    // (every ~1 s) acts when the time is up, and all polls agree on the time.
    const key = `${tableId}:${state.handNo}:${actor.seat}:${current.version}`;
    const thinkMs = isOfcState(state)
      ? ofcBotDecisionMs(key)
      : botDecisionMs(state as EngineState, actor.seat, key);
    if (current.idleMs < thinkMs) break;
    if (isOfcState(current.state)) {
      noteFacedDecision(current.state);
      const decision = decideOfcBot(current.state, actor.seat);
      const next = applyOfcSet(
        current.state,
        actor.seat,
        decision.placements,
        decision.discardIndex,
      );
      const wrote = await writeRuntime(tableId, {
        phase: next.street === "showdown" ? "showdown" : "hand",
        state: next,
        version: current.version + 1,
        handNo: next.handNo,
        button: next.button,
      });
      if (!wrote) break;
      if (next.street === "showdown") {
        await markBustedPlayers(tableId);
      }
      await syncStacksFromState(tableId, next, next.street === "showdown");
      current = await readRuntime(tableId);
      continue;
    }
    noteFacedDecision(current.state);
    const decision = decideBotAction(current.state as EngineState, actor.seat);
    const next = applyAction(
      current.state as EngineState,
      actor.seat,
      decision.type,
      decision.amount ?? 0,
    );
    stampHistory(next, Date.now());
    const table = await getTable(tableId, true);
    const version = current.version + 1;
    const wrote = await writeRuntime(tableId, {
      phase: next.street === "showdown" ? "showdown" : "hand",
      state: next,
      version,
      handNo: next.handNo,
      button: next.button,
    });
    if (!wrote) break;
    if (next.street === "showdown") {
      await bankSquidAnte(tableId, next, table);
      await settleSquidShowdown(tableId, next, table);
      await applyHandEconomy(tableId, next);
      await markBustedPlayers(tableId);
    }
    await syncStacksFromState(tableId, next, next.street === "showdown");
    current = await readRuntime(tableId);
  }
  return current;
}

async function beginNextHand(tableId: string) {
  await maybeAdvanceTournamentBlinds(tableId);
  const table = await getTable(tableId);
  let runtime = await readRuntime(tableId);
  if (
    runtime.phase === "hand" ||
    (runtime.phase === "showdown" &&
      runtime.settled_hand_no !== runtime.hand_no)
  )
    return;
  if (table.format === "tournament" && (await hasRebuyDecision(tableId)))
    return;
  // paused by the admin: the hand being played finished, no new deal until resumed
  if (table.format === "tournament" && (await isTournamentPaused(tableId))) return;
  if (table.format !== "tournament" && (await applyPendingAddOns(tableId))) {
    runtime = await readRuntime(tableId);
  }
  if (runtime.phase === "showdown" && runtime.state) {
    await sitOutIdleHumans(tableId, runtime.state);
  }
  const seats = await getSeats(tableId);
  const occupied = seats.filter(
    (s) => s.member_id && num(s.stack) > 0 && !s.sitting_out,
  );
  if (occupied.length < 2) {
    await writeRuntime(tableId, {
      phase: "waiting",
      state: null,
      version: runtime.version + 1,
    });
    if (table.format === "tournament") await maybeFinishTournament(tableId);
    return;
  }

  const gameType = (
    isGameType(table.game_type) ? table.game_type : "NLH"
  ) as GameType;
  const isTournament = table.format === "tournament";
  const handNo = runtime.hand_no + 1;
  const button =
    runtime.hand_no === 0
      ? occupied[0]!.seat_no
      : nextButton(
          occupied.map((s) => ({
            seat: s.seat_no,
            memberId: s.member_id!,
            name: s.display_name,
            stack: num(s.stack),
            bet: 0,
            hole: [],
            folded: false,
            allIn: false,
            sittingOut: false,
            isBot: s.is_bot,
            contributed: 0,
          })),
          runtime.button_seat,
        );

  if (isOfc(gameType)) {
    const prevFantasy = new Map<string, number>();
    if (isOfcState(runtime.state)) {
      for (const s of runtime.state.seats) {
        if (s.fantasyNext) prevFantasy.set(s.memberId, s.nextFantasyCards ?? 14);
      }
    }
    const ofc = startOfcHand(
      occupied.map((s) => ({
        seat: s.seat_no,
        memberId: s.member_id!,
        name: s.display_name,
        stack: num(s.stack),
        isBot: s.is_bot,
        fantasy: prevFantasy.get(s.member_id!) || false,
      })),
      { handNo, button: prevFantasy.size ? runtime.button_seat : button, unit: num(table.bb) || 100, jokerUltimate: gameType === "OFC_JOKER_ULTIMATE" },
    );
    const phase =
      ofc.street === "waiting"
        ? "waiting"
        : ofc.street === "showdown"
          ? "showdown"
          : "hand";
    const wrote = await writeRuntime(tableId, {
      handNo,
      button: ofc.button,
      phase,
      state: ofc,
      version: runtime.version + 1,
    });
    if (!wrote) return;
    await syncStacksFromState(tableId, ofc, ofc.street === "showdown");
    await maybeRunBots(tableId, await readRuntime(tableId));
    return;
  }

  const bbjp = await getBbjp(table.club_id);
  const squidEnabled = !isTournament && Boolean(table.squid_enabled);
  const cucuruchoEvery = Math.max(
    1,
    Math.floor(Number(table.cucurucho_every_hands || 1)) || 1,
  );
  const cucuruchoNow =
    !isTournament &&
    Boolean(table.cucurucho_enabled) &&
    handNo % cucuruchoEvery === 0;
  const cucuruchoAnte = cucuruchoNow
    ? Math.max(num(table.bb), num(table.cucurucho_ante_bb || 5) * num(table.bb))
    : 0;
  // Squid and Cucurucho don't stack on the same hand.
  const squidAnte = squidEnabled && !cucuruchoNow ? num(table.bb) : 0;
  // cash tables: straddles / Mississippi straddle the players ticked
  const straddles = isTournament
    ? null
    : await straddleOptions(tableId).catch(() => null);
  const tableOpts = isTournament
    ? { bombEvery: 0, bombAnte: 0, doubleBoard: false }
    : await readOptions("table", tableId, TABLE_OPTIONS).catch(() => ({
        bombEvery: 0,
        bombAnte: 0,
        doubleBoard: false,
      }));
  const bombEvery = Number(tableOpts.bombEvery) || 0;
  const savedAnte = Number(tableOpts.bombAnte) || 0;
  // A bomb pot with no ante would be an ordinary hand. 0 means one big blind.
  const bombAnte = savedAnte > 0 ? savedAnte : num(table.bb);
  const bombNow =
    !isTournament &&
    !isOfc(gameType) &&
    !isBombPot(gameType) &&
    (gameType === "NLH" || isOmaha(gameType)) &&
    bombEvery > 0 &&
    handNo % bombEvery === 0;
  const dealt = startHand(
    seats
      .filter((s) => s.member_id)
      .map((s) => ({
        seat: s.seat_no,
        memberId: s.member_id!,
        name: s.display_name,
        stack: num(s.stack),
        isBot: s.is_bot,
        sittingOut: s.sitting_out || num(s.stack) <= 0,
      })),
    {
      handNo,
      button,
      sb: num(table.sb),
      bb: num(table.bb),
      rakePercent: isTournament ? 0 : num(table.rake_percent),
      rakeCapBb: isTournament ? 0 : num(table.rake_cap_bb),
      bbjpEnabled: !isTournament && Boolean(table.bbjp_enabled) && bbjp.enabled,
      // Omaha has its own jackpot: the loser needs Four of a Kind or better
      bbjpTrigger: isOmaha(gameType) ? OMAHA_BBJP_TRIGGER : bbjp.trigger_hand,
      bbjpRakeShare: bbjp.rake_share_pct,
      gameType,
      squidAnte,
      cucuruchoAnte,
      runMore:
        !isTournament &&
        Boolean((await readOptions("table", tableId, TABLE_OPTIONS).catch(() => ({ runMore: false }))).runMore),
      bombAnte: bombNow ? bombAnte : 0,
      doubleBoard: bombNow && Boolean(tableOpts.doubleBoard),
    },
  );
  const state = straddles ? applyStraddles(dealt, straddles) : dealt;
  stampHistory(state, Date.now()); // when the blinds were posted; the engine itself never reads the clock

  const phase =
    state.street === "waiting"
      ? "waiting"
      : state.street === "showdown"
        ? "showdown"
        : "hand";
  const wrote = await writeRuntime(tableId, {
    handNo,
    button,
    phase,
    state,
    version: runtime.version + 1,
  });
  if (!wrote) return;
  // free Time Bank cards: every hand dealt counts (1 card per 25 hands)
  if (state.street !== "waiting") {
    await countHandPlayed(
      state.seats
        .filter((s) => s.hole.length > 0 && !s.isBot && s.memberId)
        .map((s) => s.memberId),
    ).catch(() => undefined);
  }
  if (squidEnabled) {
    await bankSquidAnte(tableId, state, table);
    await settleSquidShowdown(tableId, state, table);
  }
  if (state.street === "showdown") {
    await applyHandEconomy(tableId, state);
    await markBustedPlayers(tableId);
  }
  await syncStacksFromState(tableId, state, state.street === "showdown");
  await maybeRunBots(tableId, await readRuntime(tableId));
}

export async function sitAtTable(
  tableId: string,
  memberId: string,
  seatNo: number,
  buyIn: number,
) {
  await ensureClubSeeded();
  const table = await getTable(tableId);
  if (table.format === "tournament") {
    throw new Error("Tournament seats are assigned at start");
  }
  if (seatNo < 0 || seatNo >= table.seats) throw new Error("Invalid seat");
  if (buyIn < num(table.buyin_min) || buyIn > num(table.buyin_max)) {
    throw new Error(
      `Buy-in must be ${num(table.buyin_min)}–${num(table.buyin_max)}`,
    );
  }
  const runtime = await readRuntime(tableId);
  // Between hands only (waiting/showdown). member_id-scoped sync prevents
  // inheriting another player's post-award stack on the same seat_no.
  if (
    runtime.state &&
    runtime.state.street !== "waiting" &&
    runtime.state.street !== "showdown"
  ) {
    throw new Error("Wait for the hand to finish");
  }
  const seats = await getSeats(tableId);
  if (!seats.length) {
    for (let i = 0; i < table.seats; i++) {
      await sql(
        `insert into table_seats (table_id, seat_no, display_name, stack, is_bot, sitting_out)
         values ($1,$2,'',0,false,false) on conflict (table_id, seat_no) do nothing`,
        [tableId, i],
      );
    }
  }

  // All or nothing, in one database transaction: either the seat is taken AND the
  // club chips are paid (with a ledger line), or nothing changes at all. Locking the
  // table row makes two taps / two phones queue up, so a player can never sit twice
  // or pay twice, and a crash can never leave chips taken without a seat.
  await withTransaction(async (q) => {
    const [open] = await q<{ status: string; club_id: string }>(
      "select status, club_id from cash_tables where id = $1 for update",
      [tableId],
    );
    if (!open || open.status !== "open") throw new Error("Table not open");
    const [rt] = await q<{ phase: string }>(
      "select phase from table_runtime where table_id = $1 for update",
      [tableId],
    );
    if (rt?.phase === "hand") throw new Error("Wait for the hand to finish");
    const already = await q(
      "select 1 from table_seats where table_id = $1 and member_id = $2",
      [tableId, memberId],
    );
    if (already.length) throw new Error("Already seated");
    const [member] = await q<{ display_name: string; chip_balance: string; club_id: string; status: string }>(
      "select display_name, chip_balance, club_id, status from members where id = $1 for update",
      [memberId],
    );
    if (!member) throw new Error("Player not found");
    if (member.status === "removed") throw new Error("You are no longer in this club");
    if (member.club_id !== open!.club_id) throw new Error("This table belongs to another club");
    if (num(member.chip_balance) < buyIn) throw new Error("Not enough club chips");
    const claimed = await q(
      `update table_seats
       set member_id = $3, display_name = $4, stack = $5, is_bot = false, sitting_out = false
       where table_id = $1 and seat_no = $2 and member_id is null
       returning seat_no`,
      [tableId, seatNo, memberId, member.display_name, buyIn],
    );
    if (!claimed.length) throw new Error("Seat taken");
    const paid = await q(
      `update members set chip_balance = chip_balance - $2
       where id = $1 and chip_balance >= $2 returning id`,
      [memberId, buyIn],
    );
    if (!paid.length) throw new Error("Not enough club chips");
    await q(
      `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
       values ($1, $2, $3, $4, $5, 'player')`,
      [id("led"), member.club_id || DEFAULT_CLUB_ID, memberId, -buyIn, `table_buyin:${tableId}`],
    );
  });

  return getTableView(tableId, memberId);
}

function betweenHands(street: string | undefined | null) {
  return !street || street === "waiting" || street === "showdown";
}

export async function leaveTable(
  tableId: string,
  memberId: string,
  stillPending?: (q: SqlFn) => Promise<boolean>,
) {
  let runtime = await readRuntime(tableId);
  // Allow leave on showdown (between-hand pause) as well as waiting — continuous
  // tables never linger on waiting when ≥2 stacks remain.
  if (runtime.state && !betweenHands(runtime.state.street)) {
    throw new Error("Wait for the hand to finish");
  }
  // Allow leave on closed tables so a failed/partial close cannot trap stacks.
  const table = await getTable(tableId, true);
  const handNoAtLeave = runtime.state?.handNo ?? runtime.hand_no;
  // Finish idempotent settlement first so cash-out includes squid/BBJP awards.
  if (
    runtime.state?.street === "showdown" &&
    runtime.state.result &&
    !isOfcState(runtime.state)
  ) {
    await bankSquidAnte(tableId, runtime.state, table);
    await settleSquidShowdown(tableId, runtime.state, table);
    await applyHandEconomy(tableId, runtime.state);
    runtime = await readRuntime(tableId);
  }
  // Auto-deal may have started the next hand while we settled.
  if (runtime.state && !betweenHands(runtime.state.street)) {
    throw new Error("Wait for the hand to finish");
  }
  if (
    runtime.state &&
    runtime.state.street === "showdown" &&
    runtime.state.handNo !== handNoAtLeave
  ) {
    throw new Error("Wait for the hand to finish");
  }
  const isTournament = table.format === "tournament";
  // All or nothing, in one database transaction, with the table and its hand
  // locked: check no hand is running, empty the seat, pay the chips back (with a
  // ledger line) and drop the player from the finished hand. Two taps can never
  // pay twice, a crash can never empty the seat without paying, and the version
  // bump stops a next deal that was being prepared at the same moment from
  // dealing the player in after they left.
  const out = await withTransaction(async (q) => {
    await q("select id from cash_tables where id = $1 for update", [tableId]);
    const [rt] = await q<{ phase: string; hand_no: number; state_json: string }>(
      "select phase, hand_no, state_json from table_runtime where table_id = $1 for update",
      [tableId],
    );
    const live =
      rt?.state_json && rt.state_json !== "{}"
        ? (JSON.parse(rt.state_json) as RuntimeState)
        : null;
    if (live && !betweenHands(live.street)) throw new Error("Wait for the hand to finish");
    if (live && live.street === "showdown" && live.handNo !== handNoAtLeave) {
      throw new Error("Wait for the hand to finish");
    }
    // A phone can reconnect while cleanup waits for the table lock. Recheck
    // automatic leaves with the seat locked until this transaction completes.
    if (stillPending && !(await stillPending(q))) throw new Error("Leave no longer pending");
    // Capture pre-clear stack/is_bot — RETURNING * after SET would always be 0/false.
    const cleared = await q<{ stack: string | number; is_bot: boolean; seat_no: number }>(
      `with old as (
         select table_id, seat_no, member_id, stack, is_bot
         from table_seats
         where table_id = $1 and member_id = $2
       ),
       upd as (
         update table_seats t
         set member_id = null, display_name = '', stack = 0, is_bot = false, sitting_out = false
         from old
         where t.table_id = old.table_id
           and t.seat_no = old.seat_no
           and t.member_id = old.member_id
         returning t.seat_no
       )
       select old.stack, old.is_bot, old.seat_no
       from old
       join upd on upd.seat_no = old.seat_no`,
      [tableId, memberId],
    );
    if (!cleared.length) throw new Error("Not seated");
    const seatRow = cleared[0]!;
    const stateSeat = live?.seats.find((s) => s.memberId === memberId);
    const stack = num(seatRow.stack);
    const bot = seatRow.is_bot;
    // Tournament chips are not club chips — leaving forfeits the stack.
    if (!isTournament && !bot && stack > 0) {
      const [member] = await q<{ club_id: string }>(
        "update members set chip_balance = chip_balance + $2 where id = $1 returning club_id",
        [memberId, stack],
      );
      if (!member) throw new Error("Player not found");
      await q(
        `insert into chip_ledger (id, club_id, member_id, amount, reason, created_by)
         values ($1, $2, $3, $4, $5, 'player')`,
        [id("led"), member.club_id || DEFAULT_CLUB_ID, memberId, stack, `table_cashout:${tableId}`],
      );
    }
    // Drop the leaver from the finished hand so closeTable cannot refund them again.
    if (live && live.street === "showdown" && stateSeat) {
      stateSeat.stack = 0;
      stateSeat.memberId = "";
      if (!isOfcState(live)) {
        const holdemSeat = stateSeat as EngineState["seats"][number];
        holdemSeat.bet = 0;
        holdemSeat.sittingOut = true;
        holdemSeat.hole = [];
      } else {
        const ofcSeat = stateSeat as OfcState["seats"][number];
        ofcSeat.front = [];
        ofcSeat.middle = [];
        ofcSeat.back = [];
      }
    }
    await q(
      `update table_runtime
       set state_json = $2, version = version + 1, updated_at = now()
       where table_id = $1`,
      [tableId, live ? JSON.stringify(live) : rt?.state_json ?? "{}"],
    );
    return { stack, bot, seat: seatRow.seat_no };
  });
  // A new player on this seat must not inherit the last player's leave.
  await sql(
    `update table_seats set leave_requested = false, last_seen_at = null
     where table_id = $1 and seat_no = $2 and member_id is null`,
    [tableId, out.seat],
  ).catch(() => undefined);
  const wasBot = out.bot;
  // Bot stacks return to the club AI float — never cash out to a player.
  if (!isTournament && wasBot && out.stack > 0) {
    await creditBotFloat(out.stack, `bot_cashout:${tableId}`, table.club_id);
  }
  if (isTournament) {
    await maybeFinishTournament(tableId);
  }
  return getTableView(tableId, wasBot ? null : memberId, { advance: true, trusted: true });
}

export async function addBot(tableId: string, seatNo?: number) {
  const table = await getTable(tableId);
  if (table.format === "tournament") {
    throw new Error("Cannot add bots to a running tournament");
  }
  await ensureRuntime(tableId);
  const runtime = await readRuntime(tableId);
  if (
    runtime.state &&
    runtime.state.street !== "waiting" &&
    runtime.state.street !== "showdown"
  ) {
    throw new Error("Wait for the hand to finish");
  }
  const seats = await getSeats(tableId);
  if (!seats.length) {
    for (let i = 0; i < table.seats; i++) {
      await sql(
        `insert into table_seats (table_id, seat_no, display_name, stack, is_bot, sitting_out)
         values ($1,$2,'',0,false,false) on conflict (table_id, seat_no) do nothing`,
        [tableId, i],
      );
    }
  }
  const open = (await getSeats(tableId)).filter((s) => !s.member_id);
  if (!open.length) throw new Error("No empty seats");
  const seat =
    seatNo != null ? open.find((s) => s.seat_no === seatNo) : open[0];
  if (!seat) throw new Error("Seat not free");
  // A screen name not in use at ANY table in the club; the name sets how it plays.
  const inUse = await sql<{ display_name: string }>(
    `select display_name from table_seats where member_id is not null`,
  );
  const persona = pickBotPersona(inUse.map((s) => s.display_name));
  const buyIn =
    PROFILES[persona.style].buyIn === "max" ? num(table.buyin_max) : num(table.buyin_min);
  // Fund AI stacks from the club bot float so wins cannot mint unbacked chips.
  await debitBotFloat(buyIn, `bot_buyin:${tableId}`, table.club_id);
  const botId = id("bot");
  const botName = persona.name;
  try {
    await sql(
      `insert into members (id, club_id, display_name, role, chip_balance)
       values ($1, $2, $3, 'bot', 0)`,
      [botId, table.club_id, botName],
    );
    const claimed = await sql(
      `update table_seats s
       set member_id = $1, display_name = $2, stack = $3, is_bot = true, sitting_out = false
       from cash_tables t
       where s.table_id = $4
         and s.seat_no = $5
         and s.member_id is null
         and t.id = s.table_id
         and t.status = 'open'
       returning s.seat_no`,
      [botId, botName, buyIn, tableId, seat.seat_no],
    );
    if (!claimed.length) {
      await sql(`delete from members where id = $1`, [botId]);
      throw new Error("Seat not free");
    }
  } catch (error) {
    await creditBotFloat(buyIn, `bot_buyin_refund:${tableId}`, table.club_id);
    throw error;
  }
  return getTableView(tableId, null, { advance: true, trusted: true });
}

export async function playerOfcSet(
  tableId: string,
  memberId: string,
  placements: OfcPlacement[],
  discardIndex: number | number[] | null = null,
  expected?: { handNo: number; dealRound: number },
  opts: { timedOut?: boolean } = {},
) {
  const runtime = await readRuntime(tableId);
  if (!runtime.state || !isOfcState(runtime.state)) {
    throw new Error("Not an OFC hand");
  }
  const seat = runtime.state.seats.find((s) => s.memberId === memberId);
  if (!seat) throw new Error("Not at this table");
  if (runtime.state.toAct !== seat.seat) throw new Error("Not your turn");
  if (expected && (runtime.state.handNo !== expected.handNo || runtime.state.dealRound !== expected.dealRound)) {
    throw new Error("This OFC deal has ended");
  }
  noteFacedDecision(runtime.state);
  if (!opts.timedOut) markHumanActed(runtime.state, memberId);
  const next = applyOfcSet(runtime.state, seat.seat, placements, discardIndex);
  const wrote = await writeRuntime(tableId, {
    phase: next.street === "showdown" ? "showdown" : "hand",
    state: next,
    version: runtime.version + 1,
    handNo: next.handNo,
    button: next.button,
  });
  if (!wrote) throw new Error("Table updated — try again");
  if (next.street === "showdown") {
    await markBustedPlayers(tableId);
  }
  await syncStacksFromState(tableId, next, next.street === "showdown");
  await maybeRunBots(tableId, await readRuntime(tableId));
  return getTableView(tableId, memberId);
}

async function advanceRunVote(
  tableId: string,
  runtime: Awaited<ReturnType<typeof readRuntime>>,
) {
  if (!runtime.state || isOfcState(runtime.state)) return runtime;
  const next = settleRunVote(structuredClone(runtime.state) as EngineState);
  if (JSON.stringify(next.runVote ?? null) === JSON.stringify((runtime.state as EngineState).runVote ?? null) && next.street === runtime.state.street) {
    return runtime;
  }
  const table = await getTable(tableId, true);
  const wrote = await writeRuntime(tableId, {
    phase: next.street === "showdown" ? "showdown" : "hand",
    state: next,
    version: runtime.version + 1,
    handNo: next.handNo,
    button: next.button,
  });
  if (!wrote) return readRuntime(tableId);
  if (next.street === "showdown") {
    await bankSquidAnte(tableId, next, table);
    await settleSquidShowdown(tableId, next, table);
    await applyHandEconomy(tableId, next);
    await markBustedPlayers(tableId);
  }
  await syncStacksFromState(tableId, next, next.street === "showdown");
  return readRuntime(tableId);
}

export async function playerRunVote(tableId: string, memberId: string, runs: number) {
  const runtime = await readRuntime(tableId);
  if (!runtime.state || isOfcState(runtime.state)) throw new Error("No hand in progress");
  const seat = runtime.state.seats.find((s) => s.memberId === memberId);
  if (!seat) throw new Error("Not at this table");
  const next = voteRunMore(structuredClone(runtime.state) as EngineState, seat.seat, runs);
  settleRunVote(next);
  const table = await getTable(tableId, true);
  const wrote = await writeRuntime(tableId, {
    phase: next.street === "showdown" ? "showdown" : "hand",
    state: next,
    version: runtime.version + 1,
    handNo: next.handNo,
    button: next.button,
  });
  if (!wrote) throw new Error("Table updated — try again");
  if (next.street === "showdown") {
    await bankSquidAnte(tableId, next, table);
    await settleSquidShowdown(tableId, next, table);
    await applyHandEconomy(tableId, next);
    await markBustedPlayers(tableId);
  }
  await syncStacksFromState(tableId, next, next.street === "showdown");
  return getTableView(tableId, memberId);
}

export async function playerAction(
  tableId: string,
  memberId: string,
  type: ActionType,
  amount = 0,
  opts: { timedOut?: boolean } = {},
) {
  const runtime = await readRuntime(tableId);
  if (!runtime.state) throw new Error("No hand in progress");
  if (isOfcState(runtime.state)) {
    throw new Error("Use OFC set action on this table");
  }
  const seat = runtime.state.seats.find((s) => s.memberId === memberId);
  if (!seat) throw new Error("Not at this table");
  if (runtime.state.toAct !== seat.seat) throw new Error("Not your turn");
  if (
    isAllInOrFold(runtime.state.gameType) &&
    type !== "fold" &&
    type !== "allin"
  ) {
    throw new Error("All-in or Fold: only fold or all-in");
  }

  noteFacedDecision(runtime.state);
  if (!opts.timedOut) markHumanActed(runtime.state, memberId);
  let next = applyAction(runtime.state, seat.seat, type, amount);
  stampHistory(next, Date.now());
  const table = await getTable(tableId, true);
  const wrote = await writeRuntime(tableId, {
    phase: next.street === "showdown" ? "showdown" : "hand",
    state: next,
    version: runtime.version + 1,
    handNo: next.handNo,
    button: next.button,
  });
  if (!wrote) throw new Error("Table updated — try again");
  if (next.street === "showdown") {
    await bankSquidAnte(tableId, next, table);
    await settleSquidShowdown(tableId, next, table);
    await applyHandEconomy(tableId, next);
    await markBustedPlayers(tableId);
  }
  await syncStacksFromState(tableId, next, next.street === "showdown");
  await maybeRunBots(tableId, await readRuntime(tableId));
  return getTableView(tableId, memberId);
}

/**
 * Fold a player who is leaving, even if it is not their turn.
 * Chips already in the pot stay in the hand. Settlement runs if the fold ends it.
 */
export async function foldLeavingPlayer(tableId: string, memberId: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const runtime = await readRuntime(tableId);
    if (!runtime.state || isOfcState(runtime.state)) return;
    if (runtime.state.street === "waiting" || runtime.state.street === "showdown") return;
    const seat = runtime.state.seats.find((s) => s.memberId === memberId);
    if (!seat || seat.folded || seat.allIn || !seat.hole.length) return;
    const next = foldSeatNow(runtime.state, seat.seat);
    stampHistory(next, Date.now());
    const table = await getTable(tableId, true);
    const wrote = await writeRuntime(tableId, {
      phase: next.street === "showdown" ? "showdown" : "hand",
      state: next,
      version: runtime.version + 1,
      handNo: next.handNo,
      button: next.button,
    });
    if (!wrote) continue;
    if (next.street === "showdown") {
      await bankSquidAnte(tableId, next, table);
      await settleSquidShowdown(tableId, next, table);
      await applyHandEconomy(tableId, next);
      await markBustedPlayers(tableId);
    }
    await syncStacksFromState(tableId, next, next.street === "showdown");
    return;
  }
}

export type LegalAction = {
  type: ActionType;
  label: string;
  amount?: number;
};

export type SizingInfo = {
  kind: "bet" | "raise";
  min: number;
  max: number;
  presets: number[];
};

export function legalActions(
  state: EngineState,
  seatNo: number,
): {
  actions: LegalAction[];
  sizing: SizingInfo | null;
} {
  const seat = state.seats.find((s) => s.seat === seatNo);
  if (!seat || state.toAct !== seatNo) return { actions: [], sizing: null };
  const toCall = Math.max(0, state.currentBet - seat.bet);

  if (isAllInOrFold(state.gameType)) {
    const stackMax = seat.bet + seat.stack;
    return {
      actions: [
        { type: "fold", label: "Fold" },
        { type: "allin", label: `All-in ${stackMax}`, amount: stackMax },
      ],
      sizing: null,
    };
  }

  if (state.cucurucho) {
    const stackMax = seat.bet + seat.stack;
    if (toCall > 0) {
      const pay = Math.min(toCall, seat.stack);
      return {
        actions: [
          { type: "fold", label: "Fold" },
          {
            type: pay >= toCall ? "call" : "allin",
            label: pay >= toCall ? `Call pot ${pay}` : `All-in ${pay}`,
            amount: pay >= toCall ? seat.bet + pay : stackMax,
          },
        ],
        sizing: null,
      };
    }
    const potBet = Math.max(state.bb, publicPot(state));
    const need = Math.min(seat.stack, potBet);
    return {
      actions: [
        { type: "fold", label: "Fold" },
        {
          type: need < potBet ? "allin" : "bet",
          label: need < potBet ? `All-in ${need}` : `Pot ${need}`,
          amount: need < potBet ? stackMax : seat.bet + need,
        },
      ],
      sizing: null,
    };
  }

  const actions: LegalAction[] = [{ type: "fold", label: "Fold" }];
  if (toCall === 0) actions.push({ type: "check", label: "Check" });
  else {
    actions.push({
      type: "call",
      label: toCall >= seat.stack ? `All-in ${seat.stack}` : `Call ${toCall}`,
      amount: Math.min(toCall, seat.stack),
    });
  }

  let sizing: SizingInfo | null = null;
  const stackMax = seat.bet + seat.stack;
  const maxTo = isPotLimit(state.gameType)
    ? Math.min(stackMax, potLimitMaxTo(state, seatNo))
    : stackMax;
  const raiseClosed = state.bettingOpen === false && state.acted.includes(seatNo);
  if (seat.stack > toCall && !raiseClosed) {
    if (state.currentBet === 0) {
      const min = Math.min(maxTo, seat.bet + state.bb);
      if (min <= maxTo) {
        sizing = {
          kind: "bet",
          min,
          max: maxTo,
          presets: uniquePresets(min, maxTo, state.bb, publicPot(state)),
        };
        actions.push({ type: "bet", label: `Bet ${min}`, amount: min });
      }
    } else {
      const minTo = state.currentBet + state.minRaise;
      if (minTo <= maxTo) {
        sizing = {
          kind: "raise",
          min: minTo,
          max: maxTo,
          presets: uniquePresets(minTo, maxTo, state.bb, publicPot(state)),
        };
        actions.push({
          type: "raise",
          label: `Raise to ${minTo}`,
          amount: minTo,
        });
      }
    }
    // All-in always allowed for remaining stack (may exceed pot-limit).
    actions.push({
      type: "allin",
      label: `All-in ${stackMax}`,
      amount: stackMax,
    });
  }
  return { actions, sizing };
}

function uniquePresets(min: number, max: number, bb: number, pot: number) {
  const candidates = [
    min,
    Math.round(pot * 0.5),
    Math.round(pot * 0.75),
    pot,
    Math.round(pot * 1.5),
    min + bb * 2,
    min + bb * 4,
    max,
  ]
    .map((n) => Math.max(min, Math.min(max, Math.round(n))))
    .filter((n) => n >= min && n <= max);
  return [...new Set(candidates)].sort((a, b) => a - b).slice(0, 6);
}

void cardId;
