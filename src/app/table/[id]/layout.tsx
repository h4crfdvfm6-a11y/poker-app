import type { ReactNode } from "react";
import { TournamentMover } from "./tournament-mover";

export default function TableLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <TournamentMover />
    </>
  );
}
