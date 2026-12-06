import type { Metadata, Viewport } from "next";
import { DM_Sans, Figtree, Geist, Geist_Mono, Inter, Manrope, Plus_Jakarta_Sans } from "next/font/google";
import { THEMES } from "@/lib/types";
import { ServiceWorker } from "./ui/service-worker";
import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree" });
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", preload: false });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", preload: false });
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-jakarta", preload: false });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", preload: false });
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope", preload: false });
const dmSans = DM_Sans({ subsets: ["latin"], variable: "--font-dm-sans", preload: false });
const fonts = [figtree, geist, geistMono, jakarta, inter, manrope, dmSans].map((f) => f.variable).join(" ");

export const metadata: Metadata = {
  title: "Burrow",
  description: "Control Center for Dev and MiniDev",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/favicon.ico", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Burrow", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#0a0a0a", viewportFit: "cover" };

// Runs before paint so the stored theme applies with no flash.
const themeScript = `try{var t=localStorage.getItem("hc-theme")||"samehere";if(${JSON.stringify(THEMES)}.indexOf(t)<0)t="samehere";document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" data-theme="samehere" className={fonts} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh font-sans">
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
