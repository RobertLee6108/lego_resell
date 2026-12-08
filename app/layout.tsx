import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "3D Box Studio - 사진 보정 & 직교투영 뷰어",
  description: "4점 원근 보정·색감 보정과 실시간 3D 직교투영 박스 뷰어",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" className={`${inter.variable} h-full`}>
      <body className="bg-[#0e0e11] text-zinc-100 h-screen w-screen overflow-hidden flex flex-col select-none antialiased">
        {children}
      </body>
    </html>
  );
}
