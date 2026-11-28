import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,

  // Decoder only: lets the in-browser stem engine use all CPU cores
  // (multi-threaded WebAssembly needs a "cross-origin isolated" page).
  // "credentialless" keeps images and other cross-site files working.
  async headers() {
    const isolation = [
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
    ];
    return [
      { source: "/projects/decoder", headers: isolation },
      // The engines' worker scripts need the same headers, or Chrome blocks them.
      { source: "/decoder-worker.js", headers: isolation },
      { source: "/midi-worker.js", headers: isolation },
    ];
  },
};

export default nextConfig;
