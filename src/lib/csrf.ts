/**
 * Block cross-site writes. Behind a proxy, Origin and Host can disagree even
 * for the app's own pages, so a present Sec-Fetch-Site header is the check.
 * Requests that omit it still fall back to Origin or Referer.
 */

export function assertSameOrigin(request: Request): Response | null {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return Response.json({ error: "Invalid request origin" }, { status: 403 });
  }
  if (site === "same-origin" || site === "none") return null;

  const origin = request.headers.get("origin");
  const host = request.headers.get("host");

  if (origin) {
    try {
      const o = new URL(origin);
      if (!host || o.host !== host) {
        return Response.json({ error: "Invalid request origin" }, { status: 403 });
      }
    } catch {
      return Response.json({ error: "Invalid request origin" }, { status: 403 });
    }
    return null;
  }

  const referer = request.headers.get("referer");
  if (!referer) {
    return Response.json({ error: "Invalid request origin" }, { status: 403 });
  }
  try {
    const ref = new URL(referer);
    if (host && ref.host === host) return null;
  } catch {
    /* fall through */
  }
  return Response.json({ error: "Invalid request origin" }, { status: 403 });
}
