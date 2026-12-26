import { captureTaboolaClick } from "./utils/taboola";
import React, { useEffect, useRef } from "react";
import ProductBillingPlans from "./pages/ProductBillingPlans";
import Landing from "./pages/landing/Landing";
import CRMDemo from "./pages/demo/CRMDemo";

import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useParams,
  useLocation,
  Outlet,
} from "react-router-dom";
import {
  trackEvent,
  initAnalytics,
  captureClickIds,
  setUserJourney,
} from "./utils/track";
import ThemeProvider from "./theme/ThemeProvider";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { applyHead } from "./seo/head";
import { NotificationProvider } from "./context/NotificationContext";
import NotificationToast from "./components/NotificationToast";
import ExitIntentOffer from "./components/ExitIntentOffer";
import LanguageAutoDetect, {
  pendingHomeRedirect,
} from "./components/LanguageAutoDetect";
import TrackDebugPanel from "./components/TrackDebugPanel";
import ProtectedRoute from "./components/ProtectedRoute";
import ChartsLaunch from "./pages/charts/ChartsLaunch";
import VaRouteGuard from "./components/VaRouteGuard";
import FeatureRoute from "./components/FeatureRoute";
import DashboardLayout from "./layouts/DashboardLayout";
import "./i18n/config";
import {
  LegacyPropertyRedirect,
  LegacyLeadRedirect,
} from "./components/LegacyRedirect";
import SignIn from "./pages/auth/SignIn";
import SignUp from "./pages/auth/SignUp";
import SignUpDev from "./pages/auth/SignUpDev";
import ForgotPassword from "./pages/auth/ForgotPassword";
import ResetPassword from "./pages/auth/ResetPassword";
import AcceptInvite from "./pages/team/AcceptInvite";
import ActivateFree from "./pages/common/ActivateFree";


import Leads from "./pages/leads/LeadsList";
import PropertiesList from "./pages/properties/PropertiesList";
import PropertyForm from "./pages/properties/PropertyForm";
import PropertyDetail from "./pages/properties/PropertyDetail";
import LeadsList from "./pages/leads/LeadsList";
import LeadDetail from "./pages/leads/LeadDetail";
import Pipeline from "./pages/pipeline/Pipeline";
import Properties from "./pages/properties/PropertiesList";
import Contacts from "./pages/contacts/Contacts";

import CardRedirect from "./pages/common/CardRedirect";
import Privacy from "./pages/common/Privacy";
import Refund from "./pages/common/Refund";
import Terms from "./pages/common/Terms";
import Cancellation from "./pages/common/Cancellation";
import Contact from "./pages/common/Contact";
import HelpCenter from "./pages/common/HelpCenter";
import About from "./pages/common/About";
import Support from "./pages/common/Support";
import CityPage from "./pages/common/CityPage";
import CountryPage from "./pages/common/CountryPage";

import Pricing from "./pages/common/Pricing";
import EmpezarEcuador from "./pages/common/EmpezarEcuador";
import Trial from "./pages/common/Trial";
import CheckoutPage from "./pages/checkout/CheckoutPage";
import NuveiLinkToPay from "./pages/admin/NuveiLinkToPay";
import EditorialFunnel from "./pages/editorial/EditorialFunnel";
import EditorialFunnelEs from "./pages/editorial/EditorialFunnelEs";
import EditorialFunnelPt from "./pages/editorial/EditorialFunnelPt";
import EditorialBusinessAI from "./pages/editorial/EditorialBusinessAI";
import EditorialBusinessAIEs from "./pages/editorial/EditorialBusinessAIEs";
import EditorialBusinessAIPt from "./pages/editorial/EditorialBusinessAIPt";
import LocaleLayout from "./components/LocaleLayout";
import ConfirmedPayment from "./pages/checkout/ConfirmedPayment";
import PaymentSuccess from "./pages/checkout/PaymentSuccess";
import Onboarding from "./pages/checkout/Onboarding";
import EmailVerificationPage from "./pages/auth/EmailVerificationPage";

import CortexaAISetup from "./pages/ai-center/CortexaAISetup";
import SetupHome from "./pages/setup/SetupHome";
import CustomerEntryPoints from "./pages/setup/CustomerEntryPoints";
import BusinessPhoneSetup from "./pages/setup/BusinessPhoneSetup";
import TestLaunchSetup from "./pages/setup/TestLaunchSetup";
import SetupAssistance from "./pages/setup/SetupAssistance";

import CortexaAI from "./pages/ai-center/CortexaAI";
import AIAgentWorkspace from "./pages/ai-center/AIAgentWorkspace";
import AICenterOverview from "./pages/ai-center/AICenterOverview";
import AIAutoReply from "./pages/ai-center/AIAutoReply";
import AIAppointmentSetter from "./pages/ai-center/AIAppointmentSetter";
import AIQualificationRules from "./pages/ai-center/AIQualificationRules";
import AIMessaging from "./pages/ai-center/AIMessaging";
import AIActivityLogs from "./pages/ai-center/AIActivityLogs";
import AIAssistant from "./pages/ai-assistant/AIAssistant";
import Analytics from "./pages/dashboard/Analytics";
import Team from "./pages/team/Team";
import SalesWorkspace from "./pages/sales/SalesWorkspace";
import BusinessSuite from "./pages/business-suite/BusinessSuite";
import InsuranceWorkspace from "./pages/insurance/InsuranceWorkspace";
import FinancialServicesWorkspace from "./pages/financial/FinancialServicesWorkspace";
import CustomerServiceWorkspace from "./pages/customer-service/CustomerServiceWorkspace";
import MarketingWorkspace from "./pages/marketing/MarketingWorkspace";
import ProjectWorkspace from "./pages/projects/ProjectWorkspace";
import WorkspaceGate from "./components/WorkspaceGate";
import ECommerceWorkspace from "./pages/ecommerce/ECommerceWorkspace";
import Integrations from "./pages/integrations/Integrations";
import WebhooksPage from "./pages/integrations/WebhooksPage";
import EmailProviderPage from "./pages/integrations/EmailProviderPage";
import ZapierPage from "./pages/integrations/ZapierPage";
import {
  WhatsAppPrimaryRoute,
  WhatsAppQrRoute,
} from "./components/WhatsAppRoute";
import Instagram from "./pages/instagram/Instagram";
import CalendarPage from "./pages/calendar/CalendarPage";
import Profile from "./pages/account/Profile";
import AccountBilling from "./pages/account/Billing";
import AccountSettings from "./pages/account/Settings";
import Listings from "./pages/listings/Listings";
import ListingDetail from "./pages/listings/ListingDetail";
import VacationRentalsSearch from "./pages/vacation-rentals/VacationRentalsSearch";
import VacationRentalsSearchDetail from "./pages/vacation-rentals/VacationRentalsSearchDetail";
import VacationRentalsUpload from "./pages/vacation-rentals/VacationRentalsUpload";
import View from "./pages/view/View";
import PlatformListings from "./pages/platform/PlatformListings";
import VaUpload from "./pages/va/VaUpload";
import AdminListings from "./pages/admin/AdminListings";
import AdminUsers from "./pages/admin/AdminUsers";
import AdminSignups from "./pages/admin/AdminSignups";
import AdminCustomers from "./pages/admin/AdminCustomers";
import { AdminDevInbox, DeveloperDevInbox } from "./pages/admin/dev-inbox/DevInbox";
import AdminTeams from "./pages/admin/AdminTeams";
import AdminPlans from "./pages/admin/AdminPlans";
import DashboardIndexRedirect from "./components/DashboardIndexRedirect";
import GoogleDrivePage from "./pages/integrations/GoogleDrivePage";
import InstagramPage from "./pages/integrations/InstagramPage";
import CrmImportPage from "./pages/integrations/CrmImportPage";
import CsvLeadImportPage from "./pages/integrations/CsvLeadImportPage";
import PropertyFeedPage from "./pages/integrations/PropertyFeedPage";
import MakePage from "./pages/integrations/MakePage";
import GoogleAdsPage from "./pages/integrations/GoogleAdsPage";
import ApiAccessPage from "./pages/integrations/ApiAccessPage";
import MlsIdxPage from "./pages/integrations/MlsIdxPage";
import TiktokPage from "./pages/integrations/TiktokPage";
import AppointmentPage from "./pages/integrations/AppointmentPage";
import TeamMembersPage from "./pages/team/TeamMembersPage";
import TeamAIInsightsPage from "./pages/team/TeamAIInsightsPage";
import TeamPerformancePage from "./pages/team/TeamPerformancePage";
import TeamActivityPage from "./pages/team/TeamActivityPage";
import TeamNotificationsPage from "./pages/team/TeamNotificationsPage";
import TeamManagePage from "./pages/team/TeamManagePage";
import TeamPendingInvitesPage from "./pages/team/TeamPendingInvitesPage";
import WebsiteConversations from "./pages/whatsapp/WebsiteConversations";
import WhatsAppPage from "./pages/whatsapp/WhatsAppPage";
import LeadGeneratorPage from "./pages/generator/LeadGeneratorPage";
import LeadGeneratorGate from "./pages/generator/LeadGeneratorGate";
import SetupGuidePage from "./pages/common/SetupGuidePage";
import IntegrationsPage from "./pages/common/IntegrationsPage";
import FeaturesPage from "./pages/common/FeaturesPage";
import AdminBillingCalendar from "./pages/admin/AdminBillingCalendar";
import UnifiedBankTransferApprovals from "./pages/admin/UnifiedBankTransferApprovals";
import AestheticWellnessWorkspace from "./pages/aesthetic-wellness/AestheticWellnessWorkspace";
import AestheticConsultations from "./pages/aesthetic-wellness/AestheticConsultations";
import AestheticClients from "./pages/aesthetic-wellness/AestheticClients";
import AestheticClientProfile from "./pages/aesthetic-wellness/AestheticClientProfile";
import WebSolutions from "./pages/web-solutions/WebSolutions";
import WebSolutionsCheckout from "./pages/web-solutions/WebSolutionsCheckout";
import FreeWebsiteReview from "./pages/web-solutions/FreeWebsiteReview";
import ClinicMedicalWorkspace from "./pages/clinic-medical/ClinicMedicalWorkspace";
import ClinicPatients from "./pages/clinic-medical/ClinicPatients";
import ClinicPatientProfile from "./pages/clinic-medical/ClinicPatientProfile";
import ClinicalConsultation from "./pages/clinic-medical/ClinicalConsultation";
import {
  EcommerceAuthProvider,
  EcommerceProtectedRoute,
  EcommerceLanding,
  EcommercePricing,
  EcommerceLogin,
  EcommerceSignup,
  EcommerceForgotPassword,
  EcommerceResetPassword,
  EcommerceCheckout,
  EcommerceAppLayout,
  EcommerceDashboard,
  EcommerceSubscriptions,
  EcommerceIntegrations,
  EcommerceTerms,
} from "./pages/ecommerce-product/EcommerceProduct";

function VacationUploadPublicRedirect() {
  const { id } = useParams();
  return <Navigate to={`/dashboard/vacation-rentals/upload/${id}`} replace />;
}

// Portuguese moved from /pt-br to /pt. Permanently forward the whole old prefix,
// preserving the sub-path, query string, and hash so bookmarks and ad links keep
// working: /pt-br -> /pt, /pt-br/pricing?x=1 -> /pt/pricing?x=1.
function PtBrRedirect() {
  const location = useLocation();
  const rest = location.pathname.replace(/^\/pt-br/, "");
  return (
    <Navigate to={`/pt${rest}${location.search}${location.hash}`} replace />
  );
}

// Root route handler - shows sign-in or redirects to dashboard
function RootRoute() {
  // eslint-disable-next-line no-unused-vars
  const { isAuthenticated, user } = useAuth();

  // No splash here: AuthProvider already gates rendering while a session is
  // being resolved, so "/" renders the landing page directly.

  // if (isAuthenticated()) {
  // const role = user?.role?.toLowerCase?.() || user?.role;
  // if (role === 'va') return <Navigate to="/dashboard/properties" replace />;
  // if (role === 'va_uploader') return <Navigate to="/dashboard/va-upload" replace />;
  // if (role === 'super_admin' || role === 'admin') return <Navigate to="/dashboard/admin/listings" replace />;
  // if (role === 'user') return <Navigate to="/dashboard/platform-listings" replace />;
  // return <Navigate to="/dashboard/whatsapp" replace />;
  // }
  return <Landing />;
  // Not authenticated - show sign-in
  return <Navigate to="/sign-in" replace />;
}

// The public marketing + funnel + legal pages, generated once per locale so
// English lives at the root, Spanish under /es, and Portuguese under /pt.
function publicRoutes(prefix) {
  const p = prefix ? `/${prefix}` : "";
  return (
    <>
      <Route path={p || "/"} element={<RootRoute />} />
      {/* Printed business card: marks the visit, then sends the visitor to the
          normal landing page like any other visitor. */}
      <Route path={`${p}/card`} element={<CardRedirect />} />
      <Route path={`${p}/sign-in`} element={<SignIn variant="crm" />} />
      <Route path={`${p}/sign-up`} element={<SignUp />} />
      <Route path={`${p}/forgot-password`} element={<ForgotPassword />} />
      <Route path={`${p}/reset-password`} element={<ResetPassword />} />
      <Route path={`${p}/privacy-policy`} element={<Privacy />} />
      <Route path={`${p}/refund-policy`} element={<Refund />} />
      <Route path={`${p}/terms`} element={<Terms />} />
      <Route path={`${p}/cancellation`} element={<Cancellation />} />
      <Route path={`${p}/contact`} element={<Contact />} />
      <Route path={`${p}/help`} element={<HelpCenter />} />
      <Route path={`${p}/about`} element={<About />} />
      <Route path={`${p}/support`} element={<Support />} />
      <Route path={`${p}/features`} element={<FeaturesPage />} />
      <Route path={`${p}/integrations`} element={<IntegrationsPage />} />
      <Route path={`${p}/setup-guide`} element={<SetupGuidePage />} />
      <Route path={`${p}/pricing`} element={<Pricing />} />
      {prefix === "es-ec" && <Route path={`${p}/empezar`} element={<EmpezarEcuador />} />}
      {/* The editorial exists in all three languages, and the language comes
          from the address like every other public page: /editorial/..., then
          /es/editorial/... and /pt/editorial/.... The older addresses that
          carried the language as a suffix are redirected to these. */}
      <Route
        path={`${p}/editorial/the-end-of-legacy-crm`}
        element={
          prefix === "pt" ? (
            <EditorialFunnelPt />
          ) : prefix === "es" || prefix === "es-ec" ? (
            <EditorialFunnelEs />
          ) : (
            <EditorialFunnel />
          )
        }
      />
      <Route path={`${p}/web-solutions`} element={<WebSolutions />} />

      <Route
        path="/web-solutions/checkout"
        element={<WebSolutionsCheckout />}
      />
      <Route path="/web-solutions/free-review" element={<FreeWebsiteReview />} />
      {/* The business article, the same way: the address carries the language.
          The old suffix addresses are redirected to these. */}
      <Route
        path={`${p}/editorial/business`}
        element={
          prefix === "pt" ? (
            <EditorialBusinessAIPt />
          ) : prefix === "es" || prefix === "es-ec" ? (
            <EditorialBusinessAIEs />
          ) : (
            <EditorialBusinessAI />
          )
        }
      />
      <Route path={`${p}/trial`} element={<Trial />} />
      <Route path={`${p}/checkout`} element={<CheckoutPage />} />
      <Route path={`${p}/checkout-business-offer`} element={<Navigate to={`${p}/checkout?plan=team`} replace />} />
      <Route path={`${p}/checkout/success`} element={<ConfirmedPayment />} />
      <Route path={`${p}/payment-success`} element={<PaymentSuccess />} />
      <Route path={`${p}/verify-email`} element={<EmailVerificationPage />} />
      <Route path={`${p}/onboarding`} element={<Onboarding />} />
    </>
  );
}

function AppRoutes() {
  return (
    <Routes>
        <Route path="/charts/open" element={<ChartsLaunch />} />
        <Route path="/crm-demo" element={<CRMDemo />} />

      {/* Public site — English at root, Spanish at /es, Portuguese at /pt.
          The URL decides the language; LocaleLayout sets it + hreflang/canonical. */}
      <Route element={<LocaleLayout code="en" />}>{publicRoutes("")}</Route>
      <Route element={<LocaleLayout code="es" />}>{publicRoutes("es")}</Route>
      {/* Ecuador is an explicit campaign market. It uses Spanish content but keeps
          its own URL namespace all the way through signup and checkout. */}
      <Route element={<LocaleLayout code="es" />}>{publicRoutes("es-ec")}</Route>
      <Route element={<LocaleLayout code="pt" />}>{publicRoutes("pt")}</Route>

      {/* Old-URL redirects (keep existing links working). Portuguese moved from
          /pt-br to /pt; the legacy editorial route was renamed. */}
      <Route path="/pt-br" element={<PtBrRedirect />} />
      <Route path="/pt-br/*" element={<PtBrRedirect />} />
      <Route
        path="/why-legacy-crm"
        element={<Navigate to="/editorial/the-end-of-legacy-crm" replace />}
      />

      <Route path="/sign-up-dev" element={<SignUpDev />} />

      {/* Team invitation accept (public, locale-independent, like /reset-password) */}
      <Route path="/accept-invite" element={<AcceptInvite />} />

      {/* Free-plan recovery-email CTA (public; secure single-use token in the URL) */}
      <Route path="/activate-free" element={<ActivateFree />} />

      <Route path="/internal/sign-in" element={<SignIn variant="internal" />} />
      <Route path="/team/sign-in" element={<SignIn variant="internal" />} />

      {/* Public Listings (no auth required) — /buy = sale, /rent = rent, /listings = browse */}
      <Route path="/buy" element={<Listings />} />
      <Route path="/rent" element={<Listings />} />
      <Route path="/listings" element={<Listings />} />
      <Route path="/listings/:id" element={<ListingDetail />} />
      <Route
        path="/vacation-rentals/search"
        element={<VacationRentalsSearch />}
      />
      <Route
        path="/vacation-rentals/search/:id"
        element={<VacationRentalsSearchDetail />}
      />
      <Route
        path="/vacation-rentals/upload"
        element={<Navigate to="/dashboard/vacation-rentals/upload" replace />}
      />
      <Route
        path="/vacation-rentals/upload/:id"
        element={<VacationUploadPublicRedirect />}
      />
      {/* Tokenized webview link from WhatsApp property card */}
      <Route path="/view" element={<View />} />

      <Route path="/product-plans" element={<ProductBillingPlans />} />

      {/* Dedicated E-Commerce Subscription CRM — intentionally separate from the main workspace system. */}
      <Route path="/e-commerce" element={<EcommerceAuthProvider><Outlet /></EcommerceAuthProvider>}>
        <Route index element={<EcommerceLanding />} />
        <Route path="pricing" element={<EcommercePricing />} />
        <Route path="login" element={<EcommerceLogin />} />
        <Route path="forgot-password" element={<EcommerceForgotPassword />} />
        <Route path="reset-password" element={<EcommerceResetPassword />} />
        <Route path="signup" element={<EcommerceSignup />} />
        <Route path="checkout" element={<EcommerceCheckout />} />
        <Route path="terms" element={<EcommerceTerms />} />
        <Route element={<EcommerceProtectedRoute />}>
          <Route element={<EcommerceAppLayout />}>
            <Route path="dashboard" element={<EcommerceDashboard />} />
            <Route path="subscriptions" element={<EcommerceSubscriptions />} />
            <Route path="integrations" element={<EcommerceIntegrations />} />
          </Route>
        </Route>
      </Route>  
      {/* Protected Dashboard Routes - All under /dashboard */}
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <VaRouteGuard>
              <DashboardLayout />
            </VaRouteGuard>
          </ProtectedRoute>
        }
      >
        {/* Dashboard Index - Redirect based on role */}
        <Route index element={<DashboardIndexRedirect />} />

        {/* Dashboard Home Route - Actual dashboard page */}
        <Route path="home" element={<DashboardIndexRedirect />} />

        {/* Leads Routes */}
        <Route path="leads" element={<LeadsList />} />
        <Route path="leads/:id" element={<LeadDetail />} />

        {/* Pipeline Route */}
        <Route path="pipeline" element={<Pipeline />} />

        {/* Properties Routes (core CRM — used by VAs and internal, not the paid workspace) */}
        <Route path="properties" element={<PropertiesList />} />
        <Route path="properties/new" element={<PropertyForm />} />
        <Route path="properties/:id/edit" element={<PropertyForm />} />
        <Route path="properties/:id" element={<PropertyDetail />} />

        {/* Real Estate Workspace — its OWN gated surface (same $97 lock pattern as
            every other Workspace). Locked customers see the purchase screen here,
            never the general Properties screen; only an active real-estate
            entitlement lets them in. */}
        <Route
          path="real-estate-workspace"
          element={
            <WorkspaceGate workspaceId="real-estate">
              <PropertiesList />
            </WorkspaceGate>
          }
        />
        <Route
          path="vacation-rentals/upload"
          element={<VacationRentalsUpload />}
        />
        <Route
          path="vacation-rentals/upload/:id"
          element={<VacationRentalsUpload />}
        />

        {/* Platform Marketplace (Agent/Owner/User) */}
        <Route path="platform-listings" element={<PlatformListings />} />

        {/* VA Upload */}
        <Route path="va-upload" element={<VaUpload />} />

        {/* Admin */}
        <Route path="admin/listings" element={<AdminListings />} />
        <Route path="admin/users" element={<AdminUsers />} />
        <Route path="admin/customers" element={<AdminCustomers />} />
        <Route path="admin/dev-inbox" element={<AdminDevInbox />} />
        <Route path="admin/billing-calendar" element={<AdminBillingCalendar />}  />
        <Route path="admin/marketplace/bank-transfers" element={<UnifiedBankTransferApprovals />} />
        <Route path="admin/charts/bank-transfers" element={<UnifiedBankTransferApprovals />} />
        <Route path="admin/charts/payments" element={<UnifiedBankTransferApprovals />} />
        <Route path="admin/signups" element={<AdminSignups />} />
        <Route
          path="admin/customers-legacy"
          element={<AdminSignups customersOnly />}
        />
        <Route path="admin/teams" element={<AdminTeams />} />
        <Route path="admin/plans" element={<AdminPlans />} />
        <Route path="admin/nuvei-payments" element={<NuveiLinkToPay />} />

        {/* Contacts Route */}
        <Route path="contacts" element={<Contacts />} />

        {/* AI Center Routes */}
        <Route path="ai-cortexa-setup" element={<SetupHome />} />
        <Route path="ai-cortexa-setup/training" element={<CortexaAI />} />
        <Route path="ai-cortexa-setup/customer-entry-points" element={<CustomerEntryPoints />} />
        <Route path="ai-cortexa-setup/customer-entry-points/business-phone" element={<BusinessPhoneSetup />} />
        <Route path="ai-cortexa-setup/test-launch" element={<TestLaunchSetup />} />
        <Route path="ai-cortexa-setup/assistance" element={<SetupAssistance />} />
        <Route path="ai-cortexa-setup/conversion-flow" element={<CustomerEntryPoints />} />
        <Route path="ai-cortexa" element={<AIAgentWorkspace />} />
        <Route path="ai-center" element={<AICenterOverview />} />
        <Route path="ai-assistant" element={<AIAssistant />} />
        <Route path="ai-auto-reply" element={<AIAutoReply />} />
        <Route path="ai-appointment-setter" element={<AIAppointmentSetter />} />
        <Route
          path="ai-qualification-rules"
          element={<AIQualificationRules />}
        />
        <Route path="ai-messaging" element={<AIMessaging />} />
        <Route path="ai-logs" element={<AIActivityLogs />} />

        {/* Analytics Route — included for all plans, Free included. No paywall. */}
        <Route path="analytics" element={<Analytics />} />

        {/* Business Suite Workspace */}
        <Route
          path="business-workspace"
          element={
            <WorkspaceGate workspaceId="business">
              <BusinessSuite />
            </WorkspaceGate>
          }
        />

        {/* Sales Workspace */}
        <Route
          path="sales-workspace"
          element={
            <WorkspaceGate workspaceId="sales">
              <SalesWorkspace />
            </WorkspaceGate>
          }
        />

        {/* Insurance Workspace */}
        <Route
          path="insurance-workspace"
          element={
            <WorkspaceGate workspaceId="insurance">
              <InsuranceWorkspace />
            </WorkspaceGate>
          }
        />

        {/* Financial Services Workspace */}
        <Route
          path="financial-services"
          element={
            <WorkspaceGate workspaceId="financial_services">
              <FinancialServicesWorkspace />
            </WorkspaceGate>
          }
        />

        {/* Customer Service Workspace */}
        <Route
          path="customer-service-workspace"
          element={
            <WorkspaceGate workspaceId="customer-service">
              <CustomerServiceWorkspace />
            </WorkspaceGate>
          }
        />

        {/* Marketing Workspace */}
        <Route
          path="marketing-workspace"
          element={
            <WorkspaceGate workspaceId="marketing">
              <MarketingWorkspace />
            </WorkspaceGate>
          }
        />

        {/* Projects Workspace */}
        <Route
          path="projects-workspace"
          element={
            <WorkspaceGate workspaceId="projects">
              <ProjectWorkspace />
            </WorkspaceGate>
          }
        />

        {/* E-Commerce Workspace — customer/tenant workspace only */}
        <Route
          path="e-commerce-workspace"
          element={
            <WorkspaceGate workspaceId="ecommerce">
              <ECommerceWorkspace />
            </WorkspaceGate>
          }
        />

        {/* Team Route (paid: team workspace) */}
        <Route
          path="team"
          element={
            <WorkspaceGate workspaceId="team">
              <Team />
            </WorkspaceGate>
          }
        />
        {/* Aesthetic & Wellness Workspace */}
        <Route path="aesthetic-wellness/consultations" element={<WorkspaceGate workspaceId="aesthetic-wellness"><AestheticConsultations /></WorkspaceGate>} />
        <Route
          path="aesthetic-wellness"
          element={
            <WorkspaceGate workspaceId="aesthetic-wellness">
              <AestheticWellnessWorkspace />
            </WorkspaceGate>
          }
        />
        <Route
          path="aesthetic-wellness/clients"
          element={
            <WorkspaceGate workspaceId="aesthetic-wellness">
              <AestheticClients />
            </WorkspaceGate>
          }
        />
        <Route
          path="aesthetic-wellness/clients/:clientId"
          element={
            <WorkspaceGate workspaceId="aesthetic-wellness">
              <AestheticClientProfile />
            </WorkspaceGate>
          }
        />
        
        <Route
          path="clinic-medical"
          element={
            <WorkspaceGate workspaceId="clinic-medical">
              <ClinicMedicalWorkspace />
            </WorkspaceGate>
          }
        />

        <Route
          path="clinic-medical/patients"
          element={
            <WorkspaceGate workspaceId="clinic-medical">
              <ClinicPatients />
            </WorkspaceGate>
          }
        />

        <Route
          path="clinic-medical/patients/:patientId"
          element={
            <WorkspaceGate workspaceId="clinic-medical">
              <ClinicPatientProfile />
            </WorkspaceGate>
          }
        />

        <Route
          path="clinic-medical/consultations/:consultationId"
          element={
            <WorkspaceGate workspaceId="clinic-medical">
              <ClinicalConsultation />
            </WorkspaceGate>
          }
        />
        <Route
          path="team/members"
          element={
            <WorkspaceGate workspaceId="team">
              <TeamMembersPage />
            </WorkspaceGate>
          }
        />
        <Route
          path="team/ai-insights"
          element={
            <WorkspaceGate workspaceId="team">
              <TeamAIInsightsPage />
            </WorkspaceGate>
          }
        />
        <Route
          path="team/performance"
          element={
            <WorkspaceGate workspaceId="team">
              <TeamPerformancePage />
            </WorkspaceGate>
          }
        />
        <Route
          path="team/activity"
          element={
            <WorkspaceGate workspaceId="team">
              <TeamActivityPage />
            </WorkspaceGate>
          }
        />
        <Route
          path="team/notifications"
          element={
            <WorkspaceGate workspaceId="team">
              <TeamNotificationsPage />
            </WorkspaceGate>
          }
        />
        <Route
          path="team/manage"
          element={
            <WorkspaceGate workspaceId="team">
              <TeamManagePage />
            </WorkspaceGate>
          }
        />
        <Route
          path="team/invites"
          element={
            <WorkspaceGate workspaceId="team">
              <TeamPendingInvitesPage />
            </WorkspaceGate>
          }
        />

        {/* Integrations Routes */}
        <Route path="integrations" element={<Integrations />} />
        <Route path="integrations/webhooks" element={<WebhooksPage />} />
        <Route path="integrations/email" element={<EmailProviderPage />} />
        <Route path="integrations/zapier" element={<ZapierPage />} />
        <Route path="integrations/google-drive" element={<GoogleDrivePage />} />
        <Route path="integrations/instagram" element={<InstagramPage />} />
        <Route path="integrations/crm-import" element={<CrmImportPage />} />
        <Route path="integrations/csv-leads" element={<CsvLeadImportPage />} />
        <Route
          path="integrations/property-feed"
          element={<PropertyFeedPage />}
        />
        <Route path="integrations/make" element={<MakePage />} />
        <Route path="integrations/google-ads" element={<GoogleAdsPage />} />
        <Route path="integrations/api-access" element={<ApiAccessPage />} />
        <Route path="integrations/mls" element={<MlsIdxPage />} />
        <Route path="integrations/tiktok" element={<TiktokPage />} />
        <Route
          path="integrations/ai-appointment"
          element={<AppointmentPage />}
        />
        <Route path="whatsapp" element={<WhatsAppPage />} />
        <Route path="website-conversations" element={<WebsiteConversations />} />
        <Route
          path="calendar"
          element={
            <FeatureRoute feature="calendar" title="Calendar is on a paid plan">
              <CalendarPage />
            </FeatureRoute>
          }
        />
        {/* Lead Generator — same $97 workspace add-on flow as every other Workspace. */}
        <Route
          path="generator"
          element={
            <WorkspaceGate workspaceId="lead-generator">
              <LeadGeneratorPage />
            </WorkspaceGate>
          }
        />

        {/* WhatsApp: VITE_WHATSAPP_UI twilio|qr|both — see src/config/whatsappUi.js 
        <Route path="whatsapp" element={<WhatsAppPrimaryRoute />} />*/}
        <Route path="whatsapp-qr" element={<WhatsAppQrRoute />} />

        {/* Instagram Route */}
        <Route path="instagram" element={<Instagram />} />

        {/* Billing Route (legacy - redirects to account/billing) */}
        <Route
          path="billing"
          element={<Navigate to="/account/billing" replace />}
        />

        {/* Settings Route (legacy - redirects to account/settings) */}
        <Route
          path="settings"
          element={<Navigate to="/account/settings" replace />}
        />
      </Route>

      {/* Account Routes - Outside dashboard but still protected */}
      <Route
        path="/account"
        element={
          <ProtectedRoute>
            <VaRouteGuard>
              <DashboardLayout />
            </VaRouteGuard>
          </ProtectedRoute>
        }
      >
        <Route path="profile" element={<Profile />} />
        <Route path="billing" element={<AccountBilling />} />
        <Route path="settings" element={<AccountSettings />} />
      </Route>

      {/* Legacy Routes - Redirect to dashboard */}
      <Route
        path="/properties"
        element={<Navigate to="/dashboard/properties" replace />}
      />
      <Route path="/properties/:id" element={<LegacyPropertyRedirect />} />
      <Route
        path="/leads"
        element={<Navigate to="/dashboard/leads" replace />}
      />
      <Route path="/leads/:id" element={<LegacyLeadRedirect />} />

      <Route path="/:country/:city" element={<CityPage />} />
      <Route path="/:country" element={<CountryPage />} />
      
    </Routes>
  );
}

// Fire a page_view on every route change so Google Ads sees each page in this
// single-page app. Without this the tag fires only once per visit, which makes
// page-based retargeting audiences (e.g. pricing visitors) miss most people.
function PageViewTracker() {
  const location = useLocation();
  const { user } = useAuth();

  // Keep the page's own title, description, canonical, language alternates and
  // robots directive correct as the customer navigates. The first response
  // already carries them; this keeps them right afterwards, and makes sure a
  // private page always says noindex.
  useEffect(() => {
    applyHead(location.pathname);
  }, [location.pathname]);

  // Publish the visitor's lifecycle stage (visitor / registered_no_plan / free /
  // paid / past_customer) to Google Ads + GA4 whenever the signed-in user
  // changes. This is what powers the journey-based retargeting audiences and,
  // crucially, keeps a paying customer flagged as `paid` on every page so they
  // stay excluded from acquisition campaigns instead of the flag decaying. Runs
  // before the page_view effect below so each page_view carries the right stage.
  useEffect(() => {
    initAnalytics();
    setUserJourney(user);
  }, [user]);

  // The single source of page_view (index.html and the auth-time gtag config
  // calls all use send_page_view:false): exactly one per pathname+search.
  const lastPageRef = useRef(null);
  useEffect(() => {
    // "/" about to be redirected to /es or /pt by LanguageAutoDetect: skip this
    // synthetic hop entirely. The redirect target records the page_view AND
    // the first touch, so the visitor's real landing page and language
    // (/es, "es") are what gets stored, not "/" and "en".
    captureTaboolaClick();
    if (pendingHomeRedirect(location)) return;
    const pageKey = location.pathname + location.search;
    if (lastPageRef.current === pageKey) return;
    lastPageRef.current = pageKey;
    window.__cortexaTaboolaPageView?.(pageKey);
    // Configure GA4 once (no-op until a Measurement ID is set), then record the
    // page view for both GA4 (funnel analysis) and Google Ads (audiences).
    initAnalytics();
    // Persist any ad click id present in the URL (gclid/wbraid/gbraid), the
    // ?internal=1 opt-out, and the first/last touch, so a later Purchase can be
    // attributed to the ad click.
    captureClickIds();
    trackEvent("page_view", {
      page_path: pageKey,
      page_location: window.location.href,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);
  return null;
}

export default function App() {
  const location = useLocation();
  // Isolated sign-in surface; intentionally no CRM routes or tracking widgets.
  if (/^\/dev-inbox\/?$/.test(location.pathname)) return <DeveloperDevInbox />;
  return (
    <ThemeProvider>
      <AuthProvider>
        <NotificationProvider>
          <PageViewTracker />
          <LanguageAutoDetect />
          <AppRoutes />
          <ExitIntentOffer />
          <TrackDebugPanel />
          <NotificationToast />
        </NotificationProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
