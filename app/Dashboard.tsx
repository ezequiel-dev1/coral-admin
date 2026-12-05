"use client";

import { useState, useEffect, useRef } from "react";
import { fetchOrders, getUberEatsEnabled, setUberEatsEnabled, type Order } from "./lib/dynamodb";
import { useAuth } from "./auth/AuthProvider";
import { useTranslation } from "./i18n/LanguageProvider";
import { ThemeToggle } from "./ThemeToggle";
import { UBER_FEATURES_ENABLED } from "./lib/features";
import { OverviewPage } from "./pages/OverviewPage";
import { MenuItemsPage } from "./pages/MenuItemsPage";
import { MenuIngredientsPage } from "./pages/MenuIngredientsPage";
import { CheckoutPage } from "./pages/CheckoutPage";
import { OrdersPage } from "./pages/OrdersPage";
import { EmployeesPage } from "./pages/EmployeesPage";
import { AttendancePage } from "./pages/AttendancePage";
import { FaceClockPage } from "./pages/FaceClockPage";
import { APP_ENV } from "./lib/tables";
import { SalesReportPage } from "./pages/SalesReportPage";
import { RecipesPage } from "./pages/RecipesPage";
import { AssetsPage } from "./pages/AssetsPage";
import { QuotesPage } from "./pages/QuotesPage";
import { PlatformTicketMockPage } from "./pages/PlatformTicketMockPage";
import { authedFetch } from "./lib/apiFetch";
import { OfflineSupport } from "./OfflineSupport";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from "@/components/ui/tooltip";
import {
  LayoutDashboard,
  UtensilsCrossed,
  Carrot,
  Users,
  Package,
  FileText,
  ShoppingCart,
  ClipboardList,
  Bell,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  BarChart3,
  MonitorUp,
  Clock,
  ScanFace,
} from "lucide-react";

const SIDEBAR_STORAGE_KEY = "coral-sidebar-open";

function getInitials(name: string): string {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export function Dashboard() {
  const { user, logout } = useAuth();
  const { lang, setLang, t } = useTranslation();
  const [faceClockOpen, setFaceClockOpen] = useState(false);

  const validTabs = ["Overview", "Orders", "Checkout", "Platform Ticket Mock", "Reports", "Menu Items", "Menu Ingredients", "Recipes", "Employees", "Attendance", "Assets", "Quotes"];

  function getTabFromHash(): string {
    if (typeof window === "undefined") return "Overview";
    const hash = window.location.hash.slice(1).replace(/-/g, " ");
    const match = validTabs.find((t) => t.toLowerCase() === hash.toLowerCase());
    return match || "Overview";
  }

  const [tab, setTabState] = useState("Overview");

  useEffect(() => {
    setTabState(getTabFromHash());

    function onHashChange() {
      setTabState(getTabFromHash());
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  /** Only user toggles are saved, so the automatic narrow-screen collapse never overwrites the preference. */
  function toggleSidebar() {
    const next = !sidebarOpen;
    setSidebarOpen(next);
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
    } catch {
      // storage unavailable or full; ignore
    }
  }

  function setTab(key: string) {
    const hash = key.toLowerCase().replace(/ /g, "-");
    window.location.hash = hash;
    setTabState(key);
  }

  const displayName = user?.name || "there";
  const initials = user ? getInitials(user.name) : "??";
  const [dateStr, setDateStr] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [uatSettingsOpen, setUatSettingsOpen] = useState(false);
  const [uberEatsEnabled, setUberEatsEnabledState] = useState(true);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteGroups, setInviteGroups] = useState<string[]>(["Mesero"]);
  const [inviteMessage, setInviteMessage] = useState("");
  const [uberNotifications, setUberNotifications] = useState<Array<{ id: string; title: string; at: string; read: boolean; kind: "uber" | "paid" }>>([]);
  const knownUberOrderIds = useRef<Set<string> | null>(null);
  const knownSelfCheckoutPaidIds = useRef<Set<string> | null>(null);
  const audioContext = useRef<AudioContext | null>(null);

  function playUberAlert() {
    try {
      const context = audioContext.current ?? new AudioContext();
      audioContext.current = context;
      if (context.state !== "running") return;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(880, context.currentTime);
      oscillator.frequency.setValueAtTime(1175, context.currentTime + 0.16);
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.16, context.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.42);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.43);
    } catch (error) { console.warn("Unable to play Uber order alert:", error); }
  }

  useEffect(() => {
    // On narrow screens the sidebar is a fixed icon rail
    // Read after mount (avoids SSR hydration mismatch). Narrow screens always start as the icon rail.
    if (window.matchMedia("(max-width: 700px)").matches) { setSidebarOpen(false); return; }
    try {
      const saved = localStorage.getItem(SIDEBAR_STORAGE_KEY);
      if (saved !== null) setSidebarOpen(saved === "1");
    } catch {
      // storage unavailable; keep the default
    }
  }, []);

  useEffect(() => {
    setDateStr(new Date().toLocaleDateString(lang, { weekday: "long", day: "numeric", month: "long" }));
  }, [lang]);

  useEffect(() => {
    if (!UBER_FEATURES_ENABLED) return;
    getUberEatsEnabled().then(setUberEatsEnabledState).catch((error) => console.error("Failed to load Uber Eats setting:", error));
  }, []);

  async function toggleUberEats(enabled: boolean) {
    setUberEatsEnabledState(enabled);
    try { await setUberEatsEnabled(enabled, user?.name || user?.email || ""); }
    catch (error) { console.error("Failed to update Uber Eats setting:", error); setUberEatsEnabledState(!enabled); }
  }

  async function sendInvite() {
    setInviteMessage("");
    const response = await authedFetch("/api/invitations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: inviteEmail, groups: inviteGroups }) });
    if (response.ok) { setInviteEmail(""); setInviteMessage(t("settings.inviteSent")); }
    else setInviteMessage(t("settings.inviteError"));
  }

  useEffect(() => {
    let active = true;
    async function checkUberOrders() {
      try {
        const all = await fetchOrders();
        const incoming = !UBER_FEATURES_ENABLED ? [] : all.filter((order: Order) => order.source === "uber-eats" && (order.uberWorkflowStatus ?? "new") === "new");
        const ids = new Set(incoming.map((order) => order.id));
        if (knownUberOrderIds.current) {
          const fresh = incoming.filter((order) => !knownUberOrderIds.current!.has(order.id));
          if (active && fresh.length) {
            setUberNotifications((previous) => [...fresh.map((order) => ({ id: order.id, title: order.uberDisplayId || order.uberOrderId || order.id, at: new Date(order.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), read: false, kind: "uber" as const })), ...previous].slice(0, 8));
            playUberAlert();
          }
        }
        knownUberOrderIds.current = ids;
        const paid = all.filter((order: Order) => order.status === "paid" && Boolean(order.selfCheckoutToken));
        const paidIds = new Set(paid.map((order) => order.id));
        if (knownSelfCheckoutPaidIds.current) {
          const freshPaid = paid.filter((order) => !knownSelfCheckoutPaidIds.current!.has(order.id));
          if (active && freshPaid.length) setUberNotifications((previous) => [...freshPaid.map((order) => ({ id: order.id, title: order.saleCode || order.id, at: new Date(order.paidAt || order.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), read: false, kind: "paid" as const })), ...previous].slice(0, 8));
        }
        knownSelfCheckoutPaidIds.current = paidIds;
      } catch (error) { console.error("Failed to check Uber orders:", error); }
    }
    checkUberOrders();
    const enableAudio = () => { if (!audioContext.current) audioContext.current = new AudioContext(); audioContext.current.resume().catch(() => undefined); };
    window.addEventListener("pointerdown", enableAudio, { once: true });
    const timer = window.setInterval(checkUberOrders, 10_000);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("pointerdown", enableAudio); };
  }, []);

  const isPrivileged = user?.groups?.some(
    (g) => g === "Administrator" || g === "Overlord"
  ) ?? false;
  const isOverlord = user?.groups?.includes("Overlord") ?? false;
  const isAdministrator = user?.groups?.includes("Administrator") ?? false;
  const isManager = user?.groups?.includes("Manager") ?? false;

  // Managers and Meseros get the day-to-day pages (Orders, Checkout); admin-only pages need Administrator/Overlord.
  const isStaff =
    isPrivileged ||
    (user?.groups?.some((g) => g === "Manager" || g === "Mesero") ?? false);

  const allNavItems = [
    { key: "Overview", label: t("nav.overview"), icon: LayoutDashboard, public: false },
    { key: "Orders", staff: true, label: t("nav.orders"), icon: ClipboardList, public: false },
    { key: "Checkout", staff: true, label: t("nav.checkout"), icon: ShoppingCart, public: false },
    { key: "Platform Ticket Mock", overlord: true, label: t("nav.platformTicketMock"), icon: MonitorUp, public: false },
    { key: "Reports", administrator: true, label: t("nav.reports"), icon: BarChart3, public: false },
    { key: "Menu Items", administrator: true, manager: true, label: t("nav.menuItems"), icon: UtensilsCrossed, public: false },
    { key: "Menu Ingredients", administrator: true, label: t("nav.menuIngredients"), icon: Carrot, public: false },
    { key: "Recipes", administrator: true, label: t("nav.recipes"), icon: ClipboardList, public: false },
    { key: "Employees", administrator: true, label: t("nav.employees"), icon: Users, public: false },
    ...(APP_ENV === "uat" ? [{ key: "Attendance", administrator: true, manager: true, label: t("nav.attendance"), icon: Clock, public: false }] : []),
    { key: "Assets", label: t("nav.assets"), icon: Package, public: false },
    { key: "Quotes", label: t("nav.quotes"), icon: FileText, public: false },
  ];

  const navItems = allNavItems.filter((item) =>
    item.public || (item.overlord && isOverlord) || (!item.overlord && item.administrator && (isAdministrator || (item.manager && isManager))) || (!item.overlord && !item.administrator && (isPrivileged || (item.staff && isStaff)))
  );

  // If the requested tab isn't allowed for this user, fall back to their first available tab.
  const activeTab = navItems.some((i) => i.key === tab) ? tab : navItems[0]?.key ?? tab;

  return (
    <main className="app-shell">
      <OfflineSupport />
      <aside className={`sidebar ${sidebarOpen ? "" : "sidebar-collapsed"}`}>
        <div className="brand">
          <img src="/coral-icon.png" alt="Coral Reef and Beef" className="brand-mark" />
          {sidebarOpen && (
            <span className="brand-text">
              <span className="brand-coral">CORAL</span>
              <span className="brand-sub">REEF &amp; BEEF</span>
            </span>
          )}
        </div>
        <nav aria-label="Main navigation">
          <TooltipProvider>
            {navItems.map((item) => {
              const Icon = item.icon;
              const btn = (
                <button
                  key={item.key}
                  className={activeTab === item.key ? "nav-item active" : "nav-item"}
                  onClick={() => setTab(item.key)}
                  title={sidebarOpen ? undefined : item.label}
                >
                  <span className="nav-icon"><Icon size={18} /></span>
                  {sidebarOpen && item.label}
                </button>
              );
              if (!sidebarOpen) {
                return (
                  <Tooltip key={item.key}>
                    <TooltipTrigger render={btn} />
                    <TooltipContent side="right">{item.label}</TooltipContent>
                  </Tooltip>
                );
              }
              return btn;
            })}
          </TooltipProvider>
        </nav>
        <div className="side-footer">
          {sidebarOpen && (
            <>
              <div className="avatar">{initials}</div>
              <div>
                <strong>{displayName}</strong>
                <small>{user?.groups?.length ? user.groups.join(", ") : "Member"}</small>
              </div>
            </>
          )}
        </div>
      </aside>

      <section className={`workspace ${sidebarOpen ? "" : "workspace-expanded"}`}>
        <header className="topbar">
          <div className="crumb">
            <Button variant="ghost" size="icon-sm" onClick={toggleSidebar} aria-label="Toggle sidebar" className="sidebar-toggle text-[var(--text-muted)] hover:text-[#3D4F9B]">
              {sidebarOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
            </Button>
            <span>{dateStr}</span>
          </div>
          <div className="top-actions">
            <ThemeToggle />
            <select className="lang-select" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
              <option value="en-US">🇺🇸 {t("lang.english")}</option>
              <option value="es-MX">🇲🇽 {t("lang.spanish")}</option>
            </select>
            {APP_ENV === "uat" && (isAdministrator || isManager) && (
              <Button variant="ghost" size="icon" onClick={() => setFaceClockOpen(true)} className="text-[#E48664]" aria-label={t("attendance.faceClock")} title={t("attendance.faceClock")}>
                <ScanFace size={18} />
              </Button>
            )}
            <div className="notifications-wrap">
            <Button variant="ghost" size="icon" onClick={() => setNotificationsOpen((open) => !open)} className="text-[#E48664] relative" aria-label="Notifications">
              <Bell size={18} />
              {uberNotifications.filter((note) => !note.read).length > 0 && <span className="notification-count">{uberNotifications.filter((note) => !note.read).length}</span>}
            </Button>
            {notificationsOpen && <div className="notifications-menu"><strong>{t("notifications.title")}</strong>{uberNotifications.length === 0 ? <p>{t("notifications.empty")}</p> : uberNotifications.map((note) => <button className={note.read ? "notification-read" : ""} key={`${note.kind}-${note.id}`} onClick={() => { setTab("Orders"); setUberNotifications((previous) => previous.map((item) => item.id === note.id && item.kind === note.kind ? { ...item, read: true } : item)); setNotificationsOpen(false); }}><span>{t(note.kind === "paid" ? "notifications.customerPaid" : "notifications.uberNew", { id: note.title })}</span><small>{note.at}</small></button>)}</div>}
            </div>
            {isOverlord && <Button variant="ghost" size="icon" onClick={() => setUatSettingsOpen(true)} className="text-[#E48664]" aria-label="Settings"><Settings size={18} /></Button>}
            <Button variant="ghost" size="icon" onClick={logout} aria-label="Sign out" className="text-[#E48664] hover:text-[#E48664] hover:bg-[#E48664]/10">
              <LogOut size={18} />
            </Button>
          </div>
        </header>

        <div className="content">
          {isPrivileged && activeTab === "Overview" && <OverviewPage />}
          {isStaff && activeTab === "Orders" && <OrdersPage />}
          {isStaff && activeTab === "Checkout" && <CheckoutPage />}
          {isOverlord && activeTab === "Platform Ticket Mock" && <PlatformTicketMockPage />}
          {isAdministrator && activeTab === "Reports" && <SalesReportPage />}
          {(isAdministrator || isManager) && activeTab === "Menu Items" && <MenuItemsPage />}
          {isAdministrator && activeTab === "Menu Ingredients" && <MenuIngredientsPage />}
          {isAdministrator && activeTab === "Recipes" && <RecipesPage />}
          {isAdministrator && activeTab === "Employees" && <EmployeesPage />}
          {APP_ENV === "uat" && (isAdministrator || isManager) && activeTab === "Attendance" && <AttendancePage />}
          {isPrivileged && activeTab === "Assets" && <AssetsPage />}
          {isPrivileged && activeTab === "Quotes" && <QuotesPage />}
        </div>
        {faceClockOpen && <FaceClockPage onClose={() => setFaceClockOpen(false)} />}
        <Dialog open={uatSettingsOpen} onOpenChange={setUatSettingsOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader><DialogTitle>{t("settings.title")}</DialogTitle></DialogHeader>
            <div className="settings-dialog-list">
              {UBER_FEATURES_ENABLED && <label className="settings-row"><span>{t("settings.uberEats")}</span><span className="settings-toggle"><input type="checkbox" checked={uberEatsEnabled} onChange={(event) => toggleUberEats(event.target.checked)} /><i /></span></label>}
              <div className="invite-section"><strong>{t("settings.inviteTitle")}</strong><input value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} type="email" placeholder={t("settings.inviteEmail")} /><div className="invite-groups">{["Administrator", "Manager", "Mesero"].map((group) => <label key={group}><input type="checkbox" checked={inviteGroups.includes(group)} onChange={() => setInviteGroups((groups) => groups.includes(group) ? groups.filter((item) => item !== group) : [...groups, group])} />{group}</label>)}</div><Button size="sm" disabled={!inviteEmail || inviteGroups.length === 0} onClick={sendInvite}>{t("settings.sendInvite")}</Button>{inviteMessage && <small>{inviteMessage}</small>}</div>
            </div>
          </DialogContent>
        </Dialog>
      </section>
    </main>
  );
}
