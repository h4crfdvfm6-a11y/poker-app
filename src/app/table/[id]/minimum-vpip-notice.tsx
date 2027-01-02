"use client";

import { useEffect, useState } from "react";

/** Sits above the action controls, leaving navigation and action buttons free. */
export function MinimumVpipNotice({ message }: { message?: string | null }) {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => { if (!message) setDismissed(false); }, [message]);
  if (!message || dismissed) return null;
  return (
    <div className="cs-vpip-notice" role="alert">
      <span>{message}</span>
      <button type="button" aria-label="Dismiss VPIP warning" onClick={() => setDismissed(true)}>×</button>
    </div>
  );
}
