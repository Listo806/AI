import { useCallback, useEffect, useMemo, useState } from "react";
import { whatsappService } from "../services/whatsapp.service";

const initials = (name = "") =>
  String(name || "WA")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase() || "WA";

const timeAgo = (value) => {
  if (!value) return "Recently";
  const date = new Date(value);
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);

  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days > 1 ? "s" : ""} ago`;
};

const scoreFromConversation = (conv) => {
  const unread = Number(conv.unread_count || 0);
  const ai = conv.ai_enabled ? 12 : 0;
  const active = conv.last_activity_at ? 18 : 0;
  return Math.min(95, 45 + unread * 4 + ai + active);
};

const tagFromScore = (score) => {
  if (score >= 80) return "hot";
  if (score >= 60) return "warm";
  return "cold";
};

export function useWhatsAppDashboard() {
  const [loading, setLoading] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [status, setStatus] = useState(null);
  const [qr, setQr] = useState(null);

  const [conversations, setConversations] = useState([]);
  const [dashboardError, setDashboardError] = useState(false);
  const [dashboardLoaded, setDashboardLoaded] = useState(false);
  const [selectedConversation, setSelectedConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [aiFilter, setAiFilter] = useState("all");
  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);

  const [dashboardStats, setDashboardStats] = useState([]);
  const [dashboardSegments, setDashboardSegments] = useState(null);

  const [intelligenceLoading, setIntelligenceLoading] = useState(false);
  const [aiIntelligence, setAiIntelligence] = useState(null);
  const [aiStatus, setAiStatus] = useState(null);

  const [timeline, setTimeline] = useState([]);
  const [timelinePage, setTimelinePage] = useState(1);
  const [timelineHasMore, setTimelineHasMore] = useState(false);
  const [timelineLoading, setTimelineLoading] = useState(false);

  const [aiAssistLoading, setAiAssistLoading] = useState(false);
  const [aiAssistReply, setAiAssistReply] = useState("");
  const loadStatus = useCallback(async () => {
    try {
      setStatusLoading(true);
      const res = await whatsappService.getStatus();
      const data = res?.data || res || {};
      setStatus(data);

      if (!data.connected) {
        const qrRes = await whatsappService.getPendingQr();
        setQr(qrRes?.data?.qr || qrRes?.qr || null);
      } else {
        setQr(null);
      }
    } catch (err) {
      console.error("Load WhatsApp status error:", err);
    } finally {
      setStatusLoading(false);
    }
  }, []);

  // Deep-link from Leads. Only select a conversation that belongs to this lead.
  const requestedLeadId = new URLSearchParams(window.location.search).get("leadId");

  const loadDashboard = useCallback(async (preferredPhone) => {
    try {
      const res = await whatsappService.getDashboard();
      const data = res?.data || res || {};

      const normalized = Array.isArray(data.conversations)
        ? data.conversations.map((conv) => ({
            ...conv,
            initials: initials(conv.displayName || conv.contact_phone),
          }))
        : [];

      setDashboardError(false);
      setDashboardLoaded(true);
      setDashboardStats(Array.isArray(data.stats) ? data.stats : []);
      setDashboardSegments(data.segments || null);
      setConversations(normalized);
      setAiStatus(data.aiStatus || null);
      setSelectedConversation((prev) => {
        if (typeof preferredPhone === "string") {
          const match = normalized.find(item => String(item.contact_phone || "").replace(/\D/g, "") === preferredPhone.replace(/\D/g, ""));
          if (match) return match;
        }
        if (requestedLeadId) {
          return normalized.find((item) =>
            String(item.lead_id ?? item.leadId ?? "") === requestedLeadId
          ) || null;
        }
        if (prev) {
          return (
            normalized.find((item) => item.id === prev.id) ||
            normalized[0] ||
            null
          );
        }
        return normalized[0] || null;
      });
    } catch (err) {
      console.error("Load WhatsApp dashboard error:", err);
      setDashboardError(true);
      setDashboardLoaded(true);
      setDashboardStats([]);
      setDashboardSegments(null);
      setConversations([]);
    }
  }, []);

  const loadMessages = useCallback(async (conversation) => {
    if (!conversation?.contact_phone) {
      setMessages([]);
      return;
    }

    try {
      setMessagesLoading(true);

      const res = await whatsappService.getMessages(
        conversation.contact_phone,
        80,
      );
      const data = res?.data || res || [];

      const cleanMessages = Array.isArray(data)
        ? data.filter((msg) => {
            const body = String(msg.body || "").trim();
            const type = String(msg.message_type || "").toLowerCase();

            if (!body && type === "text") return false;

            return true;
          })
        : [];

      setMessages(cleanMessages);
    } catch (err) {
      console.error("Load messages error:", err);
      setMessages([]);
    } finally {
      setMessagesLoading(false);
    }
  }, []);

  const refresh = useCallback(async (preferredPhone) => {
    try {
      setLoading(true);
      await Promise.all([loadStatus(), loadDashboard(preferredPhone)]);
    } finally {
      setLoading(false);
    }
  }, [loadStatus, loadDashboard]);

  const loadConversationIntelligence = useCallback(async (conversation) => {
    if (!conversation?.contact_phone) {
      setAiIntelligence(null);
      return;
    }

    try {
      setIntelligenceLoading(true);

      const res = await whatsappService.getConversationIntelligence(
        conversation.contact_phone,
      );

      const data = res?.data || res || null;
      setAiIntelligence(data);
    } catch (err) {
      console.error("Load conversation intelligence error:", err);
      setAiIntelligence(null);
    } finally {
      setIntelligenceLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const connectDevice = async () => {
    try {
      setStatusLoading(true);
      await whatsappService.connect();
      await loadStatus();
    } catch (err) {
      console.error("Connect WhatsApp error:", err);
    } finally {
      setStatusLoading(false);
    }
  };

  const disconnectDevice = async () => {
    try {
      setStatusLoading(true);
      await whatsappService.disconnect();
      await loadStatus();
    } catch (err) {
      console.error("Disconnect WhatsApp error:", err);
    } finally {
      setStatusLoading(false);
    }
  };
  const [sendError, setSendError] = useState("");
  const sendMessage = async () => {
    setSendError("");
    const text = messageText.trim();

    if (!selectedConversation?.contact_phone || !text || sending) {
      return;
    }
    const tempId = `temp-${Date.now()}`;
    try {
      setSending(true);

      const optimisticMessage = {
        id: tempId,
        direction: "outbound",
        sender_type: "agent",
        message_type: "text",
        body: text,
        created_at: new Date().toISOString(),
        optimistic: true,
      };

      setMessages((previous) => [...previous, optimisticMessage]);
      setMessageText("");
      await whatsappService.sendMessage(
        selectedConversation.contact_phone,
        text,
      );
      await loadMessages(selectedConversation);
      await loadDashboard();

      loadTimeline(selectedConversation, 1, false);
    } catch (error) {
      
      console.error("Send WhatsApp message error:", error);
      setMessages((previous) => previous.filter((item) => item.id !== tempId));
      setMessageText(text);
      const code =
        error?.code || error?.details?.code || error?.response?.data?.code;
      const errorMessage =
        error?.response?.data?.message ||
        error?.details?.message ||
        error?.message ||
        "Unable to send WhatsApp message.";
      setSendError(errorMessage);
      if (code === "WHATSAPP_QR_REQUIRED") {
        await loadStatus();
        console.warn("WhatsApp QR scan required:", errorMessage);
        return;
      }

      if (code === "WHATSAPP_RECONNECTING") {
        await loadStatus();
        console.warn("WhatsApp is reconnecting:", errorMessage);
        return;
      }
    } finally {
      setSending(false);
    }
  };

  const toggleSelectedAi = async () => {
    if (!selectedConversation?.contact_phone) return;

    try {
      const next = !selectedConversation.ai_enabled;

      await whatsappService.toggleAi(selectedConversation.contact_phone, next);

      setSelectedConversation((prev) =>
        prev
          ? { ...prev, ai_enabled: next, owner_type: next ? "ai" : "human" }
          : prev,
      );

      await loadDashboard();
    } catch (err) {
      console.error("Toggle AI error:", err);
    }
  };

  const filteredConversations = useMemo(() => {
    const keyword = search.trim().toLowerCase();

    return conversations.filter((conv) => {
      const matchesSearch =
        !keyword ||
        [conv.displayName, conv.contact_phone, conv.lastMessage]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(keyword));

      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "unread" && Number(conv.unread_count || 0) > 0) ||
        (statusFilter === "ai" && conv.ai_enabled) ||
        (statusFilter === "human" && !conv.ai_enabled);

      const matchesAi =
        aiFilter === "all" ||
        (aiFilter === "ai" && conv.ai_enabled) ||
        (aiFilter === "human" && !conv.ai_enabled);

      return matchesSearch && matchesStatus && matchesAi;
    });
  }, [conversations, search, statusFilter, aiFilter]);

  // NOTE: the dashboard stats/segments shown in the UI come from the backend
  // (`data.stats` / `data.segments`, set above via setDashboardStats/
  // setDashboardSegments), which computes them from real DB queries. The
  // earlier local placeholder memos here were dead code with invented
  // constants and have been removed so no fake numbers can ever surface.

  const selectedIntelligence = useMemo(() => {
    if (aiIntelligence) {
      return aiIntelligence;
    }

    if (!selectedConversation) {
      return {
        score: 0,
        sentiment: "Unknown",
        intent: "Unknown",
        responseLikelihood: "0%",
        closeProbability: "0%",
        expectedRevenue: "$0",
        budget: "Unknown",
        timeline: "Unknown",
        ghostRisk: "0%",
        summary: "Select a conversation to see AI summary.",
        recommendedAction: "Select a conversation to see AI recommendations.",
        suggestedReplies: [],
      };
    }

    // Do not synthesize AI metrics from a conversation score. If the AI
    // intelligence endpoint has not returned data, keep these values explicitly
    // unavailable so the UI never presents estimates as persisted/AI results.
    return {
      score: null,
      sentiment: "Unknown",
      intent: "Unknown",
      responseLikelihood: "—",
      closeProbability: "—",
      expectedRevenue: "—",
      budget: "Unknown",
      timeline: "Unknown",
      ghostRisk: "—",
      summary: selectedConversation.lastMessage || "No recent activity.",
      recommendedAction: "",
      suggestedReplies: [],
    };
  }, [aiIntelligence, selectedConversation]);

  const loadTimeline = useCallback(
    async (conversation, page = 1, append = false) => {
      if (!conversation?.contact_phone) {
        setTimeline([]);
        setTimelinePage(1);
        setTimelineHasMore(false);
        return;
      }

      try {
        setTimelineLoading(true);

        const data = await whatsappService.getTimeline(
          conversation.contact_phone,
          page,
          20,
        );

        const items = Array.isArray(data?.items) ? data.items : [];

        setTimeline((prev) => (append ? [...prev, ...items] : items));
        setTimelinePage(Number(data?.page || page));
        setTimelineHasMore(Boolean(data?.hasMore));
      } catch (err) {
        console.error("Load WhatsApp timeline error:", err);
        if (!append) setTimeline([]);
        setTimelineHasMore(false);
      } finally {
        setTimelineLoading(false);
      }
    },
    [],
  );

  const loadMoreTimeline = useCallback(() => {
    if (!selectedConversation || timelineLoading || !timelineHasMore) return;

    loadTimeline(selectedConversation, timelinePage + 1, true);
  }, [
    selectedConversation,
    timelineLoading,
    timelineHasMore,
    timelinePage,
    loadTimeline,
  ]);

  const generateAiAssistReply = useCallback(async () => {
    if (!selectedConversation?.contact_phone) return;

    try {
      setAiAssistLoading(true);

      const res = await whatsappService.generateAiReply(
        selectedConversation.contact_phone,
      );

      const text = res?.text || res?.data?.text || "";

      setAiAssistReply(text);
      return text;
    } catch (err) {
      console.error("Generate AI assist reply error:", err);
      setAiAssistReply("");
      return "";
    } finally {
      setAiAssistLoading(false);
    }
  }, [selectedConversation]);
  useEffect(() => {
    if (!selectedConversation) return;

    loadMessages(selectedConversation);
    loadConversationIntelligence(selectedConversation);
    loadTimeline(selectedConversation, 1, false);
  }, [
    selectedConversation,
    loadMessages,
    loadConversationIntelligence,
    loadTimeline,
  ]);

  return {
    loading,
    statusLoading,
    messagesLoading,
    sending,

    status,
    qr,

    dashboardStats,
    dashboardSegments,
    dashboardError,
    dashboardLoaded,
    requestedLeadId,

    filteredConversations,
    selectedConversation,
    setSelectedConversation,

    messages,
    selectedIntelligence,
    timeline,

    search,
    setSearch,
    statusFilter,
    setStatusFilter,
    aiFilter,
    setAiFilter,

    messageText,
    setMessageText,

    refresh,
    connectDevice,
    disconnectDevice,
    sendMessage,
    toggleSelectedAi,
    intelligenceLoading,
    aiIntelligence,
    aiStatus,
    timelineLoading,
    timelineHasMore,
    loadMoreTimeline,

    conversations,
    aiAssistLoading,
    aiAssistReply,
    setAiAssistReply,
    generateAiAssistReply,
    sendError,
  };
}
