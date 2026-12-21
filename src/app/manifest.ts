import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SHELVES by GULP",
    short_name: "SHELVES",
    description: "Count it. Report it. Receive it.",
    start_url: "/",
    display: "standalone",
    background_color: "#e6e9e8",
    theme_color: "#e6e9e8",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
