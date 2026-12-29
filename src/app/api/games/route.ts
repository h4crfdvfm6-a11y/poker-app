import { clubViewer } from "@/lib/club-viewer";
import { clubGames, readGroup, readOffset } from "@/lib/games";

/** Your club's games, 20 at a time. ?group=NLH|PLO|... &offset= */
export async function GET(request: Request) {
  const viewer = await clubViewer();
  if (!viewer) return Response.json({ error: "Log in first" }, { status: 401 });
  const q = new URL(request.url).searchParams;
  return Response.json(await clubGames(viewer, readGroup(q.get("group")), readOffset(q.get("offset"))));
}
