import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Reelcut — Short-form Video Editor",
  description:
    "Browser-native UGC video editor for TikTok, Reels and Shorts. WebCodecs powered.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased overflow-hidden">{children}</body>
    </html>
  );
}
