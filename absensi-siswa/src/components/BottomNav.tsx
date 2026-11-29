"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Home, ClipboardCheck, User, LogOut, Loader2, Users, Settings, GraduationCap, Briefcase, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/helpers";
import { useNavigationTransition } from "@/contexts/NavigationContext";

interface BottomNavProps {
  onLogout: () => void;
}

type BottomNavItemLink = {
  type: "link";
  href: string;
  label: string;
  icon: LucideIcon;
  roles: string[];
  waliOnly: boolean;
};

type BottomNavItemPopup = {
  type: "popup";
  label: string;
  icon: LucideIcon;
  roles: string[];
  waliOnly: boolean;
  items: { href: string; label: string; icon: LucideIcon }[];
};

type BottomNavItem = BottomNavItemLink | BottomNavItemPopup;

const bottomNavItems: BottomNavItem[] = [
  { type: "link", href: "/dashboard", label: "Beranda", icon: Home, roles: ["admin", "guru"], waliOnly: false },
  { type: "popup", label: "Data", icon: Users, roles: ["admin"], waliOnly: false, items: [
    { href: "/admin/students", label: "Siswa", icon: Users },
    { href: "/admin/teachers", label: "Guru", icon: GraduationCap },
  ]},
  { type: "link", href: "/guru/presensi?tab=harian", label: "Presensi", icon: ClipboardCheck, roles: ["guru"], waliOnly: false },
  { type: "link", href: "/siswa/presensi", label: "Presensi", icon: ClipboardCheck, roles: ["siswa"], waliOnly: false },
  { type: "link", href: "/admin/settings", label: "Pengaturan", icon: Settings, roles: ["admin"], waliOnly: false },
  { type: "link", href: "/guru/profil", label: "Profil", icon: User, roles: ["guru"], waliOnly: false },
  { type: "link", href: "/tenaga-kependidikan/presensi", label: "Presensi", icon: ClipboardCheck, roles: ["tenaga_kependidikan"], waliOnly: false },
  { type: "link", href: "/tenaga-kependidikan/pkl", label: "PKL", icon: Briefcase, roles: ["tenaga_kependidikan"], waliOnly: false },
  { type: "link", href: "/tenaga-kependidikan/profil", label: "Profil", icon: User, roles: ["tenaga_kependidikan"], waliOnly: false },
  { type: "link", href: "/siswa/profil", label: "Profil", icon: User, roles: ["siswa"], waliOnly: false },
];

export default function BottomNav({ onLogout, userRole, isWaliKelas }: BottomNavProps & { userRole: string; isWaliKelas: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const [activePopup, setActivePopup] = useState<string | null>(null);
  const { pendingHref, isLoggingOut, beginNavigation: beginShellNavigation } = useNavigationTransition();

  const filtered = bottomNavItems.filter((item) => {
    if (!item.roles) return true;
    if (!item.roles.includes(userRole)) return false;
    if (item.waliOnly && userRole === "guru" && !isWaliKelas) return false;
    return true;
  });

  function isActive(href: string) {
    const base = href.split("?")[0];
    if (base === "/admin/settings" && pathname.startsWith("/admin/pengaturan-presensi-mapel")) {
      return true;
    }
    if (base === "/guru/presensi" && pathname.startsWith("/guru/rekap")) return true;
    return pathname === base || (base !== "/dashboard" && pathname.startsWith(base));
  }

  function isPending(href: string) {
    if (!pendingHref) return false;
    if (href === "/admin/settings" && pendingHref.startsWith("/admin/pengaturan-presensi-mapel")) return true;
    return href.split("?")[0] === pendingHref.split("?")[0];
  }

  function isSelected(href: string) {
    const base = href.split("?")[0];
    if (base === "/admin/settings" && pathname.startsWith("/admin/pengaturan-presensi-mapel")) {
      return true;
    }
    return pendingHref ? isPending(href) : isActive(href);
  }

  function isPopupActive(items: { href: string }[]) {
    if (items.some((item) => item.href === "/admin/students") && (pathname.startsWith("/admin/presensi-siswa") || pathname.startsWith("/admin/presensi-guru"))) {
      return true;
    }
    return items.some((item) => isActive(item.href));
  }

  function beginNavigation(href: string) {
    setActivePopup(null);
    beginShellNavigation(href);
    router.prefetch(href);
  }

  function navigateTo(href: string) {
    beginNavigation(href);
    router.push(href);
  }

  function prepareNavigation(href: string) {
    beginNavigation(href);
  }

  useEffect(() => {
    filtered.forEach((item) => {
      if (item.type === "link") router.prefetch(item.href);
      else item.items.forEach((sub) => router.prefetch(sub.href));
    });
  }, [router, userRole, isWaliKelas]);

  return (
    <>
      {/* Popup Overlay */}
      {activePopup && (
        <div
          className="fixed inset-0 bg-black/30 z-40"
          onClick={() => setActivePopup(null)}
        />
      )}

      <nav className="md:hidden fixed left-3 right-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-50 bottom-nav px-2">
        <div className="flex items-center justify-around py-2 relative">
          {filtered.map((item) => {
            if (item.type === "link") {
              const Icon = item.icon;
              const active = isSelected(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onPointerDown={() => prepareNavigation(item.href)}
                  onMouseEnter={() => router.prefetch(item.href)}
                  onClick={(event) => {
                    event.preventDefault();
                    navigateTo(item.href);
                  }}
                  className={cn(
                    "flex flex-col items-center gap-1 px-3 py-2 rounded-2xl min-w-[64px] clay-transition",
                    active
                      ? "bg-white/15 text-white"
                      : "text-white/80 hover:text-white"
                  )}
                >
                  <div
                    className={cn(
                      "p-2 rounded-xl clay-transition",
                      active
                        ? "bg-white text-primary shadow-[0_4px_12px_rgba(255,255,255,0.35)]"
                        : "bg-white/15 text-white"
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <span className="text-[10px] font-bold">{item.label}</span>
                </Link>
              );
            }

            if (item.type === "popup") {
              const Icon = item.icon;
              const isOpen = activePopup === item.label;
              const active = pendingHref
                ? item.items.some((sub) => isPending(sub.href)) || (item.items.some((sub) => sub.href === "/admin/students") && (pendingHref.startsWith("/admin/presensi-siswa") || pendingHref.startsWith("/admin/presensi-guru")))
                : isPopupActive(item.items);
              return (
                <div key={item.label} className="relative flex flex-col items-center">
                  <button
                    onClick={() => setActivePopup(isOpen ? null : item.label)}
                    className={cn(
                      "flex flex-col items-center gap-1 px-3 py-2 rounded-2xl min-w-[64px] clay-transition",
                      active || isOpen
                        ? "bg-white/15 text-white"
                        : "text-white/80 hover:text-white"
                    )}
                  >
                    <div
                      className={cn(
                        "p-2 rounded-xl clay-transition",
                        active || isOpen
                          ? "bg-white text-primary shadow-[0_4px_12px_rgba(255,255,255,0.35)]"
                          : "bg-white/15 text-white"
                      )}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="text-[10px] font-bold">{item.label}</span>
                  </button>

                  {/* Popup */}
                  {isOpen && (
                    <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 clay-card rounded-2xl p-2 shadow-xl z-50 min-w-[160px] animate-in fade-in zoom-in-95">
                      {item.items.map((sub) => {
                        const SubIcon = sub.icon;
                        const subActive = isSelected(sub.href);
                        return (
                          <button
                            key={sub.href}
                            onMouseEnter={() => router.prefetch(sub.href)}
                            onClick={(event) => {
                              event.preventDefault();
                              if (!isPending(sub.href)) navigateTo(sub.href);
                            }}
                            className={cn(
                              "w-full flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-medium clay-transition",
                              subActive
                                ? "bg-primary/10 text-primary"
                                : "text-foreground hover:bg-muted"
                            )}
                          >
                            <SubIcon className="h-4 w-4" />
                            {sub.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }
            return null;
          })}
          <button
            onClick={onLogout}
            disabled={isLoggingOut}
            className="flex flex-col items-center gap-1 px-3 py-2 rounded-2xl min-w-[64px] text-white/80 hover:text-red-300 clay-transition disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="p-2 rounded-xl bg-white/15 text-white hover:bg-red-500/25 clay-transition">
              {isLoggingOut ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogOut className="h-5 w-5" />}
            </div>
            <span className="text-[10px] font-bold">{isLoggingOut ? "Keluar..." : "Keluar"}</span>
          </button>
        </div>
      </nav>
    </>
  );
}
