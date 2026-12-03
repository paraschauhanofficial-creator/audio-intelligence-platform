import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  poweredByHeader: false, // don't advertise the framework
  // never ship readable source to browsers (only minified bundles); keep this false
  productionBrowserSourceMaps: false,

  // Decoder + Vocal Surgeon (which runs the same stem engine on the reference
  // song): lets the in-browser stem engine use all CPU cores
  // (multi-threaded WebAssembly needs a "cross-origin isolated" page).
  // "credentialless" keeps images and other cross-site files working.
  async headers() {
    const isolation = [
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
    ];
    // Every page and API route: no framing (clickjacking), no MIME sniffing, no full URLs
    // leaked to other sites, HTTPS only once deployed, and only the microphone (Mix Doctor
    // Live) may be used — by this site only.
    const security = [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
      { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)" },
    ];
    return [
      { source: "/:path*", headers: security },
      { source: "/projects/decoder", headers: isolation },
      { source: "/projects/vocal-surgeon", headers: isolation },
      // The engines' worker scripts need the same headers, or Chrome blocks them.
      { source: "/decoder-worker.js", headers: isolation },
      { source: "/midi-worker.js", headers: isolation },
    ];
  },
};

export default nextConfig;
