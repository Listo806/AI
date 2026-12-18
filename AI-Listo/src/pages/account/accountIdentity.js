export function accountRoleLabel(user) {
  const role = user?.isInternal && user.internalRole ? user.internalRole : user?.teamRole || user?.role;
  return role ? String(role).replace(/[_-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase()) : "";
}
export function accountInitials(user) {
  return String(user?.name?.trim() || user?.email || "?").split(/\s+/).slice(0,2).map(x=>Array.from(x)[0]).join("").toUpperCase();
}
export function accountPhoto(user) {
  const url = user?.avatarUrl ?? user?.avatar_url;
  if (typeof url !== "string") return "";
  return /^(https?:\/\/|\/(?!\/)|data:image\/(jpeg|png|webp);base64,)/i.test(url) ? url : "";
}
