import type { Metadata, Viewport } from "next";
import "./globals.css";
import { manifest, themeCss } from "@/core/loaders";

export const metadata: Metadata = {
  title: manifest.title,
  description: manifest.tagline,
};

export const viewport: Viewport = {
  themeColor: "#0b0e14",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <head>
        {/* evolving/theme.json 由来。値は HEX / px / 列挙にスキーマ検証済み */}
        <style>{themeCss()}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
