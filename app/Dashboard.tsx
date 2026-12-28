"use client";

import { useState, useEffect, useRef } from "react";
import { fetchOrders, getUberEatsEnabled, setUberEatsEnabled, type Order } from "./lib/dynamodb";
import { useAuth } from "./auth/AuthProvider";
import { useTranslation } from "./i18n/LanguageProvider";
import { ThemeToggle } from "./ThemeToggle";
import { startScreensaver } from "./Screensaver";
import { UBER_FEATURES_ENABLED } from "./lib/features";
import { OverviewPage } from "./pages/OverviewPage";
import { MenuItemsPage } from "./pages/MenuItemsPage";
import { MenuIngredientsPage } from "./pages/MenuIngredientsPage";
import { PromotionsPage } from "./pages/PromotionsPage";
import { MenuCategoriesPage } from "./pages/MenuCategoriesPage";
import { CheckoutPage } from "./pages/CheckoutPage";
import { OrdersPage } from "./pages/OrdersPage";
import { EmployeesPage } from "./pages/EmployeesPage";
import { SalesReportPage } from "./pages/SalesReportPage";
import { TipsReportPage } from "./pages/TipsReportPage";
import { DishSalesReportPage } from "./pages/DishSalesReportPage";
import { RecipesPage } from "./pages/RecipesPage";
import { AssetsPage } from "./pages/AssetsPage";
import { QuotesPage } from "./pages/QuotesPage";
import { PurchasesPage } from "./pages/PurchasesPage";
import { PrintQueuePage } from "./pages/PrintQueuePage";
import { fetchPrintAlerts, type PrintAlert } from "./lib/printQueueApi";
import { ageParts } from "./lib/printQueueFormat";
import { authedFetch } from "./lib/apiFetch";
import { OfflineSupport } from "./OfflineSupport";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from "@/components/ui/tooltip";
import {
  LayoutDashboard,
  UtensilsCrossed,
  Carrot,
  Tags,
  BadgePercent,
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
  Coins,
  ChevronDown,
  Briefcase,
  Soup,
  MonitorPause,
  Printer,
  ShoppingBasket,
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
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const validTabs = ["Overview", "Orders", "Checkout", "Overall Sales", "Dish Sales", "Tips", "Menu Items", "Menu Ingredients", "Recipes", "Menu Categories", "Promotions", "Employees", "Assets", "Quotes", "Expense Control", "Print Queue"];

  function getTabFromHash(): string {
    if (typeof window === "undefined") return "Overview";
    const hash = window.location.hash.slice(1).replace(/-/g, " ");
    // "#reports" was the old address of the Overall Sales page.
    if (hash.toLowerCase() === "reports") return "Overall Sales";
    // "#purchases" was the old address of the Expense Control page.
    if (hash.toLowerCase() === "purchases") return "Expense Control";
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
  // Print queue alerts are conditions that hold right now, not events, so they replace each other on every poll.
  const [printAlerts, setPrintAlerts] = useState<{ alerts: PrintAlert[]; at: number }>({ alerts: [], at: 0 });
  const [seenPrintAlerts, setSeenPrintAlerts] = useState<Set<string>>(new Set());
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
  // Print Queue is open to Administrator, Manager and Overlord (Overlord is not implied by isAdministrator).
  const canViewPrintQueue = isAdministrator || isManager || isOverlord;
  useEffect(() => {
    if (!canViewPrintQueue) return;
    let active = true;
    const controller = new AbortController();
    const poll = () => {
      if (document.hidden) return;
      fetchPrintAlerts(controller.signal)
        .then((alerts) => { if (active) setPrintAlerts({ alerts, at: Date.now() }); })
        // A failed poll keeps the alerts already shown; the Print Queue page reports load errors itself.
        .catch(() => undefined);
    };
    poll();
    const timer = window.setInterval(poll, 10_000);
    return () => { active = false; controller.abort(); window.clearInterval(timer); };
  }, [canViewPrintQueue]);
  const unseenPrintAlerts = printAlerts.alerts.filter((alert) => !seenPrintAlerts.has(alert.key));
  const printAlertText = (alert: PrintAlert) => {
    const { unit, n } = ageParts(printAlerts.at - Date.parse(alert.since));
    return t(`notifications.print.${alert.kind}`, { count: String(alert.count), age: t(`printQueue.${unit}`, { n: String(n) }) });
  };

  // Managers and Meseros get the day-to-day pages (Orders, Checkout); admin-only pages need Administrator/Overlord.
  const isStaff =
    isPrivileged ||
    (user?.groups?.some((g) => g === "Manager" || g === "Mesero") ?? false);

  const allNavItems = [
    { key: "Overview", label: t("nav.overview"), icon: LayoutDashboard, public: false },
    { key: "Orders", staff: true, label: t("nav.orders"), icon: ClipboardList, public: false },
    { key: "Checkout", staff: true, label: t("nav.checkout"), icon: ShoppingCart, public: false },
    { key: "Dish Sales", group: "Reports", administrator: true, label: t("nav.dishSales"), icon: Soup, public: false },
    { key: "Tips", group: "Reports", administrator: true, label: t("nav.tips"), icon: Coins, public: false },
    { key: "Overall Sales", group: "Reports", administrator: true, label: t("nav.overallSales"), icon: BarChart3, public: false },
    // Items with a group are nested under that group in the sidebar ("Menu", "Reports" or "Management").
    { key: "Menu Items", group: "Menu", administrator: true, manager: true, label: t("nav.menuItems"), icon: Soup, public: false },
    { key: "Menu Ingredients", group: "Menu", administrator: true, label: t("nav.menuIngredients"), icon: Carrot, public: false },
    { key: "Menu Categories", group: "Menu", administrator: true, label: t("nav.menuCategories"), icon: Tags, public: false },
    { key: "Recipes", group: "Menu", administrator: true, label: t("nav.recipes"), icon: ClipboardList, public: false },
    { key: "Promotions", group: "Menu", administrator: true, manager: true, label: t("nav.promotions"), icon: BadgePercent, public: false },
    { key: "Employees", group: "Management", administrator: true, label: t("nav.employees"), icon: Users, public: false },
    { key: "Assets", group: "Management", label: t("nav.assets"), icon: Package, public: false },
    { key: "Quotes", group: "Management", label: t("nav.quotes"), icon: FileText, public: false },
    { key: "Expense Control", group: "Management", administrator: true, label: t("nav.purchases"), icon: ShoppingBasket, public: false },
    { key: "Print Queue", group: "Management", printQueue: true, label: t("nav.printQueue"), icon: Printer, public: false },
  ];

  const navItems = allNavItems.filter((item) =>
    ("printQueue" in item && item.printQueue ? canViewPrintQueue : false) ||
    item.public || (item.administrator && (isAdministrator || (item.manager && isManager))) || (!("printQueue" in item) && !item.administrator && (isPrivileged || (item.staff && isStaff)))
  );

  // If the requested tab isn't allowed for this user, fall back to their first available tab.
  const activeTab = navItems.some((i) => i.key === tab) ? tab : navItems[0]?.key ?? tab;
  // Sidebar entries: grouped pages nest under one parent that stays open while one of its pages is active.
  // Pages inside a group are sorted alphabetically by label, except Menu, which has a fixed order.
  type NavLeaf = (typeof navItems)[number];
  type SidebarEntry =
    | { kind: "item"; key: string; label: string; item: NavLeaf }
    | { kind: "group"; key: string; label: string; icon: typeof UtensilsCrossed; children: NavLeaf[] };
  const byLabel = (x: { label: string }, y: { label: string }) => x.label.localeCompare(y.label, lang);
  const groupMeta: Record<string, { label: string; icon: typeof UtensilsCrossed }> = {
    Menu: { label: t("nav.menu"), icon: UtensilsCrossed },
    Reports: { label: t("nav.reports"), icon: BarChart3 },
    Management: { label: t("nav.management"), icon: Briefcase },
  };
  const sidebarEntries: SidebarEntry[] = [];
  for (const item of navItems) {
    const group = "group" in item ? item.group : undefined;
    if (!group) {
      sidebarEntries.push({ kind: "item", key: item.key, label: item.label, item });
      continue;
    }
    const existing = sidebarEntries.find((e) => e.kind === "group" && e.key === group);
    if (existing && existing.kind === "group") existing.children.push(item);
    else sidebarEntries.push({ kind: "group", key: group, ...groupMeta[group], children: [item] });
  }
  const menuOrder = ["Menu Items", "Menu Ingredients", "Recipes", "Menu Categories", "Promotions"];
  for (const entry of sidebarEntries) {
    if (entry.kind !== "group") continue;
    if (entry.key === "Menu") entry.children.sort((a, b) => menuOrder.indexOf(a.key) - menuOrder.indexOf(b.key));
    else entry.children.sort(byLabel);
  }
  // Top-level entries keep their defined order, except Management and then Reports, which always go last.
  for (const last of ["Management", "Reports"]) {
    const at = sidebarEntries.findIndex((e) => e.kind === "group" && e.key === last);
    if (at >= 0) sidebarEntries.push(...sidebarEntries.splice(at, 1));
  }
  // The collapsed (icon-only) sidebar has no room for groups, so it shows every page in the same order as the open one.
  const collapsedItems = sidebarEntries.flatMap((e) => (e.kind === "group" ? e.children : [e.item]));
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
            {sidebarOpen ? sidebarEntries.map((entry) => {
              if (entry.kind === "item") {
                const Icon = entry.item.icon;
                return (
                  <button key={entry.key} className={activeTab === entry.key ? "nav-item active" : "nav-item"} onClick={() => setTab(entry.key)}>
                    <span className="nav-icon"><Icon size={18} /></span>
                    {entry.label}
                  </button>
                );
              }
              const Icon = entry.icon;
              const active = entry.children.some((c) => c.key === activeTab);
              const isOpen = Boolean(openGroups[entry.key]) || active;
              return (
                <div key={entry.key} className="nav-group">
                  <button
                    className={active ? "nav-item active" : "nav-item"}
                    onClick={() => setOpenGroups((open) => ({ ...open, [entry.key]: !isOpen }))}
                    aria-expanded={isOpen}
                  >
                    <span className="nav-icon"><Icon size={18} /></span>
                    {entry.label}
                    <ChevronDown size={16} className={`nav-chevron ${isOpen ? "nav-chevron-open" : ""}`} />
                  </button>
                  {isOpen && entry.children.map((child) => {
                    const ChildIcon = child.icon;
                    return (
                      <button key={child.key} className={activeTab === child.key ? "nav-item nav-sub active" : "nav-item nav-sub"} onClick={() => setTab(child.key)}>
                        <span className="nav-icon"><ChildIcon size={16} /></span>
                        {child.label}
                      </button>
                    );
                  })}
                </div>
              );
            }) : collapsedItems.map((item) => {
              const Icon = item.icon;
              return (
                <Tooltip key={item.key}>
                  <TooltipTrigger
                    render={
                      <button className={activeTab === item.key ? "nav-item active" : "nav-item"} onClick={() => setTab(item.key)} title={item.label}>
                        <span className="nav-icon"><Icon size={18} /></span>
                      </button>
                    }
                  />
                  <TooltipContent side="right">{item.label}</TooltipContent>
                </Tooltip>
              );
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
            <button type="button" className="theme-toggle" onClick={startScreensaver} title={t("theme.screensaver")} aria-label={t("theme.screensaver")}>
              <MonitorPause size={18} />
            </button>
            <ThemeToggle />
            <select className="lang-select" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
              <option value="en-US">🇺🇸 {t("lang.english")}</option>
              <option value="es-MX">🇲🇽 {t("lang.spanish")}</option>
            </select>
            <div className="notifications-wrap">
            <Button variant="ghost" size="icon" onClick={() => setNotificationsOpen((open) => !open)} className="text-[#E48664] relative" aria-label="Notifications">
              <Bell size={18} />
              {uberNotifications.filter((note) => !note.read).length + unseenPrintAlerts.length > 0 && <span className="notification-count">{uberNotifications.filter((note) => !note.read).length + unseenPrintAlerts.length}</span>}
            </Button>
            {notificationsOpen && <div className="notifications-menu"><strong>{t("notifications.title")}</strong>{printAlerts.alerts.map((alert) => <button className={seenPrintAlerts.has(alert.key) ? "notification-alert notification-read" : "notification-alert"} key={alert.key} onClick={() => { setTab("Print Queue"); setSeenPrintAlerts((previous) => new Set(previous).add(alert.key)); setNotificationsOpen(false); }}><span>{printAlertText(alert)}</span></button>)}{uberNotifications.length === 0 && printAlerts.alerts.length === 0 ? <p>{t("notifications.empty")}</p> : uberNotifications.map((note) => <button className={note.read ? "notification-read" : ""} key={`${note.kind}-${note.id}`} onClick={() => { setTab("Orders"); setUberNotifications((previous) => previous.map((item) => item.id === note.id && item.kind === note.kind ? { ...item, read: true } : item)); setNotificationsOpen(false); }}><span>{t(note.kind === "paid" ? "notifications.customerPaid" : "notifications.uberNew", { id: note.title })}</span><small>{note.at}</small></button>)}</div>}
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
          {isAdministrator && activeTab === "Overall Sales" && <SalesReportPage />}
          {isAdministrator && activeTab === "Dish Sales" && <DishSalesReportPage />}
          {isAdministrator && activeTab === "Tips" && <TipsReportPage />}
          {(isAdministrator || isManager) && activeTab === "Menu Items" && <MenuItemsPage />}
          {isAdministrator && activeTab === "Menu Ingredients" && <MenuIngredientsPage />}
          {isAdministrator && activeTab === "Menu Categories" && <MenuCategoriesPage />}
          {isAdministrator && activeTab === "Recipes" && <RecipesPage />}
          {(isAdministrator || isManager) && activeTab === "Promotions" && <PromotionsPage />}
          {isAdministrator && activeTab === "Employees" && <EmployeesPage />}
          {isPrivileged && activeTab === "Assets" && <AssetsPage />}
          {isPrivileged && activeTab === "Quotes" && <QuotesPage />}
          {isAdministrator && activeTab === "Expense Control" && <PurchasesPage />}
          {canViewPrintQueue && activeTab === "Print Queue" && <PrintQueuePage />}
        </div>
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
