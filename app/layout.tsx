import { Suspense } from "react";
import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { SiteHeader, SiteHeaderFallback } from "@/components/site-header";
import { ToastProvider } from "@/components/ui/toast";
import { isHostedDemo } from "@/lib/config";
import "./globals.css";

export const dynamic = "force-dynamic";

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
  const hostedDemo = isHostedDemo();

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
          {hostedDemo && (
            <div
              role="note"
              className="border-b border-border bg-muted/60 px-4 py-2 text-center text-xs text-muted-foreground sm:px-6"
            >
              Hosted demo: lightweight mode (no local AI model). Run locally for
              the full experience.
            </div>
          )}
          {children}
        </ToastProvider>
      </body>
    </html>
  );
}
