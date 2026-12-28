import { useState, useEffect, useRef } from "react";
import { Outlet, useLocation, Link, useNavigate } from "react-router-dom";
import { isInternalAccount } from "../utils/internalAccess";
import { applyUserLanguage, userLanguage, userLocalePrefix } from "../i18n/funnelLocale";
import { deriveJourney, trackEventOnce } from "../utils/track";
import { useTranslation } from "react-i18next";
import AccountAvatar from "../pages/account/AccountAvatar";
import { accountRoleLabel } from "../pages/account/accountIdentity";
import Sidebar from "../components/Sidebar";
import LanguageSelector from "../components/LanguageSelector";
import { useAuth } from "../context/AuthContext";
import { PlanProvider } from "../context/PlanContext";
import { AiUnitsProvider } from "../context/AiUnitsContext";
import { useTheme } from "../theme/ThemeProvider";
import "../styles/crm-dashboard.css";
import "../styles/crm-page-spacing.css";
import "../styles/crm-final-spacing.css";
import { crmSpacingPage, crmFinalTopTitle } from "./crmPageSpacing";
import BottomNav from "../components/BottomNav";
import FeatureAddOns from "../components/FeatureAddOns";
import AiUnitsPurchaseModal from "../components/AiUnitsPurchaseModal";
import InviteTeamModal from "../components/InviteTeamModal";
import headlogoImgDark from "../assets/cortexa/headlogotran.png";
import headlogoImg from "../assets/cortexa/headlogo.png";

const initLucideIcons = () => {
  if (window.lucide) {
    window.lucide.createIcons();
  }
};

const getPageTitle = (pathname) => {
  const routeMap = {
    "/dashboard": "Dashboard",
    "/dashboard/leads": "Leads",
    "/dashboard/pipeline": "Pipeline",
    "/dashboard/properties": "Properties",
    "/dashboard/vacation-rentals/upload": "Vacation listing",
    "/dashboard/platform-listings": "Marketplace Listings",
    "/dashboard/va-upload": "VA Upload",
    "/dashboard/admin/listings": "Admin: Listings",
    "/dashboard/admin/dev-inbox": "Dev Inbox",
    "/dashboard/admin/users": "Admin: Users",
    "/dashboard/admin/teams": "Admin: Teams",
    "/dashboard/contacts": "Contacts",
    "/dashboard/ai-center": "AI Center",
    "/dashboard/ai-assistant": "AI Assistant",
    "/dashboard/ai-auto-reply": "AI Auto-Reply",
    "/dashboard/ai-appointment-setter": "AI Setter",
    "/dashboard/ai-qualification-rules": "AI Qualification Rules",
    "/dashboard/ai-messaging": "AI Messaging & Follow-Ups",
    "/dashboard/ai-logs": "AI Activity & Logs",
    "/dashboard/analytics": "Analytics",
    "/dashboard/team": "Team",
    "/dashboard/integrations": "Integrations",
    "/dashboard/billing": "Billing",
    "/dashboard/settings": "Settings",
    "/account/profile": "Profile",
    "/account/billing": "Billing",
    "/account/settings": "Settings",
  };

  if (routeMap[pathname]) {
    return routeMap[pathname];
  }

  for (const [route, title] of Object.entries(routeMap)) {
    if (pathname.startsWith(route + "/") || pathname === route) {
      return title;
    }
  }

  return "Dashboard";
};

export default function DashboardLayout() {
  const location = useLocation();
  const { t, i18n } = useTranslation();
  const { user, logout, refreshUser } = useAuth();
  // Login/provider responses may omit profile-only fields. Hydrate once per signed-in identity.
  const hydratedUser = useRef(null);
  useEffect(() => {
    if (!user?.id || hydratedUser.current === user.id) return;
    hydratedUser.current = user.id;
    if (!Object.prototype.hasOwnProperty.call(user, "avatarUrl")) refreshUser();
  }, [user?.id, refreshUser]);
  const { isDark, toggleTheme } = useTheme();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [workspacePanelOpen, setWorkspacePanelOpen] = useState(false);
  const [workspaceActivated, setWorkspaceActivated] = useState(false);
  useEffect(() => {
    if (!sessionStorage.getItem("crm-workspace-activated")) return;
    sessionStorage.removeItem("crm-workspace-activated");
    setWorkspaceActivated(true);
    const timer = setTimeout(() => setWorkspaceActivated(false), 5000);
    return () => clearTimeout(timer);
  }, []);
  const [accountDropdownOpen, setAccountDropdownOpen] = useState(false);
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const accountRole = String(user?.role || "").toLowerCase();
  const isAdmin = ["admin", "super_admin", "developer"].includes(accountRole);
  // Explicit internal-role revocation must not fall back to a legacy role.
  // This is navigation only; the API independently checks InternalAdminGuard.
  const devInboxRole = user?.internalRole === undefined ? accountRole : String(user.internalRole || "").toLowerCase();
  const canDevInbox = !!user?.id && user?.isInternal !== false && ["admin", "super_admin"].includes(devInboxRole);
  const navigate = useNavigate();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    const saved = localStorage.getItem('sidebarCollapsed');
    return saved ? JSON.parse(saved) : false;
  });

  // Sử dụng useRef để lưu kích thước màn hình trước đó, tránh chạy lại logic khi người dùng bấm nút thủ công
  const lastLayoutTypeRef = useRef("");

  // Paywall gate: a trial owner who has not paid cannot use the CRM — send them
  // to checkout to finish. Every non-owner role and any paid/active account pass
  // through. An empty/unknown status is never blocked (avoids locking out a payer
  // whose status is missing). A recent payment grace flag (set on checkout
  // completion) also passes, so a just-paid customer is not bounced while the
  // Paddle webhook catches up and flips payment_status to active server-side.
  useEffect(() => {
    if (!user) return;
    // Cortexa internal staff are never customers: no activation fee, no trial
    // check, no subscription check, no checkout redirect.
    if (isInternalAccount(user)) return;
    const status = String(user.paymentStatus || "").toLowerCase();
    if (status === 'paid_email_verification_pending' || String(user.accountStatus || '').toLowerCase() === 'paid_email_verification_pending') {
      navigate(`${userLocalePrefix(user)}/verify-email`, { replace: true });
      return;
    }
    // A subscription in its 14-day trial is a paid account (the backend's
    // resolveEffectivePlan treats "trialing" as paid); never bounce it to checkout.
    const paid = status === "active" || status === "paid" || status === "trialing";
    if (paid) return;
    if (user.role !== "owner") return;
    // Do not trust a browser-side payment grace flag. Access is granted only
    // after the backend reports a paid/trialing status.
    const plan = String(user.selectedPlan || "").trim();
    const prefix = userLocalePrefix(user);
    navigate(plan && plan.toLowerCase() !== 'free'
      ? `${prefix}/checkout?plan=${encodeURIComponent(plan)}`
      : `${prefix}/pricing`, { replace: true });
  }, [user, navigate, location.pathname]);

  // The CRM has no language prefix (no LocaleLayout), so after an English
  // funnel hop (/sign-in, /checkout) it would stay English. Show it in the
  // account's saved language instead; an explicit selector choice still wins.
  useEffect(() => {
    if (user) applyUserLanguage(user);
  }, [user?.id, user?.preferredLanguage]);

  // crm_opened: the first CRM render in this browser session.
  useEffect(() => {
    if (!user?.id) return;
    trackEventOnce(`crm_opened:${user.id}`, "crm_opened", {
      language: userLanguage(user) || String(i18n.language || "en").slice(0, 2),
      plan: deriveJourney(user).planTier,
    });
  }, [user?.id]);

  // Tự động kiểm tra cấu hình theme mặc định dựa trên thiết bị (chỉ kích hoạt khi thay đổi kích thước/thiết bị)
  useEffect(() => {
    if (typeof toggleTheme !== "function") return;

    const handleThemeResponsive = () => {
      const width = window.innerWidth;
      const currentLayoutType = width < 1025 ? "mobile-tablet" : "desktop";

      // Chỉ thay đổi theme tự động nếu chuyển giao diện thiết bị (ví dụ: từ Desktop co màn hình lại thành Mobile)
      if (lastLayoutTypeRef.current !== currentLayoutType) {
        lastLayoutTypeRef.current = currentLayoutType; // Lưu trạng thái hiện tại lại

        if (currentLayoutType === "mobile-tablet") {
          if (!isDark) {
            toggleTheme(); // Bắt buộc là Dark khi vào mobile/tablet lần đầu
          }
        } else {
          if (isDark) {
            toggleTheme(); // Bắt buộc là Light khi vào desktop lần đầu
          }
        }
      }
    };

    // Khởi chạy kiểm tra ngay lần mount đầu tiên
    handleThemeResponsive();

    window.addEventListener("resize", handleThemeResponsive);
    return () => window.removeEventListener("resize", handleThemeResponsive);
  }, [isDark, toggleTheme]); 

  useEffect(() => {
    localStorage.setItem('sidebarCollapsed', JSON.stringify(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    setSidebarOpen(false);
    setWorkspacePanelOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (sidebarOpen) {
      document.body.classList.add('sidebar-open');
      const scrollY = window.scrollY;
      document.body.style.top = `-${scrollY}px`;
      
      return () => {
        document.body.classList.remove('sidebar-open');
        const scrollY = document.body.style.top;
        document.body.style.top = '';
        if (scrollY) {
          window.scrollTo(0, parseInt(scrollY || '0') * -1);
        }
      };
    }
  }, [sidebarOpen]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (accountDropdownOpen && !event.target.closest('.crm-account-dropdown')) {
        setAccountDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [accountDropdownOpen]);

  const closeSidebar = () => {
    setSidebarOpen(false);
    setWorkspacePanelOpen(false);
  };

  const handleSidebarToggle = () => {
    const isMobile = window.innerWidth < 1025;
    
    if (isMobile) {
      if (sidebarOpen) closeSidebar();
      else setSidebarOpen(true);
    } else {
      setSidebarCollapsed(!sidebarCollapsed);
    }
    
    setTimeout(() => {
      if (window.lucide) {
        window.lucide.createIcons();
      }
    }, 100);
  };

  const getToggleButtonLabel = () => {
    const isMobile = window.innerWidth < 1025;
    if (isMobile) {
      return sidebarOpen ? t('nav.closeMenu') : t('nav.openMenu');
    } else {
      return sidebarCollapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar');
    }
  };

  const toggleSidebarCollapse = () => {
    setSidebarCollapsed(!sidebarCollapsed);
  };

  useEffect(() => { setWorkspacePanelOpen(false); }, [sidebarCollapsed, location.pathname]);
  const pageTitle = getPageTitle(location.pathname);
  const finalTopTitle = crmFinalTopTitle(location.pathname);
  const isConversationsPage = /^\/dashboard\/(?:whatsapp|website-conversations)\/?$/.test(location.pathname);
  const isDevInboxPage = /^\/dashboard\/admin\/dev-inbox\/?$/.test(location.pathname);

  useEffect(() => {
    initLucideIcons();
    const timer = setTimeout(initLucideIcons, 100);
    return () => clearTimeout(timer);
  }, []);

  return (
    <PlanProvider>
    <AiUnitsProvider>
    <div className={`crm-root ${sidebarCollapsed ? 'sidebar-collapsed' : ''} ${workspacePanelOpen ? 'workspace-panel-open' : ''}`}>
      <Sidebar
        isOpen={sidebarOpen} 
        onClose={closeSidebar}
        isCollapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapse}
        workspacePanelOpen={workspacePanelOpen}
        onToggleWorkspacePanel={() => { if (sidebarCollapsed) setSidebarCollapsed(false); setWorkspacePanelOpen((open) => !open); }}
        onCloseWorkspacePanel={() => setWorkspacePanelOpen(false)}
      />
      <div className="crm-main">
        {workspaceActivated && <div className="crm-workspace-success" role="status">Workspace activated successfully.</div>}
        <header className={`crm-header${isDevInboxPage ? " crm-dev-inbox-header" : isConversationsPage ? " crm-conversations-header" : finalTopTitle ? " crm-final-spacing-header" : ""}`}>
          <div className="crm-header-left">
            <button 
              className="crm-sidebar-toggle-header"
              onClick={handleSidebarToggle}
              aria-label={getToggleButtonLabel()}
              title={getToggleButtonLabel()}
            >
              <i data-lucide="menu"></i>
            </button>
            {isDevInboxPage && <h1 className="crm-dev-inbox-title">Dev Inbox</h1>}
            {isConversationsPage && <h1 className="crm-conversations-title">{t("whatsapp.conversationsTitle", {defaultValue: "Conversations"})}</h1>}
            {finalTopTitle && <h1 className="crm-final-spacing-title">{finalTopTitle.key ? t(finalTopTitle.key, {defaultValue: finalTopTitle.text}) : finalTopTitle.text}</h1>}
          </div>
          <div className="crm-header-center">
            <img src={headlogoImg} className="m-logo logo-light" alt="CORTEXA" />
            <img src={headlogoImgDark} className="m-logo logo-dark" alt="CORTEXA" />
          </div>
          <div className="crm-header-right">
            <LanguageSelector />
            <div className="crm-account-dropdown">
              <button
                className="crm-account-trigger"
                onClick={() => setAccountDropdownOpen(!accountDropdownOpen)}
                aria-label={t('nav.accountMenu')}
                aria-expanded={accountDropdownOpen}
              >
                <div className="crm-header-avatar">
                  <AccountAvatar user={user} />
                </div>
              </button>
              {accountDropdownOpen && (
                <div className="crm-account-menu">
                  <div className="crm-account-menu-header">
                    <div className="crm-account-menu-avatar">
                      <AccountAvatar user={user} />
                    </div>
                    <div className="crm-account-menu-info">
                      <div className="crm-account-menu-name">{user?.name || user?.email || t('nav.userFallback')}</div>
                      <div className="crm-account-menu-role">{accountRoleLabel(user)}</div>
                    </div>
                  </div>
                  <div className="crm-account-menu-divider"></div>
                  <Link 
                    to="/account/profile" 
                    className="crm-account-menu-item"
                    onClick={() => setAccountDropdownOpen(false)}
                  >
                    {t('header.profile')}
                  </Link>
                  <Link
                    to="/account/billing"
                    className="crm-account-menu-item"
                    onClick={() => setAccountDropdownOpen(false)}
                  >
                    {t('header.billing')}
                  </Link>
                  <div className="crm-account-menu-divider"></div>
                  <div className="crm-theme-toggle-wrap">
                    <span className="crm-theme-toggle-label">{t('header.theme') || 'Theme'}</span>
                    <button
                      type="button"
                      className="crm-theme-toggle"
                      onClick={toggleTheme}
                      role="switch"
                      aria-checked={isDark}
                      aria-label={isDark ? t('nav.switchToLight') : t('nav.switchToDark')}
                    >
                      <span className={`crm-theme-option ${!isDark ? 'active' : ''}`}>{t('header.light') || 'Light'}</span>
                      <span className={`crm-theme-option ${isDark ? 'active' : ''}`}>{t('header.dark') || 'Dark'}</span>
                    </button>
                  </div>
                  {canDevInbox && !isAdmin && (
                    <>
                      <div className="crm-account-menu-divider"></div>
                      <Link to="/dashboard/admin/dev-inbox" className="crm-account-menu-item" onClick={() => setAccountDropdownOpen(false)}>Dev Inbox</Link>
                    </>
                  )}
                  {isAdmin && (
                    <>
                      <div className="crm-account-menu-divider"></div>
                      <button
                        type="button"
                        className="crm-account-menu-item"
                        onClick={() => setAdminMenuOpen((o) => !o)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          width: '100%',
                        }}
                      >
                        <span>{t('nav.admin')}</span>
                        <span style={{ fontSize: 11, color: '#9ca3af' }}>
                          {adminMenuOpen ? '▾' : '▸'}
                        </span>
                      </button>
                      {adminMenuOpen && (
                        <div style={{ paddingLeft: 14 }}>
                          <Link
                            to="/dashboard/admin/customers"
                            className="crm-account-menu-item"
                            onClick={() => setAccountDropdownOpen(false)}
                          >
                            {t('nav.adminCustomers') || 'Customers'}
                          </Link>
                          {canDevInbox && (
                            <Link to="/dashboard/admin/dev-inbox" className="crm-account-menu-item" onClick={() => setAccountDropdownOpen(false)}>Dev Inbox</Link>
                          )}
                          <Link
                            to="/dashboard/admin/marketplace/bank-transfers"
                            className="crm-account-menu-item"
                            onClick={() => setAccountDropdownOpen(false)}
                          >
                            Bank Transfers · Marketplace & Charts
                          </Link>
                          <Link
                            to="/dashboard/admin/billing-calendar"
                            className="crm-account-menu-item"
                            onClick={() => setAccountDropdownOpen(false)}
                          >
                            {t('nav.billingCalendar') || 'Billing Calendar'}
                          </Link>
                          <Link
                            to="/dashboard/admin/listings"
                            className="crm-account-menu-item"
                            onClick={() => setAccountDropdownOpen(false)}
                          >
                            {t('nav.listings')}
                          </Link>
                          <Link
                            to="/dashboard/admin/users"
                            className="crm-account-menu-item"
                            onClick={() => setAccountDropdownOpen(false)}
                          >
                            {t('nav.users')}
                          </Link>
                          {/*<Link
                            to="/dashboard/admin/teams"
                            className="crm-account-menu-item"
                            onClick={() => setAccountDropdownOpen(false)}
                          >
                            {t('nav.teams')}
                          </Link>
                          {/* Kept until the new Customers page is verified, then retired. 
                          <Link
                            to="/dashboard/admin/signups"
                            className="crm-account-menu-item"
                            onClick={() => setAccountDropdownOpen(false)}
                          >
                            {t('nav.adminSignups')}
                          </Link>*/}
                          <Link
                            to="/dashboard/admin/plans"
                            className="crm-account-menu-item"
                            onClick={() => setAccountDropdownOpen(false)}
                          >
                            {t('nav.adminPlans')}
                          </Link>
                        </div>
                      )}
                    </>
                  )}
                  <div className="crm-account-menu-divider"></div>
                  <button className="crm-account-menu-item" onClick={logout}>
                    {t('header.logout')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main data-crm-spacing={crmSpacingPage(location.pathname)} className={`crm-content ${location.pathname === '/dashboard' ? 'dashboard-content-dark' : ''} ${isDevInboxPage ? 'di-crm-content' : ''}`}>
          <Outlet />
        </main>
        <BottomNav
          onToggleSidebar={handleSidebarToggle}
          currentTab={location.pathname}
          setCurrentTab={(route) => navigate(route)}
        />
      </div>
    </div>
    <FeatureAddOns />
    <AiUnitsPurchaseModal />
    <InviteTeamModal />
    </AiUnitsProvider>
    </PlanProvider>
  );
}