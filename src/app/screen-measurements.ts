"use client";

import { useEffect } from "react";

type ScreenName = "home" | "lobby";
const reports: Partial<Record<ScreenName, ReturnType<typeof measureScreen>>> = {};

const round = (value: number) => Math.round(value * 100) / 100;

function bounds(selector: string) {
  const element = document.querySelector(selector);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return Object.fromEntries(
    ["top", "bottom", "left", "right", "width", "height"].map((key) => [
      key, round(rect[key as keyof DOMRect] as number),
    ]),
  );
}

/** Read layout only. No member data, network requests, or persistent storage. */
function measureScreen() {
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;width:0;left:0;top:0;box-sizing:content-box;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.append(probe);
  let safeArea: Record<string, number>;
  const heights: Record<string, number> = {};
  try {
    const style = getComputedStyle(probe);
    safeArea = {
      top: parseFloat(style.paddingTop), right: parseFloat(style.paddingRight),
      bottom: parseFloat(style.paddingBottom), left: parseFloat(style.paddingLeft),
    };
    probe.style.padding = "0";
    for (const unit of ["vh", "svh", "lvh", "dvh"]) {
      probe.style.height = `100${unit}`;
      heights[unit] = round(probe.getBoundingClientRect().height);
    }
  } finally {
    probe.remove();
  }
  const visual = window.visualViewport;
  const rootStyle = getComputedStyle(document.documentElement);
  const nav = navigator as Navigator & { standalone?: boolean };
  return {
    capturedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    standalone: nav.standalone === true || matchMedia("(display-mode: standalone)").matches,
    standaloneSignals: { navigator: nav.standalone ?? null, media: matchMedia("(display-mode: standalone)").matches },
    screen: { width: screen.width, height: screen.height, availableHeight: screen.availHeight, pixelRatio: devicePixelRatio },
    window: { width: innerWidth, height: innerHeight, outerHeight, scrollY: round(scrollY) },
    visualViewport: visual ? { width: round(visual.width), height: round(visual.height), offsetTop: round(visual.offsetTop), pageTop: round(visual.pageTop), scale: visual.scale } : null,
    safeArea, viewportHeights: heights,
    document: { clientHeight: document.documentElement.clientHeight, scrollHeight: document.documentElement.scrollHeight },
    layers: {
      html: bounds("html"), body: bounds("body"),
      home: bounds(".home-screen"), homePicture: bounds(".home-picture"),
      homeButton: bounds(".home-buttons a"), lobbyWater: bounds(".lobby-water"),
    },
    rootBackground: { image: rootStyle.backgroundImage, size: rootStyle.backgroundSize, position: rootStyle.backgroundPosition, attachment: rootStyle.backgroundAttachment },
    rootLayout: { height: rootStyle.height, minHeight: rootStyle.minHeight, overflow: rootStyle.overflow },
    bodyBackground: getComputedStyle(document.body).background,
    viewportMeta: document.querySelector('meta[name="viewport"]')?.getAttribute("content"),
    statusBar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute("content"),
  };
}

export function screenMeasurementReport() {
  return JSON.stringify({ version: "screen-check-1", current: measureScreen(), screens: reports }, null, 2);
}

/** Keep the latest home/lobby readings in this app session for Admin → Tools. */
export function useScreenMeasurements(name: ScreenName) {
  useEffect(() => {
    const capture = () => {
      if (location.pathname !== (name === "home" ? "/" : "/lobby")) return;
      reports[name] = measureScreen();
    };
    const frame = requestAnimationFrame(capture);
    const timers = [window.setTimeout(capture, 400), window.setTimeout(capture, 1500)];
    window.addEventListener("resize", capture);
    window.addEventListener("pageshow", capture);
    window.visualViewport?.addEventListener("resize", capture);
    document.addEventListener("loadedmetadata", capture, true);
    document.addEventListener("click", capture, true);
    return () => {
      cancelAnimationFrame(frame);
      timers.forEach(clearTimeout);
      window.removeEventListener("resize", capture);
      window.removeEventListener("pageshow", capture);
      window.visualViewport?.removeEventListener("resize", capture);
      document.removeEventListener("loadedmetadata", capture, true);
      document.removeEventListener("click", capture, true);
    };
  }, [name]);
}
