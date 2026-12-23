import type { Metadata, Viewport } from "next";

import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

import { DemoBootstrap } from "@/components/demo/DemoBootstrap";
import { ToastProvider } from "@/components/ui/toast";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_DEMO_URL || "https://demo.beacon.example.com",
  ),
  title: {
    default: "Beacon — Interactive Demo",
    template: "%s — Beacon Demo",
  },
  description:
    "Explore a fully fabricated, browser-only simulation of the Beacon device locator console. No backend, no personal data, resets on refresh.",
  applicationName: "Beacon Demo",
  robots: { index: false, follow: false },
  openGraph: {
    type: "website",
    siteName: "Beacon Demo",
    title: "Beacon — Interactive Demo",
    description:
      "Browser-only interactive simulation of Beacon with fabricated telemetry and zero backend.",
    images: [{ url: "/brand/og.png", width: 1200, height: 630 }],
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
      { url: "/brand/favicon-32.png", type: "image/png", sizes: "32x32" },
      { url: "/brand/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180" }],
    shortcut: ["/favicon.ico"],
  },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f3ee" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0b0d" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html data-theme="dark" lang="en">
      <body>
        <DemoBootstrap />
        <a
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:shadow-lg"
          href="#main"
        >
          Skip to content
        </a>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
