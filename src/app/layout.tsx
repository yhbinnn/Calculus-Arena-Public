import type { Metadata } from "next";
import localFont from "next/font/local";

const geist = localFont({
  src: "./fonts/geist-latin.woff2",
  variable: "--font-geist",
  display: "swap",
  weight: "100 900",
});
import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import "katex/dist/katex.min.css";
import "./globals.css";
import "./premium.css";

export const metadata: Metadata = {
  title: {
    default: "Calculus Arena",
    template: "%s | Calculus Arena",
  },
  description: "Private competitive calculus.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={geist.variable} data-scroll-behavior="smooth">
      <body>
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        <SiteHeader />
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
