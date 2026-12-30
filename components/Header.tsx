"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, GraduationCap, Menu, X, Sparkles } from "lucide-react";

interface NavLink {
  href: string;
  label: string;
  badge?: string;
}

const TOOLS: NavLink[] = [
  { href: "/all-in-one", label: "All-in-One", badge: "NEW" },
  { href: "/paraphraser", label: "Paraphraser" },
  { href: "/humanizer", label: "Humanizer" },
  { href: "/sop-writer", label: "SOP Writer" },
  { href: "/ai-checker", label: "AI Checker" },
  { href: "/similarity-checker", label: "Similarity" },
  { href: "/grammar-checker", label: "Grammar" },
  { href: "/summarizer", label: "Summarizer", badge: "NEW" },
  { href: "/citation-generator", label: "Citations" },
  { href: "/plagiarism-checker", label: "Plagiarism Report", badge: "NEW" },
  { href: "/proofreader", label: "Proofreader", badge: "NEW" },
  { href: "/self-plagiarism-checker", label: "Self-Plagiarism" },
];

const PAGES: NavLink[] = [
  { href: "/guides", label: "Guides" },
  { href: "/faq", label: "FAQ" },
  { href: "/about", label: "About" },
  { href: "/contact", label: "Contact" },
];

/**
 * Desktop shows only the main tools in the bar; the rest live in a
 * "More" menu. 13 links + a CTA in one row wrapped and crowded the
 * header (health-check finding, 26-27 Dec 2026).
 */
const PRIMARY: NavLink[] = [
  TOOLS[0], // All-in-One
  TOOLS[1], // Paraphraser
  TOOLS[6], // Grammar
  TOOLS[3], // SOP Writer
  TOOLS[4], // AI Checker
];
const MORE_TOOLS: NavLink[] = TOOLS.filter((t) => !PRIMARY.includes(t));

export default function Header() {
  const [open, setOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(href + "/");
  const moreActive = [...MORE_TOOLS, ...PAGES].some((l) => isActive(l.href));

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  const linkClass = (href: string) =>
    `inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium transition-colors duration-200 ${
      isActive(href)
        ? "bg-[#eef1f6] text-[#1c2b4a]"
        : "text-slate-600 hover:bg-[#f3ecd7] hover:text-[#1c2b4a]"
    }`;

  const badge = (l: NavLink) =>
    l.badge ? (
      <span className="rounded-full bg-[#fdecea] px-1.5 py-px text-[10px] font-bold tracking-wide text-[#b42318]">
        {l.badge}
      </span>
    ) : null;

  return (
    <header className="sticky top-0 z-50 border-b-2 border-[#1c2b4a] bg-[#fffdf6]">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <Link
          href="/"
          className="group flex shrink-0 items-center gap-2.5"
          onClick={() => setOpen(false)}
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-[#1c2b4a] text-white transition-transform duration-300 group-hover:scale-105">
            <GraduationCap className="h-5 w-5" />
          </span>
          <span className="leading-none">
            <span className="block font-serif text-[17px] font-bold tracking-tight whitespace-nowrap text-[#1c2b4a]">
              Assignment Helper
            </span>
            <span className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-[#b42318]">
              <Sparkles className="h-3 w-3" /> Free for students
            </span>
          </span>
        </Link>

        <nav className="hidden items-center gap-0.5 lg:flex" aria-label="Main">
          {PRIMARY.map((l) => (
            <Link key={l.href} href={l.href} className={linkClass(l.href)}>
              {l.label}
              {badge(l)}
            </Link>
          ))}

          <div className="relative" ref={moreRef}>
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              aria-haspopup="true"
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium transition-colors duration-200 ${
                moreActive || moreOpen
                  ? "bg-[#eef1f6] text-[#1c2b4a]"
                  : "text-slate-600 hover:bg-[#f3ecd7] hover:text-[#1c2b4a]"
              }`}
            >
              More
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-200 ${moreOpen ? "rotate-180" : ""}`}
              />
            </button>
            <AnimatePresence>
              {moreOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.15, ease: "easeOut" }}
                  className="absolute right-0 top-full z-50 mt-2 w-60 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl"
                >
                  <p className="px-3 pt-1.5 pb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                    More tools
                  </p>
                  {MORE_TOOLS.map((l) => (
                    <Link
                      key={l.href}
                      href={l.href}
                      onClick={() => setMoreOpen(false)}
                      className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium ${
                        isActive(l.href)
                          ? "bg-[#eef1f6] text-[#1c2b4a]"
                          : "text-slate-700 hover:bg-[#f3ecd7]"
                      }`}
                    >
                      {l.label}
                      {badge(l)}
                    </Link>
                  ))}
                  <p className="mt-1 border-t border-slate-100 px-3 pt-2.5 pb-1 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                    Pages
                  </p>
                  <div className="grid grid-cols-2">
                    {PAGES.map((l) => (
                      <Link
                        key={l.href}
                        href={l.href}
                        onClick={() => setMoreOpen(false)}
                        className={`rounded-xl px-3 py-2 text-sm font-medium ${
                          isActive(l.href)
                            ? "bg-[#eef1f6] text-[#1c2b4a]"
                            : "text-slate-700 hover:bg-[#f3ecd7]"
                        }`}
                      >
                        {l.label}
                      </Link>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <Link
            href="/paraphraser"
            className="ml-2 shrink-0 rounded-md bg-[#1c2b4a] px-4 py-2 text-sm font-semibold whitespace-nowrap text-white shadow-sm transition-all duration-200 hover:bg-[#16233d] active:scale-95"
          >
            Start writing free
          </Link>
        </nav>

        <button
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-700 transition-colors hover:bg-slate-100 lg:hidden"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      <AnimatePresence>
        {open && (
          <motion.nav
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            className="overflow-hidden border-t border-slate-200/70 bg-white lg:hidden"
            aria-label="Mobile"
          >
            <div className="max-h-[calc(100dvh-4rem)] overflow-y-auto px-4 py-4">
              <p className="px-1 pb-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                Tools
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {TOOLS.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    onClick={() => setOpen(false)}
                    className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium ${
                      isActive(l.href)
                        ? "bg-[#eef1f6] text-[#1c2b4a]"
                        : "text-slate-700 hover:bg-[#f3ecd7]"
                    }`}
                  >
                    {l.label}
                    {badge(l)}
                  </Link>
                ))}
              </div>
              <p className="px-1 pt-4 pb-2 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                Pages
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {PAGES.map((l) => (
                  <Link
                    key={l.href}
                    href={l.href}
                    onClick={() => setOpen(false)}
                    className={`rounded-xl px-3 py-2.5 text-sm font-medium ${
                      isActive(l.href)
                        ? "bg-[#eef1f6] text-[#1c2b4a]"
                        : "text-slate-700 hover:bg-[#f3ecd7]"
                    }`}
                  >
                    {l.label}
                  </Link>
                ))}
              </div>
              <Link
                href="/paraphraser"
                onClick={() => setOpen(false)}
                className="mt-4 block rounded-md bg-[#1c2b4a] px-4 py-3 text-center text-sm font-semibold text-white shadow-sm"
              >
                Start writing free
              </Link>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
