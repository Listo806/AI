// Only the 11 main navigation destinations and the 10 requested workspace homes.
// Dashboard redirects to Admin Customers or the selected workspace. Both
// Conversations variants are included. Detail routes, public/demo pages,
// modal/card internals and locked workspace purchase screens are not targeted.
export const CRM_SPACING_ROUTES = Object.freeze({
  '/dashboard': 'dashboard',
  '/dashboard/home': 'dashboard',
  '/dashboard/admin/customers': 'dashboard',
  '/dashboard/ai-cortexa': 'ai-agent',
  '/dashboard/whatsapp': 'conversations',
  '/dashboard/website-conversations': 'conversations',
  '/dashboard/whatsapp-qr': 'conversations',
  '/dashboard/leads': 'leads',
  '/dashboard/contacts': 'clients',
  '/dashboard/pipeline': 'pipeline',
  '/dashboard/calendar': 'calendar',
  '/dashboard/analytics': 'analytics',
  '/dashboard/integrations': 'integrations',
  '/dashboard/ai-cortexa-setup': 'setup',
  '/dashboard/settings': 'settings',
  '/account/settings': 'settings',
  '/dashboard/business-workspace': 'business',
  '/dashboard/sales-workspace': 'sales',
  '/dashboard/e-commerce-workspace': 'ecommerce',
  '/dashboard/real-estate-workspace': 'real-estate',
  '/dashboard/insurance-workspace': 'insurance',
  '/dashboard/financial-services': 'financial',
  '/dashboard/clinic-medical': 'clinic',
  '/dashboard/aesthetic-wellness': 'aesthetic',
  '/dashboard/customer-service-workspace': 'customer-service',
  '/dashboard/team': 'team',
});
export const crmSpacingPage = pathname => CRM_SPACING_ROUTES[pathname.replace(/\/+$/, '')] || undefined;

// The six mockups with a title in the Language/Profile row. Exact routes only;
// the actual rendered shell is checked in CSS before showing this title.
export const CRM_FINAL_TOP_TITLES = Object.freeze({
  '/dashboard/admin/customers': { text: 'Subscriptions' },
  '/dashboard/ai-cortexa': { key: 'aiCenter.aiAgent', text: 'AI Agent' },
  '/dashboard/leads': { key: 'leadsDesign.title', text: 'Leads' },
  '/dashboard/contacts': { key: 'contacts.pageTitle', text: 'Clients' },
  '/dashboard/pipeline': { key: 'pipelineDesign.heading', text: 'Pipeline' },
  '/dashboard/analytics': { text: 'Analytics' },
});
export const crmFinalTopTitle = pathname => CRM_FINAL_TOP_TITLES[pathname.replace(/\/+$/, '')];
