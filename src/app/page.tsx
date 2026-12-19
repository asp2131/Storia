import { shelfBooks } from "@/lib/landing/shelf";
import type { Metadata } from "next";
import StoriaCalmLanding from "@/components/StoriaCalmLanding";

const DESCRIPTION =
  "Give your comic, manga, or picture book narration, music, and sound effects on every page. Publish free in Loratone Studio.";

export const metadata: Metadata = {
  title: { absolute: "Loratone - Your Comic, With a Soundtrack" },
  description: DESCRIPTION,
  openGraph: {
    title: "Loratone - Your Comic, With a Soundtrack",
    description: DESCRIPTION,
    siteName: "Loratone",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Loratone - Books That Sound Amazing" }],
  },
  twitter: {
    title: "Loratone - Your Comic, With a Soundtrack",
    description: DESCRIPTION,
  },
};

export default function Home() {
  return <StoriaCalmLanding books={shelfBooks()} variant="creators" />;
}
