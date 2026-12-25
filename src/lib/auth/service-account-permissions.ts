export const SERVICE_PERMISSIONS = [
  "sources:read",
  "articles:read",
  "articles:create",
  "articles:edit",
  "articles:publish",
  "newsroom:read",
  "newsroom:process",
  "exchange_rates:read",
  "exchange_rates:manage",
  "newsletters:read",
  "newsletters:draft",
  "newsletters:send",
  "sources:manage",
  "subscribers:manage",
  "settings:manage",
] as const;

export type ServicePermission = (typeof SERVICE_PERMISSIONS)[number];

export const DEFAULT_SERVICE_PERMISSIONS: readonly ServicePermission[] = [
  "sources:read", "articles:read", "articles:create", "articles:edit", "newsroom:read",
  "newsroom:process", "exchange_rates:read", "exchange_rates:manage", "newsletters:read", "newsletters:draft",
];
