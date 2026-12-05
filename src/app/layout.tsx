import type { Metadata, Viewport } from "next";
import "@fontsource/cormorant-garamond/500.css";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/cormorant-garamond/700.css";
import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "./globals.css";
import { PwaRegister } from "@/components/heritage/PwaRegister";

export const metadata: Metadata = {
  title: "TERAS RASA — Warisan Nusantara",
  description:
    "Sistem Pengelolaan Kafe Terpadu (Self-Order QR, POS Kasir, KDS Dapur & Barista, Inventaris, serta Audit Keuangan QRIS)",
  manifest: "/manifest.json",
  icons: {
    icon: "/brand/icon.svg",
    apple: "/brand/teras-rasa-logo.jpg",
  },
};

export const viewport: Viewport = {
  themeColor: "#3B281E",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id">
      <body className="min-h-screen bg-[#F5EFE6] text-[#3B281E] antialiased selection:bg-[#B0894C]/25">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
