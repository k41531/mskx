const ALLOWED_USERS = new Set(
  (process.env.ALLOWED_USER_IDS || "").split(",").map((id) => id.trim())
);

export function isAllowed(userId) {
  return ALLOWED_USERS.has(userId);
}

export function getAllowedUsers() {
  return [...ALLOWED_USERS];
}
