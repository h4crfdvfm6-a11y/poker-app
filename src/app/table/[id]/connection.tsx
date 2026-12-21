"use client";

import "./connection.css";

/**
 * fetch for table buttons that never throws. If the phone loses its connection
 * (or a request hangs for 15 s) it answers like a failed request, so the page
 * shows a message and the buttons come back instead of staying greyed out.
 */
export async function netFetch(url: string, init?: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch {
    return new Response(
      JSON.stringify({
        error: "Connection problem: your move may not have gone through. Check the table and try again.",
      }),
      { status: 503, headers: { "content-type": "application/json" } },
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Small pill under the top bar while the table can't reach the server. */
export function ConnectionNotice({ lost }: { lost: boolean }) {
  if (!lost) return null;
  return (
    <div className="cs-conn" role="status" aria-live="polite">
      <span className="cs-conn-dot" /> Reconnecting…
    </div>
  );
}
