import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { directionOf } from "@kyc/ui/language";
import { apiOrigin, preferences } from "@kyc/ui/server";
import { Providers } from "@/components/Providers";
import "./globals.css";

export const metadata: Metadata = { title: "KYC review", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function Layout({ children }: { children: ReactNode }): Promise<ReactNode> {
  const { language, chosen, theme } = await preferences();
  return (
    <html lang={language} dir={directionOf(language)} className={theme}>
      <body>
        <Providers origin={apiOrigin()} language={language} chosen={chosen} theme={theme}>{children}</Providers>
      </body>
    </html>
  );
}
