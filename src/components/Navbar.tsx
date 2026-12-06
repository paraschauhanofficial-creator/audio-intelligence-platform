"use client";

import { clearUserData } from "@/lib/userScope";
import { useArtistAvatar } from "@/lib/artistAvatar";
import { useState, useRef, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { User, Sparkles, LogOut, ChevronDown, Shield, Bell, Sun, Moon, X, Trash2, HelpCircle, Rocket, BookOpen, Keyboard, LifeBuoy, Megaphone, Home, SlidersHorizontal, AudioWaveform, Stethoscope, MicVocal, Piano, SlidersVertical, FolderOpen, Lock, Crown, Menu, TrendingUp, Headphones, ClipboardCheck, Contact, ReceiptText, Cable, Package, MessagesSquare, type LucideIcon } from "lucide-react";
import PublishTicker from "@/components/grow/PublishTicker";
import { notifyLoginSummary } from "@/lib/usageTracking";
import OnlineButton from "@/components/admin/OnlineButton";
import { api } from "@/lib/music/client";
import { UPDATES_SEEN_KEY, UPDATES_EVENT } from "@/lib/updatesSeen";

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

// Every page mounts its own Navbar, so without this each page change re-asked the server for the same
// profile and notifications (and the login check went over the network each time). Kept in memory
// for the tab: role/plan for 2 minutes, notifications for 20 seconds.
let navMemo: { at: number; uid: string; email: string | null; isAdmin: boolean; daw: boolean } | null = null;
let notifMemo: { at: number; uid: string; rows: NotificationRow[] } | null = null;
// "What's new": one sync per 30 min per tab — the server adds a notification for each release this user hasn't had
let updatesMemo: { at: number; latest: string | null } | null = null;

export default function Navbar({ accentColor = "#00B7FF" }: NavbarProps) {
  const router = useRouter();
  const pathname = usePathname();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [userEmail, setUserEmail] = useState("");
  const avatar = useArtistAvatar();                       // artist photo from Artist Home, if set
  const [avatarBroken, setAvatarBroken] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [dawAllowed, setDawAllowed] = useState(false); // Pro / Studio / admin / super_user (also unlocks Decoder)
  const [planLoaded, setPlanLoaded] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const notifRef = useRef<HTMLDivElement>(null);
  const unreadCount = notifications.filter(n => !n.read).length;
  const [clearingAll, setClearingAll] = useState(false);


  const [helpOpen, setHelpOpen] = useState(false); // "Help & support" section inside the profile menu

  const [isDarkMode, setIsDarkMode] = useState(true);

  // fixed bar: measure it, keep an equal spacer in the flow, publish --nav-h
  const barRef = useRef<HTMLDivElement>(null);
  const [navH, setNavH] = useState(57);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const set = () => { const h = Math.round(el.getBoundingClientRect().height); setNavH(h); document.documentElement.style.setProperty("--nav-h", `${h}px`); };
    set(); // eslint-disable-line react-hooks/set-state-in-effect -- measuring the DOM
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Main menu (every screen size)
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLDivElement>(null);
  const toggleMenu = () => setMenuOpen(v => !v);
  useEffect(() => {
    if (!menuOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [menuOpen]);

  useEffect(() => {
    // getSession reads the signed-in user locally (no network); the server still checks the token on every API call
    supabase.auth.getSession().then(async ({ data }) => {
      const user = data.session?.user;
      if (user?.email) setUserEmail(user.email);
      if (user?.id) {
        if (navMemo && navMemo.uid === user.id && Date.now() - navMemo.at < 120_000) {
          setIsAdmin(navMemo.isAdmin); setDawAllowed(navMemo.daw);
        } else {
          const { data: profile } = await supabase
            .from("profiles").select("role, plan").eq("id", user.id).single();
          const admin = profile?.role === "admin";
          const unrestricted = admin || profile?.role === "super_user";
          const daw = unrestricted || (profile?.plan ?? "free") !== "free";
          if (admin) setIsAdmin(true);
          if (daw) setDawAllowed(true);
          if (profile) navMemo = { at: Date.now(), uid: user.id, email: user.email ?? null, isAdmin: admin, daw };
        }
      }
      setPlanLoaded(true);
    });
    loadNotifications();
    void syncUpdates();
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

  const [newUpdate, setNewUpdate] = useState(false);
  const checkSeen = (latest: string | null) => { try { setNewUpdate(!!latest && localStorage.getItem(UPDATES_SEEN_KEY) !== latest); } catch { /* */ } };
  const syncUpdates = async () => {
    if (updatesMemo && Date.now() - updatesMemo.at < 30 * 60_000) { checkSeen(updatesMemo.latest); return; }
    try {
      const r = await api<{ added: number; latest: string | null }>("/api/updates", { method: "POST", body: JSON.stringify({ action: "sync" }) });
      updatesMemo = { at: Date.now(), latest: r.latest };
      checkSeen(r.latest);
      if (r.added > 0) { notifMemo = null; void loadNotifications(); }
    } catch { /* signed out or offline */ }
  };
  useEffect(() => {
    const seen = () => setNewUpdate(false);
    window.addEventListener(UPDATES_EVENT, seen);
    return () => window.removeEventListener(UPDATES_EVENT, seen);
  }, []);

  const loadNotifications = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return;
    if (notifMemo && notifMemo.uid === user.id && Date.now() - notifMemo.at < 20_000) { setNotifications(notifMemo.rows); return; }
    const { data, error } = await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20);
    if (!error && data) { setNotifications(data as NotificationRow[]); notifMemo = { at: Date.now(), uid: user.id, rows: data as NotificationRow[] }; }
  };
  // keep the memory in step with read / delete actions on this page
  useEffect(() => { if (notifMemo) notifMemo.rows = notifications; }, [notifications]);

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
    navMemo = null; notifMemo = null; updatesMemo = null;
    await supabase.auth.signOut();
    clearUserData();   // the next person on this browser starts fresh
    router.push("/");
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) { setDropdownOpen(false); setHelpOpen(false); }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      const t = e.target as Node;
      if (!(menuRef.current?.contains(t) || menuBtnRef.current?.contains(t))) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenuOpen(false); setDropdownOpen(false); } };
    document.addEventListener("pointerdown", handleClickOutside);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", handleClickOutside); document.removeEventListener("keydown", onKey); };
  }, []);

  // ── Main menu ── order agreed with the owner: Home · Create · Workspace.
  // Pro features (Take control, Vocal Surgeon, Generate instruments, DAW) need Pro or
  // Studio (admin & super_user always unlocked). Locked items open Upgrade;
  // for Pro users they wear a gold "Pro" badge instead.
  type MenuItem = { href: string; label: string; desc: string; Icon: LucideIcon; color: string; locked?: boolean; pro?: boolean; match?: (p: string) => boolean };
  const locked = planLoaded && !dawAllowed;
  const menuSections: { title?: string; items: MenuItem[] }[] = [
    { items: [{ href: "/projects", label: "Home", desc: "", Icon: Home, color: "#00B7FF" }] },
    { title: "Create", items: [
      { href: "/projects/create/ai", label: "You handle it", desc: "AI mixes and masters for you", Icon: Sparkles, color: "#00B7FF" },
      { href: "/projects/create/producer", label: "Take control", desc: "AI mix, then finish it in the DAW", Icon: SlidersHorizontal, color: "#14D8C4", locked, pro: true },
      { href: "/projects/generate", label: "Generate instruments", desc: "AI melodies for your track", Icon: Piano, color: "#A78BFA", locked, pro: true },
    ] },
    { title: "Workspace", items: [
      { href: "/projects/decoder", label: "DeMix a track", desc: "DeMixer · split a song into stems", Icon: AudioWaveform, color: "#F0A500" }, // free for everyone
      { href: "/projects/compare", label: "Mix Doctor", desc: "Rate and fix your mix against a reference", Icon: Stethoscope, color: "#FF6B4A" },
      { href: "/projects/vocal-surgeon", label: "Vocal Surgeon", desc: "Fix vocal timing and pitch", Icon: MicVocal, color: "#F43F5E", locked, pro: true },
      { href: "/projects/daw", label: "DAW", desc: "Open your latest DAW project", Icon: SlidersVertical, color: "#E879F9", locked, pro: true,
        match: p => p === "/projects/daw" || /^\/projects\/[^/]+\/daw$/.test(p) },
      { href: "/projects/list", label: "My projects", desc: "Everything you've made", Icon: FolderOpen, color: "#9ab3ae" },
    ] },
    // every user: tools for your own DAW — plugins now, bundles (samples, one shots) coming soon
    { title: "Tools", items: [
      { href: "/projects/plugins", label: "Plugins", desc: "NOKASHI Link, EQ, Comp, Space, Echo — free & paid", Icon: Cable, color: "#2DD4BF",
        match: (p: string) => p.startsWith("/projects/plugins") },
      { href: "/projects/bundles", label: "Bundles", desc: "Sample packs, one shots & kits · coming soon", Icon: Package, color: "#F472B6",
        match: (p: string) => p.startsWith("/projects/bundles") },
    ] },
    { title: "Studio", items: [
      // NOKASHI Sessions: open to every plan (charged separately). Admins also get the admin desk.
      { href: "/projects/sessions", label: "Studio Session", desc: "Get your song made in our studio — track, mix & master in 15 days", Icon: Headphones, color: "#A3E635",
        match: p => p === "/projects/sessions" },
      ...(isAdmin ? [{ href: "/projects/sessions/admin", label: "Studio Session Admin", desc: "All bookings, stages, files & availability", Icon: ClipboardCheck, color: "#A3E635" }] : []),
      ...(isAdmin ? [{ href: "/projects/sessions/clients", label: "Clients", desc: "Every client's journey, tracks, contracts & bills", Icon: Contact, color: "#A3E635" }] : []),
    ] },
    // admins only: the money side — the ledger fed by paid invoices, plus manual entries
    ...(isAdmin ? [{ title: "FY Accounts", items: [
      { href: "/projects/ledger", label: "Ledger", desc: "Income, expenses & the year-end ledger book", Icon: BookOpen, color: "#F0A500",
        match: (p: string) => p.startsWith("/projects/ledger") },
    ] }] : []),
    { title: "Grow", items: [
      { href: "/projects/grow", label: "Artist Home", desc: "Your numbers, plan, posting, releases & trends", Icon: TrendingUp, color: "#2DD4BF",
        match: p => p === "/projects/grow" || p.startsWith("/projects/artists") || p === "/projects/trending" || p === "/projects/publish" },
    ] },
  ];
  const isActive = (it: MenuItem) => it.match ? it.match(pathname ?? "") : pathname === it.href || (it.href !== "/projects" && (pathname ?? "").startsWith(it.href + "/"));
  // Profile tabs: when the profile page is already open, switching only the ?tab wouldn't re-render it — tell it directly
  const openProfileTab = (tab: "billing" | "journey" | "overview") => {
    if ((pathname ?? "") === "/projects/profile") window.dispatchEvent(new CustomEvent("nokashi:profile-tab", { detail: tab }));
    else router.push(`/projects/profile${tab === "overview" ? "" : `?tab=${tab}`}`);
  };
  const go = (it: MenuItem) => { setMenuOpen(false); router.push(it.locked ? "/projects/upgrade" : it.href); };

  const helpItems = [
    { href: "/projects/help/getting-started", label: "Getting started", Icon: Rocket },
    { href: "/projects/help/guide", label: "User guide", Icon: BookOpen },
    { href: "/projects/help/faqs", label: "FAQs", Icon: HelpCircle },
    { href: "/projects/help/shortcuts", label: "Keyboard shortcuts", Icon: Keyboard },
    { href: "/projects/help/contact", label: "Contact support", Icon: LifeBuoy, divider: true },
    { href: "/projects/help/requests", label: "My requests", Icon: MessagesSquare },
    { href: "/projects/help/whats-new", label: "What's new", Icon: Megaphone },
  ];

  const iconBtn = "flex items-center justify-center w-8 h-8 md:w-9 md:h-9 rounded-lg border transition-colors";
  // Phones: full-width panel under the bar (anchored menus ran off-screen). md+: anchored to the icon.
  const dropdownBase = "fixed left-3 right-3 top-16 md:absolute md:left-auto md:right-0 md:top-full md:mt-2 rounded-xl overflow-hidden animate-fade-in z-50";
  const dropdownStyle = { backgroundColor: "var(--surface)", border: "1px solid var(--border)", boxShadow: "0 8px 24px var(--shadow)" };

  return (
    <>
    <PublishTicker />
    {/* Fixed to the top of every page; the spacer below keeps the page content where it was.
        Its height is published as --nav-h so sticky bars (e.g. Mix Doctor Live tabs) sit just under it. */}
    <div ref={barRef} className="console-bar fixed top-0 inset-x-0 z-50" style={{ backgroundColor: "var(--surface)", borderBottom: "1px solid var(--border)" }}>
      <div className="flex items-center justify-between gap-2 px-3 sm:px-4 md:px-8 py-3 md:py-4">

        {/* Menu (opens the side drawer) + logo */}
        <div className="flex items-center gap-2 md:gap-4 min-w-0">
          <div ref={menuBtnRef} className="flex-shrink-0">
            <button onClick={toggleMenu} aria-expanded={menuOpen} aria-controls="nokashi-main-menu" aria-label={menuOpen ? "Close menu" : "Open menu"}
              className={iconBtn}
              style={{ borderColor: menuOpen ? accentColor : "var(--border)", color: menuOpen ? accentColor : "#9ab3ae" }}>
              <Menu size={16} />
            </button>
          </div>
          <div className="min-w-0 cursor-pointer" onClick={() => router.push("/projects")}>
            <span className="block truncate text-[11px] sm:text-xs md:text-sm font-semibold tracking-[0.08em] min-[400px]:tracking-[0.16em] md:tracking-[0.25em]"
              style={{ color: "var(--text)" }}>
              NOKASHI STUDIOS
            </span>
          </div>
        </div>

        {/* Right side icons */}
        <div className="flex items-center gap-1 md:gap-2">

          {/* Studio Session — one tap from anywhere (every plan; admins land on the same page and use its tabs) */}
          {(() => { const ns = isDarkMode ? "#A3E635" : "#4d7c0f"; const on = (pathname ?? "").startsWith("/projects/sessions"); return (
          <button onClick={() => router.push("/projects/sessions")}
            title="Studio Session" aria-label="Studio Session"
            className="flex items-center justify-center gap-1.5 h-8 md:h-9 w-8 md:w-auto md:px-3 rounded-lg border transition-colors"
            style={{
              borderColor: on ? ns : "var(--border)",
              backgroundColor: on ? `${ns}22` : "transparent",
            }}>
            <Headphones size={15} style={{ color: ns }} />
            <span className="hidden md:inline text-xs font-semibold whitespace-nowrap" style={{ color: ns }}>Studio Session</span>
          </button>); })()}

          {/* Admin: who's online + security watch (opens the panel on the right) */}
          {isAdmin && <OnlineButton />}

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
                      <button onClick={() => { markAsRead(n.id); if (n.type === "platform_update") { setNotifOpen(false); router.push("/projects/help/whats-new"); } if (n.type === "support") { setNotifOpen(false); router.push(isAdmin ? "/admin?tab=support" : "/projects/help/requests"); } }} className="flex items-start gap-2 flex-1 min-w-0 text-left">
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

          {/* Avatar dropdown */}
          <div className="relative flex-shrink-0" ref={dropdownRef}>
            <button onClick={() => setDropdownOpen(v => !v)}
              className="flex items-center gap-1 md:gap-2 px-2 md:px-3 py-1.5 md:py-2 rounded-lg border transition-all duration-200"
              style={{ borderColor: "var(--border)" }}>
              <div className="w-6 h-6 md:w-7 md:h-7 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0 overflow-hidden"
                style={{ backgroundColor: accentColor }}>
                {avatar && !avatarBroken
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={avatar} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" onError={() => setAvatarBroken(true)} />
                  : userEmail?.[0]?.toUpperCase() ?? "U"}
              </div>
              <ChevronDown size={12} className="text-zinc-400 hidden md:block" />
            </button>

            {dropdownOpen && (
              <div className={`${dropdownBase} md:w-60 overflow-y-auto`} style={{ ...dropdownStyle, maxHeight: "calc(100vh / var(--ui-zoom, 1) - 5rem)" }}>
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

                {/* everyone: their plan, invoices, agreements and what's due (Profile → Billing tab) */}
                <button onClick={() => { setDropdownOpen(false); openProfileTab("billing"); }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors"
                  style={{ color: "var(--text)" }}
                  onMouseEnter={e => e.currentTarget.style.backgroundColor = "rgba(128,128,128,0.1)"}
                  onMouseLeave={e => e.currentTarget.style.backgroundColor = "transparent"}>
                  <ReceiptText size={15} style={{ color: "var(--text-muted)" }} />
                  Billing &amp; subscription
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

                {/* Help & support (moved here from the bar) */}
                <div style={{ borderTop: "1px solid var(--border)" }} />
                <button onClick={() => setHelpOpen(v => !v)} aria-expanded={helpOpen}
                  className="w-full flex items-center gap-3 px-4 py-3 text-sm transition-colors"
                  style={{ color: "var(--text)" }}
                  onMouseEnter={e => e.currentTarget.style.backgroundColor = "rgba(128,128,128,0.1)"}
                  onMouseLeave={e => e.currentTarget.style.backgroundColor = "transparent"}>
                  <HelpCircle size={15} style={{ color: "var(--text-muted)" }} />
                  <span className="flex-1 text-left">Help &amp; support</span>
                  {newUpdate && !helpOpen && <span className="w-2 h-2 rounded-full" style={{ background: "#22C55E" }} aria-label="New updates" />}
                  <ChevronDown size={14} style={{ color: "var(--text-muted)", transform: helpOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }} />
                </button>
                {helpOpen && (
                  <div className="pb-1" style={{ backgroundColor: "rgba(128,128,128,0.06)" }}>
                    {helpItems.map(({ href, label, Icon }) => (
                      <button key={href}
                        onClick={() => { setDropdownOpen(false); setHelpOpen(false); router.push(href); }}
                        className="w-full flex items-center gap-3 pl-7 pr-4 py-2.5 text-[13px] transition-colors"
                        style={{ color: "var(--text)" }}
                        onMouseEnter={e => e.currentTarget.style.backgroundColor = "rgba(128,128,128,0.1)"}
                        onMouseLeave={e => e.currentTarget.style.backgroundColor = "transparent"}>
                        <Icon size={14} style={{ color: "var(--text-muted)" }} />
                        {label}
                        {newUpdate && href === "/projects/help/whats-new" && <span className="ml-auto text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full" style={{ color: "#22C55E", background: "#22C55E18" }}>New</span>}
                      </button>
                    ))}
                  </div>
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

        </div>
      </div>

    </div>

    {/* Main menu — side drawer from the left (every screen size) */}
    <div aria-hidden={!menuOpen} onClick={() => setMenuOpen(false)}
      className="fixed inset-0 z-[60] transition-opacity duration-200"
      style={{ backgroundColor: "rgba(0,0,0,.5)", opacity: menuOpen ? 1 : 0, pointerEvents: menuOpen ? "auto" : "none" }} />
    <aside ref={menuRef} id="nokashi-main-menu" aria-label="Main menu" aria-hidden={!menuOpen} inert={!menuOpen}
      className="fixed inset-y-0 left-0 z-[61] w-[86vw] max-w-[320px] flex flex-col transition-transform duration-200 ease-out"
      style={{ backgroundColor: "var(--surface)", borderRight: "1px solid var(--border)", boxShadow: menuOpen ? "8px 0 32px var(--shadow)" : "none",
        transform: menuOpen ? "translateX(0)" : "translateX(-105%)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div className="flex items-center justify-between gap-3 px-4 flex-shrink-0" style={{ height: navH, borderBottom: "1px solid var(--border)" }}>
        <span className="text-xs font-semibold tracking-[0.25em]" style={{ color: "var(--text)" }}>NOKASHI STUDIOS</span>
        <button onClick={() => setMenuOpen(false)} aria-label="Close menu" className={iconBtn} style={{ borderColor: "var(--border)", color: "#9ab3ae" }}>
          <X size={16} />
        </button>
      </div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-1.5">
            {menuSections.map((sct, si) => (
              <div key={si}>
                {si >= 2 && <div className="h-2 mt-1.5" style={{ borderTop: "1px solid var(--border)" }} />}
                {sct.title && (
                  <p className="px-4 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--text-muted)" }}>{sct.title}</p>
                )}
                {sct.items.map(it => {
                  const active = isActive(it);
                  return (
                    <button key={it.href} role="menuitem" onClick={() => go(it)}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors"
                      style={{
                        backgroundColor: active ? `color-mix(in srgb, ${accentColor} 8%, transparent)` : "transparent",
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
                      {it.pro && planLoaded && (
                        <span className="flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-md flex-shrink-0"
                          style={it.locked
                            ? { backgroundColor: "rgba(128,128,128,0.15)", color: "var(--text-muted)" }
                            : { backgroundColor: "#F0A5001f", color: "#F0A500", border: "1px solid #F0A50055" }}>
                          {it.locked ? <Lock size={10} /> : <Crown size={10} />}Pro
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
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
                    style={on ? { backgroundColor: `color-mix(in srgb, ${accentColor} 18%, transparent)`, color: accentColor } : { color: "var(--text-muted)" }}>
                    <opt.Icon size={13} />{opt.label}
                  </button>
                );
              })}
            </div>
          </div>
    </aside>
    <div aria-hidden style={{ height: navH }} />
    </>
  );
}
