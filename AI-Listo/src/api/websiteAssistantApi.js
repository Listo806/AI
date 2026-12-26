import apiClient from "./apiClient";

const PREFIX = "/public/website-assistant";
export const newWebsiteRequestId = () => crypto.randomUUID();
export function getWebsiteVisitorToken(kind = "chat") {
  const key = "cortexa.website.visitor.v1." + kind;
  try {
    let token = sessionStorage.getItem(key);
    if (!token) { token = newWebsiteRequestId(); sessionStorage.setItem(key, token); }
    return token;
  } catch { return newWebsiteRequestId(); }
}
export function rotateWebsiteVisitorToken(kind = "chat") {
  try { sessionStorage.removeItem("cortexa.website.visitor.v1." + kind); } catch {}
  return getWebsiteVisitorToken(kind);
}
async function publicRequest(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(apiClient.baseUrl.replace(/\/$/, "") + PREFIX + path, {
      method: body ? "POST" : "GET",
      headers: body ? {"Content-Type":"application/json"} : undefined,
      credentials: "omit", signal: controller.signal,
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const message = typeof data?.message === "string" && response.status < 500
        ? data.message : "The assistant is temporarily unavailable. Please retry.";
      const error = new Error(message); error.status = response.status; throw error;
    }
    return data;
  } finally { clearTimeout(timer); }
}
export const websiteTurn = (body) => publicRequest("/turn", body);
export const websiteArticles = () => publicRequest("/articles");
export function openWebsiteAssistant({source = "website", question = "", requestType = ""} = {}) {
  window.dispatchEvent(new CustomEvent("cortexa:open-website-assistant", {detail:{source,question,requestType}}));
}
export const websiteStaffList = () => apiClient.request("/website-conversations");
export const websiteStaffDetail = (id) => apiClient.request("/website-conversations/" + encodeURIComponent(id));
export const websiteStaffAction = (id, body) => apiClient.request("/website-conversations/" + encodeURIComponent(id) + "/action", {method:"POST",body:JSON.stringify(body)});
