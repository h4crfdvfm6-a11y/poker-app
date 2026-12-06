"use client";

import { useState } from "react";
import { screenMeasurementReport } from "../screen-measurements";

export function ScreenCheck() {
  const [report, setReport] = useState("");
  const [message, setMessage] = useState("");

  function refresh() {
    setReport(screenMeasurementReport());
    setMessage("");
  }

  async function copy() {
    const text = screenMeasurementReport();
    setReport(text);
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Copied. Paste this report into your support chat.");
    } catch {
      setMessage("Copy was unavailable. Select and copy the report below.");
    }
  }

  return (
    <section className="panel mb-4 p-4">
      <h2 className="mb-2 text-lg font-bold">Screen check</h2>
      <p className="mb-3 text-sm text-[var(--muted)]">
        To investigate the blue band, open the app from its Home Screen icon,
        visit the front page and lobby, then return here. This report contains
        screen measurements only and stays on this phone until you copy it.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-gold !py-2 !text-sm" onClick={copy}>Copy screen report</button>
        <button type="button" className="btn btn-ghost !py-2 !text-sm" onClick={refresh}>Show report</button>
      </div>
      {message ? <p className="mt-3 text-sm" role="status">{message}</p> : null}
      {report ? (
        <textarea aria-label="Screen report" className="field mt-3 w-full text-xs" rows={12} readOnly value={report} onFocus={(event) => event.currentTarget.select()} />
      ) : null}
    </section>
  );
}
