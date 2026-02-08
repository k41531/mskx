const ALLOWED_USERS = new Set(
  (process.env.ALLOWED_USER_IDS || "").split(",").map((id) => id.trim())
);

export function isAllowed(userId: string): boolean {
  return ALLOWED_USERS.has(userId);
}

export function getAllowedUsers(): string[] {
  return [...ALLOWED_USERS];
}
