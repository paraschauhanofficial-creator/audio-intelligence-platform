"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { User, Sparkles, LogOut, ChevronDown, Shield, Bell, Settings, Sun, Moon, X, Trash2, HelpCircle, Rocket, BookOpen, Keyboard, LifeBuoy, Megaphone, Home, SlidersHorizontal, AudioWaveform, Piano, SlidersVertical, FolderOpen, Lock, LayoutGrid, type LucideIcon } from "lucide-react";
import { notifyLoginSummary } from "@/lib/usageTracking";

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  created_at: string;
}

interface NavbarProps {
  accentColor?: string;
}

export default function Navbar({ accentColor = "#00B7FF" }: NavbarProps) {
  const router = useRouter();
  const pathname = usePathname();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [userEmail, setUserEmail] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [dawAllowed, setDawAllowed] = useState(false); // Pro / Studio / admin / super_user (also unlocks Decoder)
  const [planLoaded, setPlanLoaded] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const notifRef = useRef<HTMLDivElement>(null);
  const unreadCount = notifications.filter(n => !n.read).length;
  const [clearingAll, setClearingAll] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);

  const [helpOpen, setHelpOpen] = useState(false);
  const helpRef = useRef<HTMLDivElement>(null);

  const [isDarkMode, setIsDarkMode] = useState(true);

  // Main menu (every screen size)
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLDivElement>(null);      // tablet/desktop button
  const menuBtnPhoneRef = useRef<HTMLDivElement>(null); // phone button
  const [menuLeft, setMenuLeft] = useState(0);
  const toggleMenu = () => {
    // anchor under the desktop button (offsetLeft = layout px, safe under --ui-zoom)
    if (menuBtnRef.current) setMenuLeft(menuBtnRef.current.offsetLeft);
    setMenuOpen(v => !v);
  };

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      if (data.user?.email) setUserEmail(data.user.email);
      if (data.user?.id) {
        const { data: profile } = await supabase
          .from("profiles").select("role, plan").eq("id", data.user.id).single();
        if (profile?.role === "admin") setIsAdmin(true);
        const unrestricted = profile?.role === "admin" || profile?.role === "super_user";
        if (unrestricted || (profile?.plan ?? "free") !== "free") setDawAllowed(true);
      }
      setPlanLoaded(true);
    });
    loadNotifications();
    if (!sessionStorage.getItem("nokashi-login-notified")) {
      notifyLoginSummary();
      sessionStorage.setItem("nokashi-login-notified", "true");
    }

    const saved = localStorage.getItem("nokashi-theme");
    if (saved === "light") {
      document.documentElement.classList.add("theme-light");
      setIsDarkMode(false);
    }
  }, []);

  const loadNotifications = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { data, error } = await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20);
    if (!error && data) setNotifications(data as NotificationRow[]);
  };

  const markAsRead = async (id: string) => {
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
    await supabase.from("notifications").update({ read: true }).eq("id", id);
  };

  const markAllAsRead = async () => {
    const unreadIds = notifications.filter(n => !n.read).map(n => n.id);
    if (unreadIds.length === 0) return;
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    await supabase.from("notifications").update({ read: true }).in("id", unreadIds);
  };

  // Real delete — removes the row from the database, not just a local dismiss.
  const deleteNotification = async (id: string) => {
    const prev = notifications;
    setNotifications(current => current.filter(n => n.id !== id)); // optimistic

    const { error } = await supabase.from("notifications").delete().eq("id", id);
    if (error) {
      console.error("notification delete failed:", error);
      setNotifications(prev); // roll back on failure
    }
  };

  const clearAllNotifications = async () => {
    if (notifications.length === 0) return;
    setClearingAll(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setClearingAll(false); return; }

    const prev = notifications;
    setNotifications([]); // optimistic

    const { error } = await supabase.from("notifications").delete().eq("user_id", user.id);
    if (error) {
      console.error("clear all notifications failed:", error);
      setNotifications(prev); // roll back on failure
    }
    setClearingAll(false);
  };

  const toggleTheme = () => {
    const nextDark = !isDarkMode;
    setIsDarkMode(nextDark);
    if (nextDark) {
      document.documentElement.classList.remove("theme-light");
      localStorage.setItem("nokashi-theme", "dark");
    } else {
      document.documentElement.classList.add("theme-light");
      localStorage.setItem("nokashi-theme", "light");
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push("/");
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setDropdownOpen(false);
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) setSettingsOpen(false);
      if (helpRef.current && !helpRef.current.contains(e.target as Node)) setHelpOpen(false);
      const t = e.target as Node;
      if (!(menuRef.current?.contains(t) || menuBtnRef.current?.contains(t) || menuBtnPhoneRef.current?.contains(t))) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", handleClickOutside); document.removeEventListener("keydown", onKey); };
  }, []);

  // ── Main menu ── order agreed with the owner: Home · Create · Workspace.
  // Locks follow the same rules as the pages: Decoder + DAW need Pro/Studio
  // (admin & super_user always unlocked). Locked items open the Upgrade page.
  type MenuItem = { href: string; label: string; desc: string; Icon: LucideIcon; color: string; locked?: boolean; match?: (p: string) => boolean };
  const locked = planLoaded && !dawAllowed;
  const menuSections: { title?: string; items: MenuItem[] }[] = [
    { items: [{ href: "/projects", label: "Home", desc: "", Icon: Home, color: "#00B7FF" }] },
    { title: "Create", items: [
      { href: "/projects/create/ai", label: "You handle it", desc: "AI mixes and masters for you", Icon: Sparkles, color: "#00B7FF" },
      { href: "/projects/create/producer", label: "Take control", desc: "AI mix, then finish it in the DAW", Icon: SlidersHorizontal, color: "#14D8C4" },
      { href: "/projects/decoder", label: "Decode a track", desc: "Split a song into stems", Icon: AudioWaveform, color: "#F0A500", locked },
      { href: "/projects/generate", label: "Generate instruments", desc: "AI melodies for your track", Icon: Piano, color: "#A78BFA" },
    ] },
    { title: "Workspace", items: [
      { href: "/projects/daw", label: "DAW", desc: "Open your latest DAW project", Icon: SlidersVertical, color: "#14D8C4", locked,
        match: p => p === "/projects/daw" || /^\/projects\/[^/]+\/daw$/.test(p) },
      { href: "/projects/list", label: "My projects", desc: "Everything you've made", Icon: FolderOpen, color: "#a1a1aa" },
    ] },
  ];
  const isActive = (it: MenuItem) => it.match ? it.match(pathname ?? "") : pathname === it.href || (it.href !== "/projects" && (pathname ?? "").startsWith(it.href + "/"));
  const currentItem = menuSections.flatMap(sct => sct.items).find(isActive);
  const currentLabel = currentItem?.label ?? (/^\/projects\/[^/]+$/.test(pathname ?? "") ? "Project" : null);
  const go = (it: MenuItem) => { setMenuOpen(false); router.push(it.locked ? "/projects/upgrade" : it.href); };

  const helpItems = [
    { href: "/projects/help/getting-started", label: "Getting started", Icon: Rocket },
    { href: "/projects/help/guide", label: "User guide", Icon: BookOpen },
    { href: "/projects/help/faqs", label: "FAQs", Icon: HelpCircle },
    { href: "/projects/help/shortcuts", label: "Keyboard shortcuts", Icon: Keyboard },
    { href: "/projects/help/contact", label: "Contact support", Icon: LifeBuoy, divider: true },
    { href: "/projects/help/whats-new", label: "What's new", Icon: Megaphone },
  ];

  const iconBtn = "flex items-center justify-center w-8 h-8 md:w-9 md:h-9 rounded-lg border transition-colors";
  // Phones: full-width panel under the bar (anchored menus ran off-screen). md+: anchored to the icon.
  const dropdownBase = "fixed left-3 right-3 top-16 md:absolute md:left-auto md:right-0 md:top-full md:mt-2 rounded-xl overflow-hidden animate-fade-in z-50";
  const dropdownStyle = { backgroundColor: "var(--surface)", border: "1px solid var(--border)", boxShadow: "0 8px 24px var(--shadow)" };

  return (
    <div className="relative z-20" style={{ backgroundColor: "var(--surface)", borderBottom: "1px solid var(--border)" }}>
      <div className="flex items-center justify-between px-4 md:px-8 py-3 md:py-4">

        {/* Logo */}
        <div className="flex-shrink-0 cursor-pointer" onClick={() => router.push("/projects")}>
          <span className="text-xs md:text-sm font-semibold tracking-[0.25em]"
            style={{ color: isDarkMode ? "#E8E4DC" : "#1A1714" }}>
            NOKASHI STUDIOS
          </span>
        </div>

        {/* Menu button (tablet / desktop) — sits next to the logo */}
        <div ref={menuBtnRef} className="hidden md:flex items-center gap-2 ml-6 mr-auto min-w-0">
          <button onClick={toggleMenu} aria-expanded={menuOpen} aria-haspopup="menu" aria-controls="nokashi-main-menu"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm font-medium transition-colors"
            style={menuOpen
              ? { borderColor: accentColor, color: accentColor, backgroundColor: `${accentColor}14` }
              : { borderColor: "var(--border)", color: "var(--text)" }}>
            <LayoutGrid size={15} />
            Menu
            <ChevronDown size={13} className="transition-transform" style={{ transform: menuOpen ? "rotate(180deg)" : "none" }} />
          </button>
          {currentLabel && <span className="text-sm truncate" style={{ color: "var(--text-muted)" }}>· {currentLabel}</span>}
        </div>

        {/* Right side icons */}
        <div className="flex items-center gap-1 md:gap-2">

          {/* Bell */}
          <div className="relative" ref={notifRef}>
            <button onClick={() => setNotifOpen(v => !v)}
              className={iconBtn} style={{ borderColor: "var(--border)" }}>
              <Bell size={15} className="text-zinc-400" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#FF6B4A] text-[9px] font-bold text-white flex items-center justify-center">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className={`${dropdownBase} md:w-80`} style={dropdownStyle}>
                <div className="px-4 py-3 flex items-center justify-between"
                  style={{ borderBottom: "1px solid var(--border)" }}>
                  <p className="text-sm font-semibold" style={{ color: "var(--text)" }}>Notifications</p>
                  <div className="flex items-center gap-3">
                    {unreadCount > 0 && (
                      <button onClick={markAllAsRead} className="text-xs transition"
                        style={{ color: "var(--text-muted)" }}>
                        Mark all read
                      </button>
                    )}
                    {notifications.length > 0 && (
                      <button onClick={clearAllNotifications} disabled={clearingAll} className="text-xs transition disabled:opacity-50"
                        style={{ color: "#FF6B4A" }}>
                        {clearingAll ? "Clearing..." : "Clear all"}
                      </button>
                    )}
                  </div>
                </div>
                <div className="max-h-72 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <p className="text-sm text-center py-8" style={{ color: "var(--text-muted)" }}>
                      No notifications yet.
                    </p>
                  ) : notifications.map(n => (
                    <div key={n.id}
                      className="group w-full text-left px-4 py-3 last:border-0 transition-colors flex items-start gap-2"
                      style={{
                        borderBottom: "1px solid var(--border)",
                        backgroundColor: n.read ? "transparent" : "#00B7FF08",
                      }}
                      onMouseEnter={e => e.currentTarget.style.backgroundColor = "var(--card)"}
                      onMouseLeave={e => e.currentTarget.style.backgroundColor = n.read ? "transparent" : "#00B7FF08"}
                    >
                      <button onClick={() => markAsRead(n.id)} className="flex items-start gap-2 flex-1 min-w-0 text-left">
                        {!n.read && <span className="w-1.5 h-1.5 rounded-full bg-[#00B7FF] mt-1.5 flex-shrink-0" />}
                        <div className="min-w-0">
                          <p className="text-xs font-semibold" style={{ color: "var(--text)" }}>{n.title}</p>
                          <p className="text-[11px] mt-0.5" style={{ color: "var(--text-muted)" }}>{n.message}</p>
                          <p className="text-[10px] mt-1" style={{ color: "var(--text-muted)", opacity: 0.6 }}>
                            {new Date(n.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                          </p>
                        </div>
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); deleteNotification(n.id); }}
                        className="flex-shrink-0 p-1 rounded opacity-0 group-hover:opacity-100 transition"
                        style={{ color: "var(--text-muted)" }}
                        onMouseEnter={e => (e.currentTarget.style.color = "#FF6B4A")}
                        onMouseLeave={e => (e.currentTarget.style.color = "var(--text-muted)")}
                        title="Delete notification"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  onClick={() => { setNotifOpen(false); router.push("/projects/notifications"); }}
                  className="w-full text-center py-2.5 text-xs font-semibold transition"
                  style={{ color: accentColor, borderTop: "1px solid var(--border)" }}
                >
                  View all
                </button>
              </div>
            )}
          </div>

          {/* Help (in the menu on phones) */}
          <div className="relative hidden md:block" ref={helpRef}>
            <button onClick={() => setHelpOpen(v => !v)}
              className={iconBtn} style={{ borderColor: "var(--border)" }}
              aria-label="Help and support">
              <HelpCircle size={15} className="text-zinc-400" />
            </button>

            {helpOpen && (
              <div className={`${dropdownBase} md:w-56`} style={dropdownStyle}>
                <div className="px-4 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
                  <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wide">Help &amp; support</p>
                </div>
                {helpItems.map(({ href, label, Icon, divider }) => (
                  <div key={href}>
                    {divider && <div style={{ borderTop: "1px solid var(--border)" }} />}
                    <button
                      onClick={() => { setHelpOpen(false); router.push(href); }}
                      className="w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors"
                      style={{ color: "var(--text)" }}
                      onMouseEnter={e => e.currentTarget.style.backgroundColor = "rgba(128,128,128,0.1)"}
                      onMouseLeave={e => e.currentTarget.style.backgroundColor = "transparent"}
                    >
                      <Icon size={15} style={{ color: "var(--text-muted)" }} />
                      {label}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Settings (theme lives in the menu on phones) */}
          <div className="relative hidden md:block" ref={settingsRef}>
            <button onClick={() => setSettingsOpen(v => !v)}
              className={iconBtn} style={{ borderColor: "var(--border)" }}>
              <Settings size={15} className="text-zinc-400" />
            </button>

            {settingsOpen && (
              <div className={`${dropdownBase} md:w-48`} style={dropdownStyle}>
                <div className="px-4 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
                  <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wide">Settings</p>
                </div>
                <button
                  onClick={() => { toggleTheme(); setSettingsOpen(false); }}
                  className="w-full flex items-center justify-between px-4 py-3 text-sm transition-colors"
                  style={{ color: "var(--text)" }}
                  onMouseEnter={e => e.currentTarget.style.backgroundColor = "rgba(128,128,128,0.1)"}
                  onMouseLeave={e => e.currentTarget.style.backgroundColor = "transparent"}
                >
                  <div className="flex items-center gap-3">
                    {isDarkMode
                      ? <Sun size={15} style={{ color: "var(--text-muted)" }} />
                      : <Moon size={15} style={{ color: "var(--text-muted)" }} />
                    }
                    {isDarkMode ? "Light Mode" : "Dark Mode"}
                  </div>
                  <div className="w-8 h-4 rounded-full relative transition-colors flex-shrink-0"
                    style={{ backgroundColor: isDarkMode ? "#1F2937" : accentColor }}>
                    <div className="absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all"
                      style={{ left: isDarkMode ? "2px" : "18px" }} />
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Avatar dropdown */}
          <div className="relative flex-shrink-0" ref={dropdownRef}>
            <button onClick={() => setDropdownOpen(v => !v)}
              className="flex items-center gap-1 md:gap-2 px-2 md:px-3 py-1.5 md:py-2 rounded-lg border transition-all duration-200"
              style={{ borderColor: "var(--border)" }}>
              <div className="w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0"
                style={{ backgroundColor: accentColor }}>
                {userEmail?.[0]?.toUpperCase() ?? "U"}
              </div>
              <ChevronDown size={12} className="text-zinc-400 hidden md:block" />
            </button>

            {dropdownOpen && (
              <div className={`${dropdownBase} md:w-52`} style={dropdownStyle}>
                <div className="px-4 py-3" style={{ borderBottom: "1px solid var(--border)" }}>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>Signed in as</p>
                  <p className="text-sm truncate mt-0.5" style={{ color: "var(--text)" }}>{userEmail}</p>
                </div>

                <button onClick={() => { setDropdownOpen(false); router.push("/projects/profile"); }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors"
                  style={{ color: "var(--text)" }}
                  onMouseEnter={e => e.currentTarget.style.backgroundColor = "rgba(128,128,128,0.1)"}
                  onMouseLeave={e => e.currentTarget.style.backgroundColor = "transparent"}>
                  <User size={15} style={{ color: "var(--text-muted)" }} />
                  Profile
                </button>

                <button onClick={() => { setDropdownOpen(false); router.push("/projects/upgrade"); }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors"
                  style={{ color: "#F0A500" }}
                  onMouseEnter={e => e.currentTarget.style.backgroundColor = "rgba(128,128,128,0.1)"}
                  onMouseLeave={e => e.currentTarget.style.backgroundColor = "transparent"}>
                  <Sparkles size={15} />
                  Upgrade plan
                </button>

                {isAdmin && (
                  <button onClick={() => { setDropdownOpen(false); router.push("/admin"); }}
                    className="w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors"
                    style={{ color: "#FF6B4A" }}
                    onMouseEnter={e => e.currentTarget.style.backgroundColor = "rgba(128,128,128,0.1)"}
                    onMouseLeave={e => e.currentTarget.style.backgroundColor = "transparent"}>
                    <Shield size={15} />
                    Admin panel
                  </button>
                )}

                <div style={{ borderTop: "1px solid var(--border)" }} />

                <button onClick={handleLogout}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm text-red-400 transition-colors"
                  onMouseEnter={e => e.currentTarget.style.backgroundColor = "rgba(239,68,68,0.1)"}
                  onMouseLeave={e => e.currentTarget.style.backgroundColor = "transparent"}>
                  <LogOut size={15} />
                  Log out
                </button>
              </div>
            )}
          </div>

          {/* Menu button (phones) */}
          <div ref={menuBtnPhoneRef} className="md:hidden">
            <button onClick={toggleMenu} aria-expanded={menuOpen} aria-haspopup="menu" aria-controls="nokashi-main-menu" aria-label={menuOpen ? "Close menu" : "Open menu"}
              className="flex items-center justify-center w-8 h-8 rounded-lg border transition-colors ml-1"
              style={{ borderColor: menuOpen ? accentColor : "var(--border)", color: menuOpen ? accentColor : "#a1a1aa" }}>
              {menuOpen ? <X size={15} /> : <LayoutGrid size={15} />}
            </button>
          </div>

        </div>
      </div>

      {/* Main menu */}
      {menuOpen && (
        <div ref={menuRef} id="nokashi-main-menu" role="menu"
          className="fixed left-3 right-3 top-16 md:absolute md:right-auto md:top-full md:mt-2 md:left-[var(--nk-menu-left)] md:w-80 rounded-xl overflow-hidden animate-fade-in z-50 flex flex-col"
          style={{ ...dropdownStyle, maxHeight: "calc(100vh / var(--ui-zoom, 1) - 5rem)", ["--nk-menu-left" as string]: `${menuLeft}px` }}>
          <div className="overflow-y-auto py-1.5">
            {menuSections.map((sct, si) => (
              <div key={si}>
                {si === 2 && <div className="h-2 mt-1.5" style={{ borderTop: "1px solid var(--border)" }} />}
                {sct.title && (
                  <p className="px-4 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--text-muted)" }}>{sct.title}</p>
                )}
                {sct.items.map(it => {
                  const active = isActive(it);
                  return (
                    <button key={it.href} role="menuitem" onClick={() => go(it)}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors"
                      style={{
                        backgroundColor: active ? `${accentColor}14` : "transparent",
                        borderLeft: `2px solid ${active ? accentColor : "transparent"}`,
                      }}
                      onMouseEnter={e => { if (!active) e.currentTarget.style.backgroundColor = "rgba(128,128,128,0.1)"; }}
                      onMouseLeave={e => { if (!active) e.currentTarget.style.backgroundColor = "transparent"; }}
                      title={it.locked ? `${it.label} is part of Pro and Studio — tap to see plans` : undefined}>
                      <it.Icon size={17} style={{ color: it.color }} className="flex-shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium" style={{ color: active ? accentColor : "var(--text)" }}>{it.label}</span>
                        {it.desc && <span className="block text-[11px] truncate" style={{ color: "var(--text-muted)" }}>{it.desc}</span>}
                      </span>
                      {it.locked && (
                        <span className="flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md flex-shrink-0"
                          style={{ backgroundColor: "#A78BFA22", color: "#A78BFA" }}>
                          <Lock size={10} />Pro
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}

            {/* Phones: help lives here (the bar only keeps bell + profile) */}
            <div className="md:hidden">
              <div className="h-2 mt-1.5" style={{ borderTop: "1px solid var(--border)" }} />
              <p className="px-4 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--text-muted)" }}>Help</p>
              {helpItems.slice(0, 3).concat(helpItems.filter(h => h.label === "Contact support")).map(({ href, label, Icon }) => (
                <button key={href} role="menuitem" onClick={() => { setMenuOpen(false); router.push(href); }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-left" style={{ color: "var(--text)" }}>
                  <Icon size={16} style={{ color: "var(--text-muted)" }} className="flex-shrink-0" />{label}
                </button>
              ))}
            </div>
          </div>

          {/* Appearance — dark / light switch */}
          <div className="flex items-center justify-between gap-3 px-4 py-3 flex-shrink-0" style={{ borderTop: "1px solid var(--border)" }}>
            <span className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--text-muted)" }}>Appearance</span>
            <div className="flex rounded-lg p-0.5" role="radiogroup" aria-label="Theme" style={{ backgroundColor: "var(--background)", border: "1px solid var(--border)" }}>
              {([
                { dark: false, label: "Light", Icon: Sun },
                { dark: true, label: "Dark", Icon: Moon },
              ] as const).map(opt => {
                const on = isDarkMode === opt.dark;
                return (
                  <button key={opt.label} role="radio" aria-checked={on} onClick={() => { if (!on) toggleTheme(); }}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors"
                    style={on ? { backgroundColor: accentColor, color: "#0a0a0a" } : { color: "var(--text-muted)" }}>
                    <opt.Icon size={13} />{opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}