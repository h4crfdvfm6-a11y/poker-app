import type { Metadata, Viewport } from "next";
import { Cinzel, Fraunces, Manrope, Roboto_Condensed } from "next/font/google";
import "./chip-sign.css";
import "./globals.css";
import "./standalone.css";
import { FELT_INIT_SCRIPT } from "@/lib/felt";

const display = Fraunces({
  variable: "--font-display",
  subsets: ["latin"],
});

/** Matches the Card Sharks / Shark Club logo lettering (classic Roman capitals). */
const logo = Cinzel({
  variable: "--font-logo",
  subsets: ["latin"],
  weight: ["700", "900"],
});

/** Playing-card ranks (tall bold letters like GG Poker's cards). */
const cardFont = Roboto_Condensed({
  variable: "--font-card",
  subsets: ["latin"],
  weight: ["700"],
});

const body = Manrope({
  variable: "--font-body",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Shark Club – Poker Simulator",
  description:
    "Private club poker with friends — Texas Hold'em and Omaha, free club chips.",
  icons: {
    // the owner's app icon (512×512, uploaded to public/banners)
    icon: "/banners/app-icon.png",
    apple: "/banners/app-icon.png",
  },
  // Omit the deprecated status-bar-style tag entirely. Next's appleWebApp
  // resolver inserts "default" even when statusBarStyle is left out, so emit
  // only the capability and title tags instead. The manifest still controls
  // standalone installation; existing icons and app identity stay the same.
  other: {
    "mobile-web-app-capable": "yes",
    "apple-mobile-web-app-capable": "yes",
    "apple-mobile-web-app-title": "Shark Club",
  },
};

export const viewport: Viewport = {
  themeColor: "#08143a",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* the player's chosen table felt, set before the page paints */}
        <script dangerouslySetInnerHTML={{ __html: FELT_INIT_SCRIPT }} />
      </head>
      <body className={`${display.variable} ${logo.variable} ${body.variable} ${cardFont.variable} antialiased`}>
        {children}
      </body>
    </html>
  );
}
