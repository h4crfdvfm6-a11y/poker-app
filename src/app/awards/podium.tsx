"use client";

import { useEffect, useState } from "react";
import { drawAward, type Award } from "./render";

function picture(path: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = "/banners/" + path;
  });
}

function Poster({ award }: { award: Award }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    async function render() {
      const [stage, logo, trophy] = await Promise.all([
        picture("awards/stage.webp"), picture("logo-gap65.png"), picture("awards/place-" + award.place + ".webp"),
      ]);
      if (!active) return;
      const canvas = document.createElement("canvas");
      drawAward(canvas, award, stage, logo, trophy);
      canvas.toBlob(blob => {
        if (!active) return;
        if (!blob) return setFailed(true);
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      }, "image/png");
    }
    void render().catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [award, attempt]);
  if (failed) return <button onClick={() => { setFailed(false); retry(n => n + 1); }}>Retry poster</button>;
  if (!url) return <p role="status">Preparing your poster…</p>;
  return <>
    {/* Canvas output is already a local PNG. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={url} width={1080} height={1920} alt={award.name + " · " + award.title + " · Place " + award.place + " · " + award.date} />
    <a className="sc-download" href={url} download={"Shark-Club-" + award.id + "-place-" + award.place + ".png"}>Save poster</a>
  </>;
}

export default function Podium({ awards }: { awards: Award[] }) {
  const [index, choose] = useState(0);
  const award = awards[index] ?? awards[0];
  return <>
    <select aria-label="Tournament result" value={index} onChange={e => choose(Number(e.target.value))}>
      {awards.map((a, i) => <option key={a.id} value={i}>{["", "1st", "2nd", "3rd"][a.place]} · {a.title} · {a.date}</option>)}
    </select>
    <Poster key={award.id} award={award} />
  </>;
}
