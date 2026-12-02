"use client";
import Link from "next/link";

// Disable all prerendering for admin pages
export const dynamic = 'force-dynamic';
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { createBookDraft } from "@/app/admin/actions";
import { useTransition } from "react";

// Admins run the library; authors see only their own shelf.
const STUDIO_ROLES = ["admin", "author"];

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session, isPending } = useSession();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isPendingCreation, startTransition] = useTransition();

  useEffect(() => {
    if (isPending) return;
    if (!session) {
      router.push("/admin/login");
    } else if (!STUDIO_ROLES.includes(session.user.role)) {
      router.push("/admin/login?error=forbidden");
    }
  }, [session, isPending, router]);

  if (isPending || !session || !STUDIO_ROLES.includes(session.user.role)) {
    return (
      <div className="min-h-screen bg-[var(--studio-paper)] flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-2 border-[var(--studio-coral)] border-t-transparent rounded-full" />
      </div>
    );
  }

  const user = session.user;
  const isAdmin = user.role === "admin";

  const handleSignOut = async () => {
    await authClient.signOut();
    router.push("/");
  };

  const tabs: {
    name: string;
    href?: string;
    action?: boolean;
    icon: React.ReactNode;
  }[] = [
    {
      name: "Dashboard",
      href: "/admin",
      icon: (
        <svg
          className="w-5 h-5"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
          />
        </svg>
      ),
    },
    {
      name: "Books",
      href: "/admin/books",
      icon: (
        <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
          <path d="M9 4.804A7.968 7.968 0 005.5 4c-1.255 0-2.443.29-3.5.804v10A7.969 7.969 0 015.5 14c1.669 0 3.218.51 4.5 1.385A7.962 7.962 0 0114.5 14c1.255 0 2.443.29 3.5.804v-10A7.968 7.968 0 0014.5 4c-1.255 0-2.443.29-3.5.804V12a1 1 0 11-2 0V4.804z" />
        </svg>
      ),
    },
    ...(isAdmin
      ? [
    {
      name: "Soundscapes",
      href: "/admin/soundscapes",
      icon: (
        <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
          <path
            fillRule="evenodd"
            d="M9.383 3.076A1 1 0 0110 4v12a1 1 0 01-1.707.707L4.586 13H2a1 1 0 01-1-1V8a1 1 0 011-1h2.586l3.707-3.707a1 1 0 011.09-.217zM14.657 2.929a1 1 0 011.414 0A9.972 9.972 0 0119 10a9.972 9.972 0 01-2.929 7.071 1 1 0 01-1.414-1.414A7.971 7.971 0 0017 10c0-2.21-.894-4.208-2.343-5.657a1 1 0 010-1.414zm-2.829 2.828a1 1 0 011.415 0A5.983 5.983 0 0115 10a5.984 5.984 0 01-1.757 4.243 1 1 0 01-1.415-1.415A3.984 3.983 0 0013 10a3.983 3.983 0 00-1.172-2.828 1 1 0 010-1.415z"
            clipRule="evenodd"
          />
        </svg>
      ),
    },
    {
      name: "Reports",
      href: "/admin/reports",
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 002 2h2a2 2 0 002-2z"
          />
        </svg>
      ),
    },
    {
      name: "Creators",
      href: "/admin/authors",
      icon: (
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"
          />
        </svg>
      ),
    },
        ]
      : []),
    {
      name: "Create Book",
      action: true,
      icon: (
        <svg
          className="w-5 h-5"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            d="M12 4v16m8-8H4"
          />
        </svg>
      ),
    },
  ];

  const handleCreateBook = () => {
    startTransition(async () => {
      await createBookDraft();
    });
  };

  const SidebarContent = () => (
    <>
      {/* Wordmark */}
      <div className="flex flex-col gap-0.5 mb-8">
        <span className="font-serif text-[22px] font-semibold tracking-[-0.015em] text-[var(--studio-ink)]">
          Loratone
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--studio-coral-deep)]">
          Studio
        </span>
      </div>

      {/* Navigation */}
      <nav className="flex flex-col gap-1 flex-1">
        {tabs.map((tab) => {
          if (tab.action) {
            return (
              <button
                key={tab.name}
                onClick={handleCreateBook}
                disabled={isPendingCreation}
                className="flex items-center gap-3 py-3 border-b border-[var(--studio-rule)] text-[11px] font-semibold uppercase tracking-[0.11em] text-[var(--studio-ink-2)] hover:text-[var(--studio-ink)] transition-colors w-full text-left disabled:opacity-50"
              >
                {isPendingCreation ? (
                  <div className="w-5 h-5 flex items-center justify-center">
                    <div className="w-4 h-4 border-2 border-[var(--studio-coral)] border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : tab.icon}
                <span className="flex-1">{tab.name}</span>
              </button>
            );
          }
          
          const isActive = pathname === tab.href;
          return (
            <Link
              key={tab.name}
              href={tab.href!}
              onClick={() => setMobileMenuOpen(false)}
              className={`flex items-center gap-3 py-3 border-b border-[var(--studio-rule)] text-[11px] uppercase tracking-[0.11em] transition-colors ${
                isActive
                  ? "font-bold text-[var(--studio-ink)] [&_svg]:text-[var(--studio-coral-deep)]"
                  : "font-semibold text-[var(--studio-ink-2)] hover:text-[var(--studio-ink)]"
              }`}
            >
              {tab.icon}
              <span className="flex-1">{tab.name}</span>
            </Link>
          );
        })}

        <Link
          href="/library"
          className="flex items-center gap-3 py-3 text-[11px] font-semibold uppercase tracking-[0.11em] text-[var(--studio-ink-2)] hover:text-[var(--studio-ink)] transition-colors mt-auto"
        >
          <svg
            className="w-5 h-5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
            />
          </svg>
          <span className="flex-1">Back to Library</span>
        </Link>
      </nav>

      {/* Account + sign out */}
      <div className="mt-6 pt-4 border-t border-[var(--studio-rule)] flex flex-col gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center justify-center size-[30px] shrink-0 rounded-full bg-[var(--studio-coral-wash)] text-[var(--studio-coral-darker)] font-serif text-[13px] font-semibold">
            {user.email?.charAt(0).toUpperCase()}
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-xs font-semibold leading-tight text-[var(--studio-ink)] truncate">
              {user.email?.split("@")[0]}
            </span>
            <span className="text-[11px] leading-tight text-[var(--studio-ink-muted)] truncate">
              {isAdmin ? "Editor" : "Creator"}
            </span>
          </div>
        </div>
        <button
          onClick={handleSignOut}
          className="flex w-full cursor-pointer items-center justify-center rounded-md h-10 px-4 bg-[var(--studio-coral)] text-[var(--studio-on-coral)] text-[11px] font-bold uppercase tracking-[0.12em] hover:brightness-95 transition"
        >
          Log out
        </button>
      </div>
    </>
  );

  return (
    <div className="flex h-screen bg-[var(--studio-paper)] text-[var(--studio-ink)] overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex flex-col w-[244px] bg-[var(--studio-rail)] border-r border-[var(--studio-rule)] px-[22px] py-7 shrink-0 h-full overflow-y-auto">
        <SidebarContent />
      </aside>

      {/* Mobile Header & Overlay */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-50 bg-[var(--studio-rail)] border-b border-[var(--studio-rule)] px-4 py-3 flex items-center justify-between">
        <Link href="/admin" className="text-lg font-semibold font-serif tracking-tight text-[var(--studio-ink)]">
          {isAdmin ? "Loratone Admin" : "Loratone Studio"}
        </Link>
        <button
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="text-[var(--studio-ink-2)] p-2 hover:text-[var(--studio-ink)]"
        >
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            {mobileMenuOpen ? (
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            ) : (
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h16" />
            )}
          </svg>
        </button>
      </div>

      {/* Mobile Menu Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-40 bg-[var(--studio-rail)] pt-16 px-6 pb-6 flex flex-col">
          <SidebarContent />
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-auto md:px-10 md:py-[34px] pt-20 p-4 bg-[var(--studio-paper)]">
        {children}
      </main>
    </div>
  );
}