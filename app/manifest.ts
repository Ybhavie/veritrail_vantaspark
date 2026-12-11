import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "VeriTrail",
    short_name: "VeriTrail",
    description: "Follow every diagnostic specimen from health centre to laboratory, with both sides confirming each handoff.",
    start_url: "/",
    display: "standalone",
    background_color: "#150f29",
    theme_color: "#150f29",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
