import { Suspense } from "react";
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { SiteHeader, SiteHeaderFallback } from "@/components/site-header";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "OutreachOS — Indian Startup Internship Outreach",
  description:
    "Evidence-linked cold outreach workbench for students seeking internships at Indian startups.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-background font-sans text-foreground">
        <Suspense fallback={<SiteHeaderFallback />}>
          <SiteHeader />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
