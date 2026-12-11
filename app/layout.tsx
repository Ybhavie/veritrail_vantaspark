import type { Metadata, Viewport } from "next";
import { Poppins, Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import Background from "@/components/ui/Background";
import CursorGlow from "@/components/ui/CursorGlow";
import CardSpotlight from "@/components/ui/CardSpotlight";

const poppins = Poppins({ variable: "--font-poppins", subsets: ["latin"], weight: ["600", "700", "800"] });
const jakarta = Plus_Jakarta_Sans({ variable: "--font-jakarta", subsets: ["latin"] });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: { default: "VeriTrail | Every specimen, every handoff, verified", template: "%s" },
  description:
    "VeriTrail follows each diagnostic specimen from a village health centre to the laboratory, with both sides confirming every handoff.",
  applicationName: "VeriTrail",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: "#150f29",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${poppins.variable} ${jakarta.variable} ${jetbrains.variable} antialiased`}>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-base"
        >
          Skip to content
        </a>
        <Background />
        <CursorGlow />
        <CardSpotlight />
        <div className="relative z-10 flex min-h-dvh flex-col">{children}</div>
      </body>
    </html>
  );
}
