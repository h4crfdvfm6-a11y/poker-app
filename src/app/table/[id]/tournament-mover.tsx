"use client";

import { useParams } from "next/navigation";
import { useEffect } from "react";

/**
 * Multi-table tournaments: when the player is moved to another table (balancing
 * or a table breaking), take them there. Tables outside a tournament stop
 * checking after the first answer.
 */
export function TournamentMover() {
  const params = useParams<{ id: string }>();
  const tableId = params?.id;
  useEffect(() => {
    if (!tableId || tableId === "demo") return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const res = await fetch(`/api/table/${tableId}/moved`, { cache: "no-store" });
        const json = (await res.json()) as { tournament?: boolean; movedTo?: string | null };
        if (json.movedTo && json.movedTo !== tableId) {
          window.location.replace(`/table/${json.movedTo}`);
          return;
        }
        if (!json.tournament) return;
      } catch {
        /* try again */
      }
      if (!stop) timer = setTimeout(() => void check(), 2500);
    };
    void check();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [tableId]);
  return null;
}
