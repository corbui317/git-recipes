// The shapes the api sends, as far as the screens use them.
export type Ingredient = { id: string; item: string; qty?: number | null; unit?: string | null; text?: string | null };
export type Step = { id: string; text: string };
export type Content = { title: string; ingredients: Ingredient[]; steps: Step[]; prepMinutes: number | null; cookMinutes: number | null; servings: number; notes: string };
export type Me = { id: number; name: string; email?: string | null; role: 'admin' | 'cook'; theme: 'system' | 'light' | 'dark'; hasPassword: boolean; oidc: { configured: boolean; label?: string; linked?: { email?: string; name?: string; lastLogin: string } | null } };
export type AuthConfig = { password?: boolean; passkeys?: boolean; firstSignup?: boolean; oidc?: { label: string } | null };
export type Branch = { id: number; name: string; merged?: boolean };
export type RecipeSummary = { id: number; title: string; tags: string[]; coverAt: string | null; favourite: boolean; categoryName?: string; totalMinutes: number | null; ownerName: string };
export type Category = { id: number; name: string };
export type Fork = { originalId: number; originalTitle: string; originalDeleted?: boolean; versionN: number; newVersions: number };
export type Contributor = { id: number; name: string };
export type RecipeFull = {
  id: number; content: Content; ownerName: string; ownerId: number; category: Category | null; tags: string[]; fork: Fork | null; source?: string | null;
  coverAt: string | null; favourite: boolean; canEdit: boolean; canManage: boolean; branch: number | null; branches: Branch[]; contributors: Contributor[]; shareToken: string | null; version: { id: number };
};
export type Version = { id: number; n: number; note: string; authorName: string; createdAt: string; content: Content };
export type Change = { key: string; kind: string; from: unknown; to: unknown; conflict?: boolean };
export type Draft = { content: Content; source?: string; imageUrl?: string };
