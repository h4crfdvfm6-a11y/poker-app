import { clubViewer } from "@/lib/club-viewer";
import { gameResult } from "@/lib/games";

/** The result of one of your club's games. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await clubViewer();
  if (!viewer) return Response.json({ error: "Log in first" }, { status: 401 });
  const result = await gameResult(viewer, (await params).id);
  if (!result) return Response.json({ error: "Game not found" }, { status: 404 });
  return Response.json({ result });
}
