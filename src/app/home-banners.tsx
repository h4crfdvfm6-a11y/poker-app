"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "./brand-mark";
import "./home.css";
import { useScreenMeasurements } from "./screen-measurements";

/** Full-screen Shark Club picture (in public/banners/ on GitHub); first one found is used. */
const HOME_PICTURES = [
  // smaller shark, built into the picture (owner uploads it)
  "/banners/shark-club-home-small.jpg",
  "/banners/home-background.gif",
  "/banners/shark-club-home.webp",
  "/banners/913264387_1634729197943554_7988411377112276360_n.jpg",
];

/** Moving-water version of the picture; the smaller-shark one first when uploaded. */
const HOME_VIDEOS = ["/banners/home-water-small.mp4", "/banners/home-water.mp4"];

/**
 * Reward tiles, best first: see-through animated WebP (no background at all,
 * works on every phone), then MP4, then the original GIF.
 */
const BANNERS = [
  {
    alt: "Bad Beat Jackpot",
    files: [
      "/banners/bad-beat-jackpot.webp",
      "/banners/bad-beat-jackpot.mp4",
      "/banners/Bad_Beat_Jackpot.gif",
    ],
  },
  {
    alt: "High Hand",
    files: ["/banners/high-hand.webp", "/banners/high-hand.mp4", "/banners/High_Hand.gif"],
  },
  {
    alt: "Hand of the Day",
    files: [
      "/banners/hand-of-the-day.webp",
      "/banners/hand-of-the-day.mp4",
      "/banners/Hand_of_the_Day.gif",
    ],
  },
];

/** Reward GIFs under the shark — switched off at the user's request. */
const SHOW_REWARDS = false;

/** How long each reward stays on screen before the next one. */
const SLIDE_MS = 4000;

async function exists(url: string) {
  try {
    const r = await fetch(url, { method: "HEAD" });
    return r.ok;
  } catch {
    return false;
  }
}

async function firstThatExists(files: string[]) {
  for (const f of files) if (await exists(f)) return f;
  return null;
}

type Slide = { alt: string; src: string };

function RewardSquare({ slides }: { slides: Slide[] }) {
  const [active, setActive] = useState(0);
  const videos = useRef<Array<HTMLVideoElement | null>>([]);

  // Move to the next reward every few seconds, looping.
  useEffect(() => {
    if (slides.length < 2) return;
    const t = setInterval(() => setActive((i) => (i + 1) % slides.length), SLIDE_MS);
    return () => clearInterval(t);
  }, [slides.length]);

  // Videos restart from the beginning each time they come on screen.
  useEffect(() => {
    const v = videos.current[active];
    if (v) {
      v.currentTime = 0;
      void v.play().catch(() => undefined);
    }
  }, [active]);

  return (
    <div className="home-square" aria-label="Club rewards">
      {slides.map((s, i) =>
        s.src.endsWith(".mp4") ? (
          <video
            key={s.src}
            ref={(el) => {
              videos.current[i] = el;
            }}
            src={s.src}
            aria-label={s.alt}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            className={i === active ? "on" : ""}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={s.src}
            src={s.src}
            alt={s.alt}
            loading="eager"
            className={`${i === active ? "on" : ""} ${s.src.endsWith(".webp") ? "clear" : ""}`}
          />
        ),
      )}
    </div>
  );
}

/**
 * iPhone only autoplays a video if it is muted *as an attribute* when it
 * starts (React only sets the property), and Low Power Mode blocks autoplay
 * until the first tap. So: force muted, try to play, and try again on the
 * first touch.
 */
function startOnIphone(v: HTMLVideoElement | null) {
  if (!v) return;
  v.muted = true;
  v.defaultMuted = true;
  v.setAttribute("muted", "");
  v.setAttribute("playsinline", "");
  v.setAttribute("webkit-playsinline", "");
  const play = () => void v.play().catch(() => undefined);
  play();
  const onTouch = () => {
    play();
    window.removeEventListener("touchstart", onTouch);
    window.removeEventListener("click", onTouch);
  };
  window.addEventListener("touchstart", onTouch, { passive: true });
  window.addEventListener("click", onTouch);
}

export function HomeScreen() {
  useScreenMeasurements("home");
  const [picture, setPicture] = useState<string | false | null>(null);
  const [video, setVideo] = useState<string | null>(null);
  const [slides, setSlides] = useState<Slide[]>([]);

  useEffect(() => {
    let cancelled = false;
    void firstThatExists(HOME_PICTURES).then((src) => {
      if (!cancelled) setPicture(src ?? false);
    });
    void firstThatExists(HOME_VIDEOS).then((src) => {
      if (!cancelled) setVideo(src);
    });
    if (SHOW_REWARDS) Promise.all(
      BANNERS.map(async (b) => {
        const src = await firstThatExists(b.files);
        return src ? { alt: b.alt, src } : null;
      }),
    ).then((list) => {
      if (!cancelled) setSlides(list.filter((x): x is Slide => Boolean(x)));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="home-screen">
      {picture && video && !picture.endsWith(".gif") ? (
        <video
          ref={startOnIphone}
          className={`home-picture ${picture.includes("-small") ? "clean" : ""}`}
          src={video}
          poster={picture}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
        />
      ) : picture ? (
        <div
          className={`home-picture ${picture.includes("-small") ? "clean" : ""}`}
          style={{ backgroundImage: `url("${picture}")` }}
        />
      ) : picture === false ? (
        <div className="home-fallback-brand">
          <BrandMark size={48} />
        </div>
      ) : null}

      {/* the club name: still, centred under the shark (the -small files already have it) */}
      {picture && !picture.includes("-small") ? <div className="home-name">SHARK CLUB</div> : null}

      {/* owner: "Free play" in gold at the top of the front page */}
      <div
        className="brand"
        style={{
          position: "absolute",
          top: "calc(max(18px, env(safe-area-inset-top)) + 34px)", // owner: not so close to the top edge
          left: 0,
          right: 0,
          zIndex: 5,
          textAlign: "center",
          color: "var(--gold)",
          fontSize: 18,
          letterSpacing: "0.14em",
          textShadow: "0 1px 4px rgba(0,0,0,0.8)",
          pointerEvents: "none",
        }}
      >
        FREE PLAY
      </div>

      <div className="home-bottom">
        {SHOW_REWARDS && slides.length ? <RewardSquare slides={slides} /> : null}
        {/* owner: no admin button here; admins use the Admin box in the lobby */}
        <div className="home-buttons" style={{ gridTemplateColumns: "1fr" }}>
          <Link href="/lobby" className="btn btn-gold">
            Enter club lobby
          </Link>
        </div>
      </div>
    </main>
  );
}
