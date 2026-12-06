"use client";

/**
 * Lobby background: the owner's underwater picture, filling the screen, lightly
 * darkened so the table list is easy to read.
 */
import "./lobby-water.css";
import { useScreenMeasurements } from "./screen-measurements";

/**
 * The owner's picture (sharks above, the wooden SHARK CLUB sign underneath),
 * through Next's image resizer: ~70 KB on a phone instead of the 1.9 MB
 * original. standalone.css uses the same address.
 */
const LOBBY_PICTURE =
  "/_next/image?url=%2Fbanners%2FShark%2520Club%2520Beneath%2520Schooling%2520Fish.png&w=1080&q=75";

export function LobbyWater() {
  useScreenMeasurements("lobby");
  return (
    <>
      {/* A real image layer, like the front page's media, above the body canvas. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="lobby-water" src={LOBBY_PICTURE} alt="" aria-hidden="true" decoding="async" fetchPriority="high" />
      <div className="lw-shade" aria-hidden="true" />
    </>
  );
}
