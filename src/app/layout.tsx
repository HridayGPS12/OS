import type { Metadata } from "next";
import type { Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Student OS — One platform. Every student’s academic life.",
  description: "A calm academic workspace to plan your study, focus, and learn with AI.",
  applicationName: "Student OS",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Student OS", statusBarStyle: "black-translucent" },
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0c0e15",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return <html lang="en"><body>{children}</body></html>;
}
