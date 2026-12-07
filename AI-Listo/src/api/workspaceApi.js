import apiClient from "./apiClient";

// Paid Workspace add-ons. Access is granted only by an active entitlement.
// A promotional included-workspace credit may comp one selection; otherwise the
// purchase endpoint returns entitlement/credit state or a Nuvei payment-required intent.
const workspaceApi = {
  getRecurringBillingSummary() { return apiClient.request('/workspaces/recurring-billing/summary',{method:'GET'}); },
  prepareRenewal(id) { return apiClient.request(`/workspaces/recurring-billing/${encodeURIComponent(id)}/renewal-draft`,{method:'POST'}); },
  createRenewalTransfer(id) { return apiClient.request(`/ecuador/bank-checkout/workspace-renewal/${encodeURIComponent(id)}/create`,{method:'POST'}); },
  getBillingPermissions() { return apiClient.request('/workspaces/billing-permissions', {method:'GET'}); },
  setBillingPermission(userId, allowed) { return apiClient.request(`/workspaces/billing-permissions/${encodeURIComponent(userId)}`, {method:'PUT', body:JSON.stringify({allowed})}); },
  getBankBillingSummary() { return apiClient.request("/workspaces/bank-billing/summary", { method: "GET" }); },
  listBankOrders() { return apiClient.request('/workspaces/bank-drafts/list', {method:'GET'}); },
  createBillingQuote(id, key) { return apiClient.request(`/workspaces/${encodeURIComponent(id)}/billing-quotes/${encodeURIComponent(key)}`, {method:"POST"}); },
  createBankDraft(id, key, quoteId) { return apiClient.request(`/workspaces/${encodeURIComponent(id)}/bank-draft/${encodeURIComponent(key)}`, {method:'POST',body:JSON.stringify({quoteId})}); },
  createBankTransfer(id) { return apiClient.request(`/ecuador/bank-checkout/workspace/${encodeURIComponent(id)}/create`, {method:'POST'}); },
  getBankDetails() { return apiClient.request('/ecuador/bank-checkout/bank-details', {method:'GET'}); },
  getBankTransfer(id) { return apiClient.request(`/ecuador/bank-checkout/${encodeURIComponent(id)}`, {method:'GET'}); },
  confirmWorkspaceReceipt(id, reference, receipt) { const body=new FormData();body.append('bankTransactionReference',reference);body.append('receipt',receipt);return apiClient.request(`/ecuador/bank-checkout/${encodeURIComponent(id)}/workspace-confirm`,{method:'POST',body}); },
  confirmBankTransfer(id, reference) { return apiClient.request(`/ecuador/bank-checkout/${encodeURIComponent(id)}/confirm`, {method:'POST', body:JSON.stringify({bankTransactionReference:reference})}); },
  getBankQuote(id) {
    return apiClient.request(`/workspaces/${encodeURIComponent(id)}/bank-quote`, { method: "GET" });
  },
  // { monthlyPrice, available, workspaces: [...] }
  getMembers(id) {
    return apiClient.request(`/workspaces/instances/${encodeURIComponent(id)}/members`, { method: "GET" });
  },
  setMember(id, userId, granted) {
    return apiClient.request(`/workspaces/instances/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: granted ? "POST" : "DELETE" });
  },
  getInstances() {
    return apiClient.request("/workspaces/instances", { method: "GET" });
  },
  async selectInstance(id) {
    const result = await apiClient.request(`/workspaces/instances/${encodeURIComponent(id)}/select`, { method: "POST" });
    window.dispatchEvent(new Event("cortexa:workspace-ai-changed"));
    return result;
  },
  getCatalog() {
    return apiClient.request("/workspaces/catalog", {
      method: "GET",
    });
  },

  // { entitlements: [...], activeWorkspaceIds: [...] }
  getEntitlements() {
    return apiClient.request("/workspaces/entitlements", {
      method: "GET",
    });
  },

  // {
  //   workspaces: [
  //     {
  //       id,
  //       route,
  //       entitled,
  //       accessible,
  //       workspaceInstanceId,
  //       ...
  //     }
  //   ]
  // }
  getAccess() {
    return apiClient.request("/workspaces/access", {
      method: "GET",
    });
  },

  // ============================================================
  // ACTIVATE WORKSPACE
  // ============================================================
  //
  // Platform-support activation endpoint. Normal customers must use purchase().
  //
  activate(workspaceId) {
    if (!workspaceId) {
      return Promise.reject(
        new Error("workspaceId is required"),
      );
    }

    return apiClient.request(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/activate`,
      {
        method: "POST",
      },
    );
  },

  // ============================================================
  // BACKWARDS COMPATIBILITY
  // ============================================================
  //
  // Some existing components may still call:
  //
  // workspaceApi.purchase(workspaceId)
  //
  // Normal customer flow: returns alreadyEntitled/comped when no payment is
  // needed, otherwise returns paymentRequired with provider=nuvei.
  //
  purchase(workspaceId) {
    if (!workspaceId) {
      return Promise.reject(
        new Error("workspaceId is required"),
      );
    }

    return apiClient.request(
      `/workspaces/${encodeURIComponent(
        workspaceId,
      )}/purchase`,
      {
        method: "POST",
      },
    );
  },
};

export default workspaceApi;