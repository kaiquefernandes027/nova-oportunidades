export type Role = 'WORKER' | 'PROVIDER' | 'INDIVIDUAL' | 'BUSINESS' | 'MODERATOR' | 'ADMIN';
export type User = { id: string; email: string; displayName: string; roles: { role: Role }[]; verifiedAt: string };
export type Category = { id: string; name: string; slug: string; active: boolean };
export type Area = { id: string; name: string; locality: string };
export type PageResult<T> = { items: T[]; page: number; hasNext: boolean };
export type PublicationStatus = 'DRAFT' | 'PENDING_REVIEW' | 'PUBLISHED' | 'REJECTED' | 'SUSPENDED' | 'CLOSED' | 'EXPIRED';
export type Decision = { action: string; reason: string };
export type Opportunity = {
  id: string; type: 'JOB' | 'GIG'; title: string; description: string; status: PublicationStatus;
  category: Category; neighborhood: Area; categoryId?: string; neighborhoodId?: string;
  contractType: string | null; schedule: string | null; requirements: string | null; benefits: string | null;
  startAt: string | null; endAt: string | null; expiresAt: string; publishedAt: string | null;
  positions: number; payUnit: 'MONTH' | 'DAY' | 'HOUR' | 'SERVICE' | null; payMin: string | null; payMax: string | null;
  payDisclosure: 'FIXED' | 'RANGE' | 'NEGOTIABLE' | 'NOT_DISCLOSED'; applicationChannel: 'EXTERNAL' | 'INTERNAL';
  sourceName: string | null; sourceUrl: string | null; sourcePublishedAt: string | null;
  author?: { contractor: { publicName: string } | null }; _count?: { applications: number }; moderation?: Decision[];
};
export type Provider = {
  id: string; displayName: string; bio: string; availability: string; qualifications: string; indicativePrice: string | null;
  categories: { category: Category }[]; areas: { neighborhood: Area }[]; publicPhone: string | null; media: { id: string }[];
  status?: PublicationStatus; moderation?: Decision[];
};
export type Target = { type: 'OPPORTUNITY' | 'PROVIDER'; id: string };
