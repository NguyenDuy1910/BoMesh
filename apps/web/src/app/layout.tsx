import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";

import { core, DEFAULT_LANG, isLang, LANG_COOKIE, type Lang } from "@/i18n/messages";
import { appearanceBootScript } from "@/lib/theme-paint";

import { fontVariables } from "./fonts";
import { Providers } from "./providers";
import "./globals.css";

/** The device's language choice (`bomesh.lang`, written when the person switches); Vietnamese otherwise. */
async function requestLang(): Promise<Lang> {
  const value = (await cookies()).get(LANG_COOKIE)?.value;
  return isLang(value) ? value : DEFAULT_LANG;
}

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: { default: "BoMesh", template: "%s · BoMesh" },
    description: core[await requestLang()].meta.description,
    applicationName: "BoMesh",
    manifest: "/site.webmanifest",
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

/** The server renders the device's language, so the first paint is right and nothing translates the page afterwards. */
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const lang = await requestLang();
  return (
    // The boot script sets data-theme and the theme variables before hydration.
    <html lang={lang} data-theme="light" className={fontVariables} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: appearanceBootScript() }} />
      </head>
      <body>
        <Providers lang={lang}>{children}</Providers>
      </body>
    </html>
  );
}
