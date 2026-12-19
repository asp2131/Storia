import type { Metadata } from "next";
import StoriaCalmLanding from "@/components/StoriaCalmLanding";
import { shelfBooks } from "@/lib/landing/shelf";

export const metadata: Metadata = {
  title: { absolute: "About Loratone - Books That Sound Amazing" },
  openGraph: {
    title: "About Loratone - Books That Sound Amazing",
    siteName: "Loratone",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Loratone - Books That Sound Amazing" }],
  },
  twitter: {
    title: "About Loratone - Books That Sound Amazing",
  },
};

export default function About() {
  return <StoriaCalmLanding books={shelfBooks()} variant="about" />;
}
