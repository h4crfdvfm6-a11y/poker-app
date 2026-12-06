"use client";

import Link from "next/link";
import "./home.css";
import { useScreenMeasurements } from "./screen-measurements";

/** Front page: the moving-water shark video, with its still picture shown while it loads. */
const HOME_PICTURE = "/banners/shark-club-home-small.jpg";
const HOME_VIDEO = "/banners/home-water-small.mp4";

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
  return (
    <main className="home-screen">
      {/* "clean" is kept: standalone.css (home-screen app) targets .home-picture.clean */}
      <video
        ref={startOnIphone}
        className="home-picture clean"
        src={HOME_VIDEO}
        poster={HOME_PICTURE}
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
      />

      {/* owner: "Free play" in gold at the top of the front page */}
      <div className="brand home-free-play">FREE PLAY</div>

      <div className="home-bottom">
        {/* owner: no admin button here; admins use the Admin box in the lobby */}
        <div className="home-buttons">
          <Link href="/lobby" className="btn btn-gold">
            Enter club lobby
          </Link>
        </div>
      </div>
    </main>
  );
}
