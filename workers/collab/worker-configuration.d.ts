interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface Env {
  ROOM: DurableObjectNamespace;
  TEAM: DurableObjectNamespace;
  ROOM_SECRET: string;
  AI_ADMISSION_SECRET?: string;
  /** "1" lets team webhooks reach this machine. For development only. */
  TEAM_WEBHOOKS_ALLOW_LOCAL?: string;
  TURNSTILE_SECRET_KEY?: string;
  ALLOWED_ORIGINS?: string;
  /** Sign-in services on private or plain-http addresses, for local tests. */
  TEAM_SSO_HOSTS?: string;
  TTL_NEVER_ALLOWED: string;
  DEFAULT_TTL_MS: string;
  WORKER_VERSION?: string;
  AI_RATE_LIMITER?: RateLimit;
  TEAM_RATE_LIMITER?: RateLimit;
  ROOM_RATE_LIMITER?: RateLimit;
  VISITOR_RATE_LIMITER?: RateLimit;
  JOIN_RATE_LIMITER?: RateLimit;
  /** "off" stops new teams. */
  TEAM_CREATE?: string;
  ROOM_CREATE?: string;
}

interface DurableObjectConstructor {
  new (ctx: DurableObjectState, env: Env): DurableObject;
}
