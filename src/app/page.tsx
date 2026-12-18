import { createMediaResolver } from "@/lib/media/resolve";
import type { Metadata } from "next";
import StoriaCalmLanding from "@/components/StoriaCalmLanding";

export const metadata: Metadata = {
  title: { absolute: "Loratone - Books That Sound Amazing" },
  openGraph: {
    title: "Loratone - Books That Sound Amazing",
    siteName: "Loratone",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Loratone - Books That Sound Amazing" }],
  },
  twitter: {
    title: "Loratone - Books That Sound Amazing",
  },
};

// ponytail: cover URLs copied from books.cover_url; fetch from DB if the shelf changes often
const COVER_BASE = "https://gbtohjbmchjgdfwwlhyy.supabase.co/storage/v1/object/public/storia-storage/";

const BOOKS = [
  { title: "Hat Trickster", meta: "New comic", cover: "/storia-landing/hat-trickster-cover.webp" },
  { title: "Super Soccer Shot", meta: "By Akintunde Pounds", cover: `${COVER_BASE}cover-images/ChatGPT%20Image%20Jun%2029,%202026,%2009_06_45%20PM.png` },
  { title: "Causeway Cruisin'", meta: "By Shivang Thakor", cover: `${COVER_BASE}cover-images/0.jpg` },
  { title: "The ABC's of Autism", meta: "By Grace McKendall-Thompson", cover: "https://m.media-amazon.com/images/I/51pFtp8j73L._SY522_.jpg" },
  { title: "Danny's Cat", meta: "Family favorite", cover: `${COVER_BASE}books/52/pages/4_1770427321560_4lk3az.png` },
  { title: "My Day at Granny's", meta: "Quick read", cover: `${COVER_BASE}books/54/pages/7_1770948115129_i16109.png` },
  { title: "The Tortoise and the Hare", meta: "Classic fable", cover: `${COVER_BASE}books/temp/1771377409285_lwg1au.png` },
  { title: "Bunny Brother", meta: "Playful story", cover: `${COVER_BASE}books/62/pages/1_1774402726595_w00ewy.webp` },
  { title: "Kumu's Sky", meta: "Adventure", cover: `${COVER_BASE}books/63/kumu-cover.png` },
  { title: "Sweet Potato Sweet Potato", meta: "By Cherelyn Poe", cover: `${COVER_BASE}books/64/pages/1_1773791841691_dnxfay.webp` },
];

export default function Home() {
  const media = createMediaResolver();
  const books = BOOKS.map((book) => ({ ...book, cover: media.url(book.cover) }));
  return <StoriaCalmLanding books={books} />;
}
