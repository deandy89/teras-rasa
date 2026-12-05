import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { PwaRegister } from "@/components/heritage/PwaRegister";

const editorialSerif = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-editorial",
  display: "swap",
});

const uiSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-ui",
  display: "swap",
});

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
    <html lang="id" className={`${editorialSerif.variable} ${uiSans.variable}`}>
      <body className="min-h-screen bg-[#F5EFE6] text-[#3B281E] antialiased selection:bg-[#B0894C]/25">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
