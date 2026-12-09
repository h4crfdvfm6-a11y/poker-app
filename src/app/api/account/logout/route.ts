import { assertSameOrigin } from "@/lib/csrf";
import { clearPlayerSession } from "@/lib/session";

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (csrf) return csrf;
  await clearPlayerSession();
  return Response.json({ ok: true });
}
