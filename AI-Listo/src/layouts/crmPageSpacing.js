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
