import type { Metadata, Viewport } from "next";
import { USER_SCOPE_SCRIPT } from "@/lib/userScope";
import { Space_Grotesk, Manrope } from "next/font/google";
import "./globals.css";
import SessionWatch from "@/components/admin/SessionWatch";

const headingFont = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-heading",
});

const bodyFont = Manrope({
  subsets: ["latin"],
  variable: "--font-body",
});

export const metadata: Metadata = {
  title: "Nokashi Studios",
  description: "AI Powered Mixing, Mastering, and Audio Production Platform",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Nokashi",
  },
};

export const viewport: Viewport = {
  themeColor: "#0a1c1f",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* One address for the app (127.0.0.1 → localhost) so every page shares one set of
            working copies on this device; then apply the saved theme before the first paint.
            iPhone: mark the page's sound as "playback" so the DAW, players and Mix Doctor are
            heard even with the ring/silent switch on silent (Safari 16.4+; ignored elsewhere). */}
        {/* a different account than last time on this browser → clear what the last one saved (fresh start) */}
        <script dangerouslySetInnerHTML={{ __html: USER_SCOPE_SCRIPT }} />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{if(location.hostname==="127.0.0.1"&&!/[?&]link=1/.test(location.search))location.replace(location.href.replace("//127.0.0.1","//localhost"))}catch(e){}try{if(localStorage.getItem("nokashi-theme")==="light")document.documentElement.classList.add("theme-light")}catch(e){}try{if(navigator.audioSession)navigator.audioSession.type="playback"}catch(e){}`,
          }}
        />
      </head>
      <body
        suppressHydrationWarning
        className={`${headingFont.variable} ${bodyFont.variable} antialiased`}
      >
        {children}
        {/* signed-in heartbeat (who's online) + admin pop-ups; renders nothing for other users */}
        <SessionWatch />
      </body>
    </html>
  );
}