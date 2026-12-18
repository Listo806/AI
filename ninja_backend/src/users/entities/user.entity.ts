export enum UserRole {
  OWNER = 'owner',
  AGENT = 'agent',
  DEVELOPER = 'developer',
  ADMIN = 'admin',
  WHOLESALER = 'wholesaler',
  INVESTOR = 'investor',
  VA = 'va', // Virtual Assistant / Listings Assistant (legacy)
  SUPER_ADMIN = 'super_admin',
  VA_UPLOADER = 'va_uploader',
  USER = 'user',
}

export interface User {
  id: string;
  email: string;
  name?: string | null;
  phone?: string | null;
  jobTitle?: string | null;
  avatarUrl?: string | null;
  password: string;
  role: UserRole;
  teamId: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  paymentStatus?: string | null;
  plan?: string | null;
  selectedPlan?: string | null;
  emailVerifiedAt?: Date | null;
  accountStatus?: string | null;
  paymentConfirmedAt?: Date | null;
  accountActivatedAt?: Date | null;
  preferredLanguage?: string | null;
  landingPage?: string | null;
  selectedWorkspaceId?: string | null;
}

