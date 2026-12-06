import { Suspense } from "react";
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { SiteHeader, SiteHeaderFallback } from "@/components/site-header";
import { ToastProvider } from "@/components/ui/toast";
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

const THEME_INIT_SCRIPT = `(function(){try{var s=localStorage.getItem('outreachos-theme');var d=s==='dark'||(!s&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(d){document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark';}else{document.documentElement.classList.remove('dark');document.documentElement.style.colorScheme='light';}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground">
        <ToastProvider>
          <Suspense fallback={<SiteHeaderFallback />}>
            <SiteHeader />
          </Suspense>
          {children}
        </ToastProvider>
      </body>
    </html>
  );
}
