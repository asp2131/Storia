"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Instagram, Linkedin } from "lucide-react";

const WEB_APP_URL = "https://app.loratone.com/#/intro";
// ?src=footer pairs with ?src=feel on the landing try-it block so reader opens can be compared.
const FOOTER_TRY_URL = "https://app.loratone.com/?src=footer#/intro";
const APP_ICON = "/storia-landing/loratone-app-icon-512.png";

const STUDIO_URL = "/admin/login";

const NAV_LINKS = [
  { href: "/#how", label: "How it works" },
  { href: "/#faq", label: "Creator FAQ" },
  { href: "/about", label: "About us" },
  { href: "/about#start", label: "For schools & SLPs" },
];

const SOCIAL_LINKS = [
  { href: "https://www.instagram.com/loratone.app/", label: "Instagram", Icon: Instagram },
  { href: "https://www.linkedin.com/company/loratone-literacy/", label: "LinkedIn", Icon: Linkedin },
];

export function SiteNav({ solid = false }: { solid?: boolean }) {
  // ponytail: native <dialog> + showModal() gives Esc-to-close and inerts the page behind it
  const menuRef = useRef<HTMLDialogElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => menuRef.current?.close();

  return (
    <nav className={solid ? "storia-nav scrolled" : "storia-nav"}>
      <Link href="/" className="wordmark">
        <span className="dot">
          <Image src={APP_ICON} alt="" width={38} height={38} />
        </span>
        <span>loratone</span>
      </Link>
      <div className="links">
        {NAV_LINKS.map((link) => (
          <Link key={link.href} href={link.href}>
            {link.label}
          </Link>
        ))}
      </div>
      <div className="nav-right">
        {SOCIAL_LINKS.map(({ href, label, Icon }) => (
          <a
            key={href}
            className="nav-social"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Loratone on ${label}`}
          >
            <Icon size={18} aria-hidden="true" />
          </a>
        ))}
        <Link href="/whats-new" className="nav-news">
          <span className="nav-news-dot" aria-hidden="true" />
          What&apos;s new
        </Link>
        <a className="cta" href={STUDIO_URL}>
          Start creating
        </a>
        <button
          type="button"
          className="nav-menu-btn"
          aria-label="Menu"
          aria-expanded={menuOpen}
          aria-controls="site-menu"
          onClick={() => {
            menuRef.current?.showModal();
            setMenuOpen(true);
          }}
        >
          <span aria-hidden="true" />
        </button>
      </div>

      <dialog
        id="site-menu"
        ref={menuRef}
        className="nav-sheet"
        aria-label="Site menu"
        onClose={() => setMenuOpen(false)}
      >
        <button type="button" className="nav-sheet-close" aria-label="Close menu" onClick={closeMenu}>
          ×
        </button>
        <ul>
          {NAV_LINKS.map((link) => (
            <li key={link.href}>
              <Link href={link.href} onClick={closeMenu}>
                {link.label}
              </Link>
            </li>
          ))}
          <li>
            <Link href="/whats-new" onClick={closeMenu}>
              What&apos;s new
            </Link>
          </li>
          <li>
            <a href={STUDIO_URL} onClick={closeMenu}>
              Start creating
            </a>
          </li>
          <li>
            <a href={WEB_APP_URL} target="_blank" rel="noopener noreferrer" onClick={closeMenu}>
              Read stories
            </a>
          </li>
          {SOCIAL_LINKS.map(({ href, label }) => (
            <li key={href}>
              <a href={href} target="_blank" rel="noopener noreferrer" onClick={closeMenu}>
                {label}
              </a>
            </li>
          ))}
        </ul>
      </dialog>
    </nav>
  );
}

export function SiteFooter() {
  return (
    <footer className="storia-footer">
      <div className="footer-inner">
        <span className="footer-brand">
          <Image className="footer-icon" src={APP_ICON} alt="" width={24} height={24} />
          © 2026 Krish Sounds LLC · Made in New Orleans
        </span>
        <div className="footer-links">
          <Link href="/about">About us</Link>
          <Link href="/whats-new">What&apos;s new</Link>
          <Link href="/privacy-policy">Privacy</Link>
          <a href="mailto:hello@loratone.kids">Contact</a>
          <a href={FOOTER_TRY_URL} target="_blank" rel="noopener noreferrer">Try it now!</a>
        </div>
      </div>
    </footer>
  );
}
