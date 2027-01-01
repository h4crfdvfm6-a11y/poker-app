"use client";

import Link from "next/link";
import type { Dispatch, SetStateAction } from "react";
import { setSoundsMuted } from "@/lib/sounds";
import { FeltPicker, RoomPicker } from "../../felt-choice";
import { handLine } from "@/lib/chip-lines";
import { gbp, plainChips } from "@/lib/money";
import { AvatarPicker, DeckPicker, FacePicker } from "./looks-menu";
import { PlayersSafety } from "./safety-menu";
import { TICKED, type TableView } from "./table-parts";
import { RabbitHunt } from "./rabbit-hunt";

/** Everything the table menu needs from the table page. */
export type TableMenuProps = {
  view: TableView;
  hand: TableView["hand"];
  tableId: string;
  isDemo: boolean;
  isTournament: boolean;
  tournamentDone: boolean;
  seated: boolean;
  canLeave: boolean;
  canAddChips: boolean;
  meSittingOut: boolean;
  busy: boolean;
  muted: boolean;
  error: string;
  notice: string;
  menuSection: string;
  addAmt: string;
  addRoom: number;
  rebuySeconds: number;
  emojis: string[];
  avatars: { bySeat: Record<string, string>; mine: string | null };
  fmt: (n: number) => string;
  setMenuOpen: Dispatch<SetStateAction<boolean>>;
  setMenuSection: Dispatch<SetStateAction<string>>;
  setMuted: Dispatch<SetStateAction<boolean>>;
  setAddAmt: Dispatch<SetStateAction<string>>;
  addChips: () => unknown;
  leave: () => unknown;
  toLobby: () => unknown;
  react: (emoji: string) => unknown;
  rebuy: (decline?: boolean) => unknown;
  pickAvatar: (id: string) => unknown;
  setSitOut: (out: boolean) => unknown;
  setStraddleTick: (flags: { straddle?: boolean; mississippi?: boolean }) => unknown;
  testSound: () => unknown;
};

/** The table menu sheet (seat and chips, looks, sound, report, hand log). */
export function TableMenu(props: TableMenuProps) {
  const {
    view,
    hand,
    tableId,
    isDemo,
    isTournament,
    tournamentDone,
    seated,
    canLeave,
    canAddChips,
    meSittingOut,
    busy,
    muted,
    error,
    notice,
    menuSection,
    addAmt,
    addRoom,
    rebuySeconds,
    emojis,
    avatars,
    fmt,
    setMenuOpen,
    setMenuSection,
    setMuted,
    setAddAmt,
    addChips,
    leave,
    toLobby,
    react,
    rebuy,
    pickAvatar,
    setSitOut,
    setStraddleTick,
    testSound,
  } = props;
  return (
    <>
      <div
        className="cs-sheet-backdrop"
        onClick={() => setMenuOpen(false)}
      />
      <div
        className="cs-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Table menu"
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="text-base font-extrabold">
              {view.table.title}
            </div>
            <div style={{ color: "#9ea8b8" }}>
              {view.table.gameType || "NLH"} · {fmt(view.table.sb)}/
              {fmt(view.table.bb)}
              {hand ? ` · Hand #${hand.handNo}` : ""}
              {view.table.bbjpEnabled
                ? ` · BBJP ${gbp(view.bbjp.balance)} (min ${view.bbjp.minimumHand || view.bbjp.trigger})`
                : ""}
            </div>
          </div>
          <button
            type="button"
            className="cs-sheet-btn"
            aria-label="Close table menu"
            onClick={() => setMenuOpen(false)}
          >
            ✕
          </button>
        </div>

        <label className="cs-menu-label" htmlFor="table-menu-section">
          Choose a section
        </label>
        <select
          id="table-menu-section"
          className="cs-menu-select"
          value={menuSection}
          onChange={(e) => setMenuSection(e.target.value)}
        >
          <option value="seat">Seat, add chips &amp; rebuy</option>
          <option value="avatar">Avatars</option>
          <option value="felt">Felts</option>
          <option value="room">Tables &amp; backgrounds</option>
          <option value="cards">Cards</option>
          <option value="sound">Sound</option>
          <option value="players">Report a player</option>
          <option value="log">Hand log</option>
          {view.rabbit ? <option value="rabbit">Rabbit hunt · hand #{view.rabbit.handNo}</option> : null}
        </select>
        {notice ? (
          <p className="cs-menu-notice" role="status">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p className="cs-menu-error" role="alert">
            {error}
          </p>
        ) : null}

        {menuSection === "rabbit" && view.rabbit ? (
          <RabbitHunt key={`${tableId}:${view.rabbit.handNo}`} tableId={tableId} handNo={view.rabbit.handNo} />
        ) : null}
        {menuSection === "seat" ? (
          <>
            <h3>Seat</h3>
            {seated && !isTournament ? (
              <div className="cs-sheet-row">
                <button
                  type="button"
                  className="cs-sheet-btn"
                  style={meSittingOut ? TICKED : undefined}
                  disabled={busy}
                  onClick={() => void setSitOut(!meSittingOut)}
                >
                  {meSittingOut
                    ? "☑ Sitting out — tap to come back"
                    : "☐ Sit out next hand"}
                </button>
              </div>
            ) : null}
            {canAddChips ? (
              <div style={{ margin: "2px 0 8px" }}>
                <div style={{ color: "#9ea8b8", marginBottom: 4 }}>
                  Add chips (up to {fmt(view.table.buyinMax)} on the table)
                  {view.addonPending ? (
                    <b style={{ color: "#ffd34d" }}>
                      {" "}
                      · +{fmt(view.addonPending)} added before the next hand
                    </b>
                  ) : null}
                </div>
                <div className="cs-sheet-row">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    aria-label="Chips to add"
                    max={addRoom}
                    value={addAmt}
                    placeholder={
                      addRoom > 0 ? `max ${fmt(addRoom)}` : "at table max"
                    }
                    onChange={(e) => setAddAmt(e.target.value)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: 40,
                      borderRadius: 10,
                      border: "1px solid #3a4456",
                      background: "#0d1320",
                      color: "#fff",
                      padding: "0 10px",
                      fontSize: 16,
                    }}
                  />
                  <button
                    type="button"
                    className="cs-sheet-btn"
                    disabled={busy || addRoom <= 0}
                    onClick={() => setAddAmt(String(addRoom))}
                  >
                    Max
                  </button>
                  <button
                    type="button"
                    className="cs-sheet-btn"
                    style={TICKED}
                    disabled={
                      busy ||
                      addRoom <= 0 ||
                      !(Number(addAmt) > 0) ||
                      Number(addAmt) > addRoom
                    }
                    onClick={() => void addChips()}
                  >
                    Add chips
                  </button>
                </div>
                <div className="cs-sheet-row">
                  <button
                    type="button"
                    className="cs-sheet-btn"
                    onClick={() => setMenuOpen(false)}
                  >
                    ← Back to table
                  </button>
                </div>
              </div>
            ) : null}
            {seated && isTournament ? (
              <>
                <h3>Tournament rebuy</h3>
                {view.rebuy?.enabled ? (
                  <p className="mb-2 text-sm">
                    {gbp(view.rebuy.cost)} club chips for{" "}
                    {plainChips(view.rebuy.chips)} tournament chips · through level{" "}
                    {view.rebuy.untilLevel}.
                  </p>
                ) : null}
                {view.rebuy?.offered && rebuySeconds > 0 ? (
                  <div className="cs-sheet-row">
                    <button
                      type="button"
                      className="cs-sheet-btn"
                      style={TICKED}
                      disabled={busy || !view.rebuy.canRebuy}
                      onClick={() => void rebuy()}
                    >
                      Rebuy now · {rebuySeconds}s
                    </button>
                    <button
                      type="button"
                      className="cs-sheet-btn"
                      disabled={busy}
                      onClick={() => void rebuy(true)}
                    >
                      No thanks
                    </button>
                  </div>
                ) : (
                  <p>
                    {view.rebuy?.reason ||
                      "Rebuys are not enabled for this tournament."}
                  </p>
                )}
                {view.rebuy?.offered && view.rebuy.reason ? (
                  <p>{view.rebuy.reason}</p>
                ) : null}
              </>
            ) : null}
            {seated && view.timeBank != null ? (
              <div style={{ color: "#9ea8b8", margin: "2px 0 8px" }}>
                ⏱ Time bank:{" "}
                <b style={{ color: "#ffd34d" }}>{view.timeBank}</b> free
                cards (+10 s each, used automatically when your time runs
                out · 1 more every 25 hands · max 12)
              </div>
            ) : null}
            <div className="cs-sheet-row">
              <button
                type="button"
                className="cs-sheet-btn grid place-items-center"
                onClick={() => {
                  setMenuOpen(false);
                  void toLobby();
                }}
              >
                ← Back to lobby
              </button>
              {seated && (!isTournament || !tournamentDone) ? (
                <button
                  type="button"
                  className="cs-sheet-btn danger"
                  disabled={busy || !canLeave}
                  onClick={() => {
                    void leave();
                    setMenuOpen(false);
                  }}
                >
                  {isTournament ? "Forfeit tournament" : "Leave table"}
                </button>
              ) : null}
            </div>

            {seated ? (
              <>
                <h3>Reactions</h3>
                <div className="cs-sheet-row">
                  {emojis.map((e) => (
                    <button
                      key={e}
                      type="button"
                      className="cs-sheet-btn emoji"
                      disabled={busy}
                      onClick={() => {
                        void react(e);
                        setMenuOpen(false);
                      }}
                    >
                      {e}
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            {seated &&
            (view.straddle?.straddle || view.straddle?.mississippi) ? (
              <>
                <h3>Straddle (from the next hand)</h3>
                <div className="cs-sheet-row">
                  {view.straddle?.straddle ? (
                    <button
                      type="button"
                      className="cs-sheet-btn"
                      style={
                        view.straddle.mine.straddle ? TICKED : undefined
                      }
                      disabled={busy}
                      onClick={() =>
                        void setStraddleTick({
                          straddle: !view.straddle!.mine.straddle,
                        })
                      }
                    >
                      {view.straddle.mine.straddle ? "☑" : "☐"} Straddle
                    </button>
                  ) : null}
                  {view.straddle?.mississippi ? (
                    <button
                      type="button"
                      className="cs-sheet-btn"
                      style={
                        view.straddle.mine.mississippi ? TICKED : undefined
                      }
                      disabled={busy}
                      onClick={() =>
                        void setStraddleTick({
                          mississippi: !view.straddle!.mine.mississippi,
                        })
                      }
                    >
                      {view.straddle.mine.mississippi ? "☑" : "☐"}{" "}
                      Mississippi
                    </button>
                  ) : null}
                </div>
              </>
            ) : null}
          </>
        ) : null}
        {menuSection === "avatar" ? (
          <>
            <h3>Your avatar</h3>
            {isDemo ? (
              <p>Join a live table to save your avatar.</p>
            ) : (
              <AvatarPicker
                current={avatars.mine}
                disabled={busy}
                onPick={(id) => void pickAvatar(id)}
              />
            )}
          </>
        ) : null}
        {menuSection === "felt" ? (
          <>
            <h3>Felt colour</h3>
            <FeltPicker />
          </>
        ) : null}
        {menuSection === "room" ? (
          <>
            <h3>Table background</h3>
            <RoomPicker />
          </>
        ) : null}
        {menuSection === "cards" ? (
          <>
            <h3>Card front</h3>
            <FacePicker />
            <h3>Card back</h3>
            <DeckPicker />
          </>
        ) : null}
        {menuSection === "sound" ? (
          <>
            <h3>Table sounds</h3>
            <div className="cs-sheet-row">
              <button
                type="button"
                className="cs-sheet-btn"
                aria-pressed={!muted}
                onClick={() => {
                  setMuted(!muted);
                  setSoundsMuted(!muted);
                }}
              >
                {muted ? "Sound off — turn on" : "Sound on — mute"}
              </button>
              <button
                type="button"
                className="cs-sheet-btn"
                onClick={() => void testSound()}
              >
                Test sound
              </button>
            </div>
          </>
        ) : null}
        {menuSection === "players" ? (
          <>
            <h3>Report a player</h3>
            {isDemo ? <p>Join a live table to report a player.</p> : <PlayersSafety tableId={tableId} />}
          </>
        ) : null}
        {menuSection === "log" ? (
          <>
            <h3>Hand log</h3>
            <Link className="cs-history-link" href="/hands">
              Hand history: your last hands ›
            </Link>
            <div className="cs-log">
              {(hand?.log || ["Waiting for players…"]).map((line, i) => (
                <div key={i}>{isTournament ? line : handLine(line)}</div>
              ))}
            </div>
          </>
        ) : null}
      </div>
    </>
  );
}
