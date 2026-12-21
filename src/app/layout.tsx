import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });

export const metadata: Metadata = {
  title: { default: "SHELVES", template: "%s | SHELVES" },
  description: "Count it. Report it. Receive it. Inventory for hospitality teams, by GULP.",
  applicationName: "SHELVES",
  appleWebApp: { capable: true, title: "SHELVES", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#e6e9e8",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body className="min-h-dvh bg-steel text-ink">{children}</body>
    </html>
  );
}
