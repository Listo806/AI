import React from "react";
import NewConversationModal from "./NewConversationModal";
import { useTranslation } from "react-i18next";
import { QRCodeCanvas } from "qrcode.react";
import { useWhatsAppDashboard } from "./hooks/useWhatsAppDashboard";
import AiCapBanner from "../../components/AiCapBanner";
import "./WhatsApp.css";
import "./ConversationsLayout.css";
import "./WebsiteConversations.css";
import { Link } from "react-router-dom";

import {
  Search,
  SlidersHorizontal,
  Download,
  Upload,
  ChevronDown,
  Plus,
  Calendar,
  MessageCircle,
  Phone,
  Video,
  MoreVertical,
  Sparkles,
  Send,
  Users,
  Bot,
  Clock3,
  TrendingUp,
  Flame,
  ArrowRight,
  Brain,
  Home,
  Smile,
  Paperclip,
  ImageIcon,
  Mic,
  ArrowUpRight,
  CheckCheck,
  Smartphone,
  CheckCircle2,
  Lock,
  Share2,
  Grid,
  Layers,
  Pause,
  BriefcaseBusiness,
  User,
  Info,
} from "lucide-react";
import qrImg from "../../assets/cortexa/qr.png";
export default function WhatsAppPage() {
  const { t } = useTranslation();
  const [newConversationOpen, setNewConversationOpen] = React.useState(false);
  const [showChatTools, setShowChatTools] = React.useState(false);
  const [desktopFilters, setDesktopFilters] = React.useState(false);
  const [showTimelineDrawer, setShowTimelineDrawer] = React.useState(false);
  const [visibleConversations, setVisibleConversations] = React.useState(10);
  const [mobileChatOpen, setMobileChatOpen] = React.useState(false);

  const {
    loading,
    statusLoading,
    messagesLoading,
    sending,

    status,
    qr,

    dashboardStats = [],
    dashboardSegments = {},
    dashboardError = false,
    dashboardLoaded = false,
    requestedLeadId,
    aiStatus,
    filteredConversations = [],
    selectedConversation,
    setSelectedConversation,

    messages = [],
    selectedIntelligence = {},
    timeline = [],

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
    timelineLoading,
    timelineHasMore,
    loadMoreTimeline,
    conversations = [],
    aiAssistLoading,
    aiAssistReply,
    setAiAssistReply,
    generateAiAssistReply,
  } = useWhatsAppDashboard();

  // One live source for both the KPI subtext and the Unread tab count.
  const unreadConversationCount = React.useMemo(
    () =>
      (conversations || []).filter(
        (conversation) => Number(conversation?.unread_count || 0) > 0,
      ).length,
    [conversations],
  );

  const responseMode =
    selectedConversation?.owner_type === "shared"
      ? "shared"
      : selectedConversation?.ai_enabled
        ? "ai"
        : "human";

  const changeLegacyResponseMode = React.useCallback(
    async (mode) => {
      if (!selectedConversation) return;

      // AI/Human keep using the existing backend toggle and therefore preserve
      // all current takeover/resume behavior.
      if (mode === "ai") {
        if (!selectedConversation.ai_enabled || selectedConversation.owner_type === "shared") {
          await toggleSelectedAi();
        }
        return;
      }

      if (mode === "human") {
        if (selectedConversation.ai_enabled || selectedConversation.owner_type === "shared") {
          await toggleSelectedAi();
        }
        return;
      }

      // Shared is represented by owner_type when the backend supports it.
      // Keep the selection mutually exclusive in the UI without changing
      // existing message/send/history connections.
      if (mode === "shared") {
        setSelectedConversation((prev) =>
          prev
            ? {
                ...prev,
                owner_type: "shared",
                ai_enabled: true,
              }
            : prev,
        );
      }
    },
    [selectedConversation, setSelectedConversation, toggleSelectedAi],
  );

  const genericNextAction = React.useMemo(() => {
    const action = String(selectedIntelligence?.recommendedAction || "").trim();

    // Never surface the old global real-estate fallback outside an actual
    // real-estate context. Server-generated contextual actions still display.
    if (!action || /property options|property details/i.test(action)) {
      return t("whatsapp.reviewConversationNextAction");
    }

    return action;
  }, [selectedIntelligence?.recommendedAction, t]);

  const [showAiAssist, setShowAiAssist] = React.useState(false);
  React.useEffect(() => {
    setVisibleConversations(10);
  }, [search, statusFilter, aiFilter]);

  const formatChatDateTime = (value) => {
    if (!value) return "";

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";

    const now = new Date();

    const isSameDay = date.toDateString() === now.toDateString();

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday = date.toDateString() === yesterday.toDateString();

    const time = date.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

    if (isSameDay) return time;

    if (isYesterday) return t("whatsapp.yesterdayTime", { time });

    const dateText = date.toLocaleDateString([], {
      month: "short",
      day: "numeric",
      ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
    });

    return `${dateText}, ${time}`;
  };

  const getMessageStatusIcon = (msg) => {
    if (msg.direction === "inbound") return null;

    const status = msg.status || "sent";

    if (status === "pending") {
      return <Clock3 size={12} className="ticks-inline" />;
    }

    if (status === "failed") {
      return <span className="wa-message-failed">!</span>;
    }

    return (
      <CheckCheck
        size={12}
        className={`ticks-inline ${
          status === "read" ? "wa-read-tick" : "wa-sent-tick"
        }`}
      />
    );
  };

  const [showAiActivityDrawer, setShowAiActivityDrawer] = React.useState(false);
  const aiActivityItems = (timeline || []).filter((item) =>
    String(item.title || "")
      .toLowerCase()
      .includes("ai"),
  );

  const exportMobileConversationsCsv = () => {
    const rows = (filteredConversations || []).map((conv) => ({
      name: conv.displayName || "",
      phone: conv.contact_phone || "",
      lastMessage: conv.lastMessage || "",
      unread: Number(conv.unread_count || 0),
      tag: conv.tag || "",
      assignedAgent: conv.assigned_agent_name || "",
    }));

    const headers = [
      "Name",
      "Phone",
      "Last Message",
      "Unread",
      "Tag",
      "Assigned Agent",
    ];

    const escapeCsv = (value) =>
      `"${String(value ?? "").replace(/"/g, '""')}"`;

    const csv = [
      headers.join(","),
      ...rows.map((row) =>
        [
          row.name,
          row.phone,
          row.lastMessage,
          row.unread,
          row.tag,
          row.assignedAgent,
        ]
          .map(escapeCsv)
          .join(","),
      ),
    ].join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "whatsapp-conversations.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const mobileStats = (dashboardStats || []).slice(0, 4);

  const renderMobileStatIcon = (item, index) => {
    if (item?.iconKey === "bot") return <Bot size={28} />;
    if (item?.iconKey === "calendar") return <Calendar size={28} />;
    if (item?.iconKey === "clock") return <Clock3 size={28} />;
    if (item?.iconKey === "smartphone") return <MessageCircle size={28} />;
    if (index === 1) return <Bot size={28} />;
    if (index === 2) return <Calendar size={28} />;
    if (index === 3) return <Clock3 size={28} />;
    return <MessageCircle size={28} />;
  };

  return (
    <div className="leads-page whatsapp-page">
      <AiCapBanner />
      <nav className="cx-wc-tabs" aria-label="Conversation channels"><span aria-current="page">WhatsApp</span><Link to="/dashboard/website-conversations">Website &amp; support</Link></nav>
      {newConversationOpen && <NewConversationModal conversations={conversations} onClose={() => setNewConversationOpen(false)} onSent={async (phone) => { await refresh(phone); setMobileChatOpen(true); }} />}
      <div className="whatsapp-mobile-heading-row">
        <div>
          <div className="heading_page">
            <MessageCircle className="header-icon" size={20} />
            <div className="wa-title-with-status">
              <h1>{t("whatsapp.conversationsTitle")}</h1>
              {status?.connected && (
                <span className="wa-connected-badge">
                  <i aria-hidden="true" />
                  {t("whatsapp.whatsappConnected")}
                </span>
              )}
            </div>
          </div>
          <p className="sub_head">
            {t("whatsapp.conversationsSubHeading")}
          </p>
        </div>

        <button
          type="button"
          className="whatsapp-mobile-heading-more"
          aria-label={t("whatsapp.newConversation", {defaultValue: "New Conversation"})}
          onClick={() => setNewConversationOpen(true)}
        >
          <Plus size={26} />
        </button>
      </div>

      {/* MOBILE WHATSAPP OVERVIEW */}
      <div
        className={`whatsapp-mobile-overview ${
          mobileChatOpen ? "is-hidden" : ""
        }`}
      >
        <div className="whatsapp-mobile-stats">
          {mobileStats.map((item, index) => (
            <div
              className={`whatsapp-mobile-stat-card whatsapp-mobile-stat-card-${index + 1}`}
              key={`${item.label}-${index}`}
            >
              <div className="whatsapp-mobile-stat-icon">
                {renderMobileStatIcon(item, index)}
              </div>

              <div className="whatsapp-mobile-stat-copy">
                <span>{item.label}</span>
                <strong>{item.value}</strong>
                <small>{item.subtext}</small>
              </div>
            </div>
          ))}
        </div>

        <div className="whatsapp-mobile-status-strip">
          <div className="whatsapp-mobile-status-item">
            <Sparkles size={18} />
            <strong>{t("whatsapp.aiStatus")}</strong>
            <span className={`whatsapp-mobile-status-pill ${status?.connected ? "is-on" : ""}`}>
              {status?.connected ? t("whatsapp.statusActive") : t("whatsapp.statusOffline")}
            </span>
          </div>

          <div className="whatsapp-mobile-status-divider" />

          <div className="whatsapp-mobile-status-item">
            <User size={18} />
            <strong>{t("whatsapp.humanMode")}</strong>
            <span className={`whatsapp-mobile-status-pill is-on`}>
              {(aiStatus?.human ?? 0) > 0 ? t("whatsapp.on") : t("whatsapp.off")}
            </span>
          </div>
        </div>

        <div className="whatsapp-mobile-actions">
          <button type="button" onClick={exportMobileConversationsCsv}>
            <Download size={22} />
            <span>{t("whatsapp.exportCsv") || "Export CSV"}</span>
          </button>

          <button type="button">
            <Upload size={22} />
            <span>{t("whatsapp.importCustomers") || "Import Customers"}</span>
          </button>

          <button type="button" className="primary">
            <Plus size={24} />
            <span>{t("whatsapp.addCustomer") || "Add Customer"}</span>
          </button>
        </div>

        <section className="whatsapp-mobile-inbox">
          <div className="whatsapp-mobile-inbox-tabs">
            <button
              type="button"
              className={statusFilter === "all" ? "active" : ""}
              onClick={() => setStatusFilter("all")}
            >
              <span>{t("whatsapp.tabAll")}</span>
              <b>{conversations.length}</b>
            </button>

            <button
              type="button"
              className={statusFilter === "unread" ? "active" : ""}
              onClick={() => setStatusFilter("unread")}
            >
              <span>{t("whatsapp.tabUnread")}</span>
              <b>
                {unreadConversationCount}
              </b>
            </button>

            <button
              type="button"
              className={statusFilter === "human" ? "active" : ""}
              onClick={() => setStatusFilter("human")}
            >
              <span>{t("whatsapp.tabMine")}</span>
              <b>{conversations.filter((i) => !i.ai_enabled).length}</b>
            </button>

            <button
              type="button"
              className="whatsapp-mobile-filter-icon"
              onClick={() => setAiFilter(aiFilter === "all" ? "ai" : "all")}
              aria-label="Filter conversations"
            >
              <SlidersHorizontal size={22} />
            </button>
          </div>

          <div className="whatsapp-mobile-search">
            <Search size={22} />
            <input
              type="text"
              placeholder={t("whatsapp.searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button type="button" onClick={() => setSearch("")}>
                ×
              </button>
            )}
          </div>

          <div className="whatsapp-mobile-conversation-list">
            {filteredConversations.length ? (
              filteredConversations.slice(0, 5).map((conv) => {
                const displayName = conv.displayName || conv.contact_phone || "WhatsApp";
                const initial = String(displayName).trim().charAt(0).toUpperCase() || "+";
                const lastMessage = String(conv.lastMessage || "").trim();
                const invalidValues = ["[text]", "[message]", "text", "null", "undefined"];
                const messagePreview =
                  lastMessage && !invalidValues.includes(lastMessage.toLowerCase())
                    ? lastMessage
                    : t("whatsapp.noMessagesYet");

                return (
                  <button
                    type="button"
                    key={conv.id}
                    className={`whatsapp-mobile-conversation-card ${
                      selectedConversation?.id === conv.id ? "active" : ""
                    }`}
                    onClick={() => {
                      setSelectedConversation(conv);
                      setMobileChatOpen(true);
                    }}
                  >
                    <div className="whatsapp-mobile-conversation-avatar">
                      {conv.avatarUrl ? (
                        <img src={conv.avatarUrl} alt="" />
                      ) : (
                        <span>{initial}</span>
                      )}
                    </div>

                    <div className="whatsapp-mobile-conversation-main">
                      <strong>{displayName}</strong>
                      <p>{messagePreview}</p>
                    </div>

                    <div className="whatsapp-mobile-conversation-meta">
                      <time>{conv.timeAgo}</time>
                      <div>
                        {conv.tag && (
                          <span className={`pill-tag-temp ${String(conv.tag).toLowerCase()}`}>
                            {conv.tag}
                          </span>
                        )}
                        {Number(conv.unread_count || 0) > 0 && (
                          <b>{conv.unread_count}</b>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="whatsapp-mobile-empty">
                {t("whatsapp.noConversationsFound")}
              </div>
            )}
          </div>
        </section>
      </div>


      {/* MOBILE CONVERSATION DETAIL */}
      <section
        className={`whatsapp-mobile-chat-screen ${
          mobileChatOpen ? "is-open" : ""
        }`}
      >
        <div className="whatsapp-mobile-chat-shell">
          <div className="whatsapp-mobile-chat-profile">
            <div className="whatsapp-mobile-chat-profile-left">
              <div className="whatsapp-mobile-chat-avatar">
                {selectedConversation?.avatarUrl ? (
                  <img src={selectedConversation.avatarUrl} alt="" />
                ) : (
                  <span>
                    {selectedConversation?.initials ||
                      String(
                        selectedConversation?.displayName ||
                          selectedConversation?.contact_phone ||
                          "W",
                      )
                        .trim()
                        .charAt(0)
                        .toUpperCase()}
                  </span>
                )}
              </div>

              <div className="whatsapp-mobile-chat-profile-copy">
                <div className="whatsapp-mobile-chat-name-row">
                  <h2>
                    {selectedConversation?.displayName ||
                      selectedConversation?.contact_phone ||
                      t("whatsapp.selectConversation")}
                  </h2>

                  {selectedConversation?.tag && (
                    <span
                      className={`pill-tag-temp ${String(
                        selectedConversation.tag,
                      ).toLowerCase()}`}
                    >
                      {selectedConversation.tag}
                    </span>
                  )}
                </div>

                <p>
                  {selectedConversation?.contact_phone || "-"} • {t("whatsapp.channelWhatsApp")}
                  {selectedConversation?.lead_status
                    ? ` • ${selectedConversation.lead_status}`
                    : ""}
                  {selectedConversation?.assigned_agent_name
                    ? ` • ${selectedConversation.assigned_agent_name}`
                    : " • Unassigned"}
                </p>
              </div>
            </div>

            <div className="whatsapp-mobile-chat-header-actions">
              <button
                type="button"
                className="human"
                onClick={toggleSelectedAi}
                disabled={!selectedConversation}
              >
                <Sparkles size={18} />
                <span>
                  {selectedConversation?.ai_enabled
                    ? t("whatsapp.aiHandling")
                    : t("whatsapp.humanHandling")}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleSelectedAi}
                disabled={!selectedConversation}
              >
                <BriefcaseBusiness size={18} />
                <span>
                  {selectedConversation?.ai_enabled
                    ? t("whatsapp.takeOver")
                    : t("whatsapp.resumeAi")}
                </span>
              </button>
            </div>
          </div>

          <div className="whatsapp-mobile-ai-summary">
            <div className="whatsapp-mobile-summary-title-row">
              <h3>{t("whatsapp.aiSummary")}</h3>

              <div className="whatsapp-mobile-summary-tags">
                {selectedIntelligence?.lead?.status && (
                  <span>{selectedIntelligence.lead.status}</span>
                )}
                {selectedIntelligence?.lead?.priority && (
                  <span>{selectedIntelligence.lead.priority}</span>
                )}
              </div>
            </div>

            <p>
              {intelligenceLoading
                ? t("whatsapp.analyzingConversation")
                : selectedIntelligence.summary || t("whatsapp.defaultSummary")}
            </p>

            <div className="whatsapp-mobile-summary-metrics">
              <div>
                <span>{t("whatsapp.sentiment")}</span>
                <strong className="sentiment">
                  {selectedIntelligence.sentiment || "-"}
                </strong>
              </div>

              <div>
                <span>{t("whatsapp.intent")}</span>
                <strong className="intent">
                  {selectedIntelligence.intent || "-"}
                </strong>
              </div>

              <div>
                <span>{t("whatsapp.aiScore")}</span>
                <strong className="score">
                  {selectedIntelligence.score
                    ? `${selectedIntelligence.score}%`
                    : "-"}
                </strong>
              </div>

              <div className="next-action">
                <span>{t("whatsapp.nextAction")}</span>
                <strong>
                  {selectedIntelligence.recommendedAction ||
                    t("whatsapp.sendPropertyDetails")}
                </strong>
              </div>
            </div>
          </div>

          <div className="whatsapp-mobile-chat-messages">
            {messagesLoading ? (
              <div className="whatsapp-mobile-chat-empty">
                {t("whatsapp.loadingMessages")}
              </div>
            ) : messages.length ? (
              messages.map((msg) => {
                const isInbound = msg.direction === "inbound";
                const isAi = msg.sender_type === "ai";

                return (
                  <div
                    className={`whatsapp-mobile-chat-message ${
                      isInbound ? "inbound" : "outbound"
                    }`}
                    key={msg.id}
                  >
                    <div className="whatsapp-mobile-chat-message-avatar">
                      {isInbound ? (
                        selectedConversation?.initials ||
                        String(
                          selectedConversation?.displayName ||
                            selectedConversation?.contact_phone ||
                            "W",
                        )
                          .trim()
                          .charAt(0)
                          .toUpperCase()
                      ) : isAi ? (
                        <Bot size={16} />
                      ) : (
                        <User size={16} />
                      )}
                    </div>

                    <div className="whatsapp-mobile-chat-message-bubble">
                      <p>{msg.body || `[${msg.message_type || "message"}]`}</p>
                      <span>
                        {formatChatDateTime(msg.created_at)}
                        {!isInbound && getMessageStatusIcon(msg)}
                      </span>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="whatsapp-mobile-chat-empty">
                {t("whatsapp.emptyMessages")}
              </div>
            )}
          </div>

          <div className="whatsapp-mobile-response-mode">
            <div className="whatsapp-mobile-response-label">
              {t("whatsapp.whoIsResponding")}
            </div>

            <div className="whatsapp-mobile-response-controls">
              <button
                type="button"
                className={`${responseMode === "ai" ? "active " : ""}ai`}
                onClick={() => changeLegacyResponseMode("ai")}
                disabled={!selectedConversation}
              >
                <Bot size={17} />
                <span>{t("whatsapp.responseModeAi")}</span>
              </button>

              <button
                type="button"
                className={responseMode === "human" ? "active" : ""}
                onClick={() => changeLegacyResponseMode("human")}
                disabled={!selectedConversation}
              >
                <User size={17} />
                <span>{t("whatsapp.responseModeHuman")}</span>
              </button>

              <button
                type="button"
                className={responseMode === "shared" ? "active shared" : "shared"}
                onClick={() => changeLegacyResponseMode("shared")}
                disabled={!selectedConversation}
              >
                <Users size={17} />
                <span>{t("whatsapp.responseModeShared")}</span>
              </button>

              <Info size={20} className="whatsapp-mobile-response-info" />
            </div>
          </div>

          <div className="whatsapp-mobile-suggested-replies">
            {(selectedIntelligence.suggestedReplies || []).length ? (
              selectedIntelligence.suggestedReplies
                .slice(0, 3)
                .map((reply, index) => (
                  <button
                    type="button"
                    key={index}
                    onClick={() => setMessageText(reply)}
                  >
                    <Sparkles size={15} />
                    <span>{reply}</span>
                  </button>
                ))
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setMessageText(t("whatsapp.genericSuggestionThanks"))}
                >
                  <Sparkles size={15} />
                  <span>{t("whatsapp.genericSuggestionThanks")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setMessageText(t("whatsapp.genericSuggestionServices"))}
                >
                  <Sparkles size={15} />
                  <span>{t("whatsapp.genericSuggestionServices")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setMessageText(t("whatsapp.genericSuggestionFollowUp"))}
                >
                  <Sparkles size={15} />
                  <span>{t("whatsapp.genericSuggestionFollowUp")}</span>
                </button>
              </>
            )}
          </div>

          <div className="whatsapp-mobile-chat-composer">
            <button type="button" className="attach">
              <Paperclip size={25} />
            </button>

            <input
              type="text"
              placeholder={t("whatsapp.typeMessagePlaceholder")}
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (!sending && messageText.trim()) {
                    sendMessage();
                  }
                }
              }}
            />

            <button
              type="button"
              className="assist"
              onClick={async () => {
                setShowAiAssist(true);
                if (!aiAssistReply) {
                  await generateAiAssistReply();
                }
              }}
              disabled={
                !selectedConversation?.contact_phone || aiAssistLoading
              }
            >
              <Sparkles size={18} />
              <span>
                {aiAssistLoading
                  ? t("whatsapp.thinking")
                  : t("whatsapp.aiAssist")}
              </span>
            </button>

            <button
              type="button"
              className="send"
              onClick={sendMessage}
              disabled={
                sending ||
                !selectedConversation?.contact_phone ||
                !messageText.trim()
              }
            >
              {sending ? <span className="wa-send-spinner" /> : <Send size={22} />}
            </button>
          </div>

          <button
            type="button"
            className="whatsapp-mobile-chat-back"
            onClick={() => setMobileChatOpen(false)}
          >
            ← {t("whatsapp.backToInbox") || "Back to Inbox"}
          </button>
        </div>
      </section>

      <div className="whatsapp-desktop-heading-row cv-heading">
        <h1>{t("whatsapp.conversationsTitle")}</h1>
        <div className="cv-heading-actions">
          <button type="button" className="cv-outline" aria-expanded={desktopFilters} onClick={() => setDesktopFilters(v => !v)}><SlidersHorizontal size={17}/> {t("common.filters", {defaultValue: "Filters"})}</button>
          <button type="button" className="cv-primary" onClick={() => setNewConversationOpen(true)}>{t("whatsapp.newConversation", {defaultValue: "New Conversation"})}</button>
        </div>
      </div>

      {requestedLeadId && dashboardLoaded && !dashboardError && !selectedConversation && (
        <div className="wa-lead-deeplink-notice" role="status">
          {t("whatsapp.noConversationForLead", {
            defaultValue: "This lead has no linked WhatsApp conversation yet. You can still browse other conversations below.",
          })}
        </div>
      )}
      {dashboardError && (
        <div className="wa-lead-deeplink-notice wa-lead-deeplink-error" role="alert">
          <span>{t("whatsapp.loadConversationsFailed", { defaultValue: "Could not load conversations. Please try again." })}</span>
          <button type="button" onClick={refresh}>{t("common.retry", { defaultValue: "Retry" })}</button>
        </div>
      )}

      {/* MAIN THREE-COLUMN WORKSPACE */}
      <div className="leads-layout main-workspace-layout">
        <div className="main-workspace-left">
          <div className="main-workspace-1">
            {/* COLUMN 1: CONVERSATIONS LIST */}
            <div className="lead-sidebar conversations-inbox-column">
              <h2 className="cv-inbox-title">{t("whatsapp.inbox", {defaultValue: "Inbox"})}</h2>
              <div className="inbox-search-bar-wrapper">
                <Search size={16} className="search-icon" />
                <input
                  type="text"
                  placeholder={t("whatsapp.searchPlaceholder")}
                  className="inbox-search-input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />

                {search && (
                  <button
                    className="wa-search-clear-btn"
                    onClick={() => setSearch("")}
                    type="button"
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="cv-channel"><MessageCircle size={16}/> {t("whatsapp.channelWhatsApp")}</div>
              {desktopFilters && <div className="cv-filter-panel"><label>{t("whatsapp.aiStatus")} <select value={aiFilter} onChange={e => setAiFilter(e.target.value)}><option value="all">{t("whatsapp.tabAll")}</option><option value="ai">AI</option><option value="human">{t("whatsapp.humanMode")}</option></select></label><button type="button" onClick={() => {setSearch(""); setStatusFilter("all"); setAiFilter("all");}}>Reset</button></div>}
              <div className="inbox-tabs-navigation">
                <button
                  className={`tab-item ${statusFilter === "all" ? "active" : ""}`}
                  onClick={() => setStatusFilter("all")}
                >
                  {t("whatsapp.tabAll")} <span className="tab-count">{conversations.length}</span>
                </button>

                <button
                  className={`tab-item ${statusFilter === "unread" ? "active" : ""}`}
                  onClick={() => setStatusFilter("unread")}
                >
                  {t("whatsapp.tabUnread")}{" "}
                  <span className="tab-count">
                    {unreadConversationCount}
                  </span>
                </button>

                <button
                  className={`tab-item ${statusFilter === "human" ? "active" : ""}`}
                  onClick={() => setStatusFilter("human")}
                >
                  {t("whatsapp.tabMine")}{" "}
                  <span className="tab-count">
                    {conversations.filter((i) => !i.ai_enabled).length}
                  </span>
                </button>
              </div>
              <div className="lead-list inbox-cards-stack">
                {filteredConversations.length ? (
                  filteredConversations
                    .slice(0, visibleConversations)
                    .map((conv) => (
                      <div
                        className={`lead-card ${
                          selectedConversation?.id === conv.id
                            ? "active-chat-card"
                            : ""
                        }`}
                        key={conv.id}
                        onClick={() => setSelectedConversation(conv)}
                      >
                        <div className="avatar-circle-frame">
                          {conv.avatarUrl ? (
                            <img
                              src={conv.avatarUrl}
                              alt={conv.displayName}
                              className="avatar-img"
                            />
                          ) : (
                            <div className="avatar-letters bg-orange-avatar">
                              {conv.initials}
                            </div>
                          )}
                        </div>

                        <div className="lead-meta-details">
                          <div className="meta-name-row">
                            <h4>{conv.displayName}</h4>
                            <span className="card-timestamp-meta">
                              {conv.timeAgo}
                            </span>
                          </div>

                          <div className="chat-card-score-strip">
                            <p
                              className={`last-message-snippet ${
                                Number(conv.unread_count || 0) > 0
                                  ? "emphasis-unread"
                                  : ""
                              }`}
                            >
                              {(() => {
                                const value = String(
                                  conv.lastMessage || "",
                                ).trim();

                                const invalidValues = [
                                  "[text]",
                                  "[message]",
                                  "text",
                                  "null",
                                  "undefined",
                                ];

                                return value &&
                                  !invalidValues.includes(value.toLowerCase())
                                  ? value
                                  : t("whatsapp.noMessagesYet");
                              })()}
                            </p>
                            <span
                              className={`pill-tag-temp ${conv.tag?.toLowerCase()}`}
                            >
                              {conv.tag}
                            </span>

                            {Number(conv.unread_count || 0) > 0 && (
                              <div className="unread-count-bubble-badge">
                                {conv.unread_count}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))
                ) : (
                  <div className="lead-card">
                    <p className="last-message-snippet">
                      {t("whatsapp.noConversationsFound")}
                    </p>
                  </div>
                )}
              </div>

              <div className="sidebar-footer">
                <div className="sidebar-footer">
                  {filteredConversations.length > visibleConversations && (
                    <div className="sidebar-footer">
                      <button
                        className="view-all-btn full-width-center-btn"
                        onClick={() =>
                          setVisibleConversations((prev) => prev + 10)
                        }
                      >
                        {t("whatsapp.loadMoreConversations")}
                        <span style={{ marginLeft: 6 }}>
                          ({visibleConversations}/{filteredConversations.length}
                          )
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* COLUMN 2: CENTRAL CONVERSATION PANEL */}
            <div className="conversation-panel chat-workspace-column">
              <div className="conversation-header chat-header-top-nav">
                <div className="conversation-user header-user-profile-left">
                  <div className="avatar-letters bg-orange-avatar size-44">
                    {selectedConversation?.initials || "WA"}
                  </div>
                  <div>
                    <div className="d-flex">
                      <h3>
                        {selectedConversation?.displayName ||
                          t("whatsapp.selectConversation")}
                      </h3>
                      <span className="hot-tag-pill">
                        {selectedConversation?.tag || "-"}
                      </span>
                    </div>
                    <p>
                      {selectedConversation?.contact_phone || "-"} • {t("whatsapp.channelWhatsApp")}
                      {selectedConversation?.lead_status
                        ? ` • ${selectedConversation.lead_status}`
                        : ""}
                      {selectedConversation?.assigned_agent_name
                        ? ` • ${selectedConversation.assigned_agent_name}`
                        : ""}
                    </p>

                    {selectedConversation?.property_title && (
                      <p className="wa-header-property">
                        🏠 {selectedConversation.property_title}
                        {selectedConversation.property_city
                          ? ` • ${selectedConversation.property_city}`
                          : ""}
                        {selectedConversation.property_price
                          ? ` • $${Number(selectedConversation.property_price).toLocaleString()}`
                          : ""}
                      </p>
                    )}
                  </div>
                </div>

                <div className="conversation-actions center-header-action-cluster">
                  <button type="button" className="cv-outline cv-tools-toggle" aria-expanded={showChatTools} onClick={() => setShowChatTools(v => !v)}><User size={16}/> {responseMode === "ai" ? "AI" : responseMode === "shared" ? "Shared" : "Human"} <ChevronDown size={14}/></button>
                  <span
                    className="ai-handling-badge"
                    onClick={toggleSelectedAi}
                  >
                    <Sparkles size={12} />
                    {selectedConversation?.ai_enabled
                      ? t("whatsapp.aiHandling")
                      : t("whatsapp.humanHandling")}
                  </span>
                  <button className="icon-btn-borderless btn-normal" onClick={toggleSelectedAi} disabled={!selectedConversation}>
                    <BriefcaseBusiness size={16} />
                    {selectedConversation?.ai_enabled
                      ? t("whatsapp.takeOver")
                      : t("whatsapp.resumeAi")}
                  </button>
                  <button className="icon-btn-borderless" type="button" onClick={() => setShowTimelineDrawer(true)} aria-label="Conversation activity">
                    <MoreVertical size={16} />
                  </button>
                </div>
              </div>

              {/* DIALOGUE STREAM SCROLL */}
              <div className="chat-body message-stream-container">
                {/* Incoming Customer Message */}
                {messagesLoading ? (
                  <div className="chat-message-row user-incoming-msg">
                    <div className="message-bubble-body">
                      <p>{t("whatsapp.loadingMessages")}</p>
                    </div>
                  </div>
                ) : messages.length ? (
                  messages.map((msg) => {
                    const isInbound = msg.direction === "inbound";
                    const isAi = msg.sender_type === "ai";

                    return (
                      <div
                        className={`chat-message-row ${
                          isInbound ? "user-incoming-msg" : "agent-outgoing-msg"
                        }`}
                        key={msg.id}
                      >
                        {isInbound && (
                          <div className="avatar-letters bg-orange-avatar size-28">
                            {selectedConversation?.initials || "?"}
                          </div>
                        )}

                        <div
                          className={`message-bubble-body ${
                            !isInbound ? "bg-light-blue-bubble" : ""
                          }`}
                        >
                          <p>
                            {msg.body || `[${msg.message_type || "message"}]`}
                          </p>
                          <span
                            className={`message-time-stamp ${!isInbound ? "text-right" : ""}`}
                          >
                            {formatChatDateTime(msg.created_at)}
                            {!isInbound && getMessageStatusIcon(msg)}
                          </span>
                        </div>

                        {!isInbound && (
                          <div className="chat-avatar-badge-bot">
                            {isAi ? (
                              <Bot size={14} color="white" />
                            ) : (
                              <Users size={14} color="white" />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <div className="chat-message-row user-incoming-msg">
                    <div className="message-bubble-body">
                      <p>{t("whatsapp.emptyMessages")}</p>
                    </div>
                  </div>
                )}
              </div>

              <div className={`cv-chat-tools ${showChatTools ? "is-open" : ""}`}>
              <div className="response-mode-banner">
                <div className="banner-title">{t("whatsapp.whoIsResponding")}</div>

                <div className="mode-options-group">
                  <button
                    type="button"
                    className={`mode-btn btn-ai ${responseMode === "ai" ? "active" : ""}`}
                    onClick={() => changeLegacyResponseMode("ai")}
                    disabled={!selectedConversation}
                  >
                    <Bot size={16} />
                    <span>{t("whatsapp.responseModeAi")}</span>
                  </button>

                  <button
                    type="button"
                    className={`mode-btn btn-human ${responseMode === "human" ? "active" : ""}`}
                    onClick={() => changeLegacyResponseMode("human")}
                    disabled={!selectedConversation}
                  >
                    <User size={16} />
                    <span>{t("whatsapp.responseModeHuman")}</span>
                  </button>

                  <button
                    type="button"
                    className={`mode-btn btn-shared ${responseMode === "shared" ? "active" : ""}`}
                    onClick={() => changeLegacyResponseMode("shared")}
                    disabled={!selectedConversation}
                  >
                    <Users size={16} />
                    <span>{t("whatsapp.responseModeShared")}</span>
                  </button>
                </div>

                <button className="info-icon-btn">
                  <Info size={16} />
                </button>
              </div>
              {/* AI CONTEXT SUGGESTED UTILITIES CHIPS */}
              <div className="suggested-chips-scroll panel-mid-utilities-row">
                {(selectedIntelligence.suggestedReplies || []).length ? (
                  selectedIntelligence.suggestedReplies.map((reply, index) => (
                    <button
                      className="utility-chip-action-btn"
                      key={index}
                      onClick={() => setMessageText(reply)}
                    >
                      <Sparkles size={12} /> {reply}
                    </button>
                  ))
                ) : (
                  <>
                    <button
                      type="button"
                      className="utility-chip-action-btn"
                      onClick={() => setMessageText(t("whatsapp.genericSuggestionThanks"))}
                    >
                      <Sparkles size={12} /> {t("whatsapp.genericSuggestionThanks")}
                    </button>
                    <button
                      type="button"
                      className="utility-chip-action-btn"
                      onClick={() => setMessageText(t("whatsapp.genericSuggestionServices"))}
                    >
                      <Sparkles size={12} /> {t("whatsapp.genericSuggestionServices")}
                    </button>
                    <button
                      type="button"
                      className="utility-chip-action-btn"
                      onClick={() => setMessageText(t("whatsapp.genericSuggestionFollowUp"))}
                    >
                      <Sparkles size={12} /> {t("whatsapp.genericSuggestionFollowUp")}
                    </button>
                  </>
                )}
              </div>
              </div>

              {/* ACTION INSIGHTS INPUT BLOCK */}
              <div className="chat-input-box modern-input-container">
                <div className="chat-input-top text-area-row">
                  <div className="chat-input-left">
                    <button className="attachment-clip-btn" type="button" disabled title="Attachments are not supported by this composer">
                      <Paperclip size={18} />
                    </button>
                    <input
                      placeholder={t("whatsapp.writeReply", {defaultValue: "Write a reply..."})}
                      value={messageText}
                      onChange={(e) => setMessageText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();

                          if (!sending && messageText.trim()) {
                            sendMessage();
                          }
                        }
                      }}
                    />
                  </div>
                  <div className="chat-input-right">
                    <button
                      className="ai-assist-spark-inline-btn"
                      onClick={async () => {
                        setShowAiAssist(true);
                        if (!aiAssistReply) {
                          await generateAiAssistReply();
                        }
                      }}
                      disabled={
                        !selectedConversation?.contact_phone || aiAssistLoading
                      }
                    >
                      <Sparkles size={16} color="#2563eb" />
                      {aiAssistLoading ? t("whatsapp.thinking") : t("whatsapp.draftWithAi", {defaultValue: "Draft with AI"})}
                    </button>
                    <button
                      className={`send-message-main-submit-btn ${
                        sending ? "is-sending" : ""
                      }`}
                      onClick={sendMessage}
                      disabled={
                        sending ||
                        !selectedConversation?.contact_phone ||
                        !messageText.trim()
                      }
                      title={
                        !selectedConversation?.contact_phone
                          ? t("whatsapp.selectConversationFirst")
                          : !messageText.trim()
                            ? t("whatsapp.typeMessageFirst")
                            : t("whatsapp.sendMessageTitle")
                      }
                    >
                      {sending ? (
                        <span className="wa-send-spinner" />
                      ) : (
                        <span>{t("common.send", {defaultValue: "Send"})}</span>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="main-workspace-2">
          <section className="cv-contact">
            <h2>{t("whatsapp.contactDetails", {defaultValue: "Contact Details"})}</h2>
            {selectedConversation && <>
              <div className="cv-profile"><span className="cv-avatar">{selectedConversation.initials}</span><strong>{selectedConversation.displayName}</strong></div>
              <dl><dt><CheckCircle2 size={17}/> Status</dt><dd><span className="cv-status">{selectedConversation.lead_status || selectedConversation.status || "—"}</span></dd><dt><MessageCircle size={17}/> Channel</dt><dd>WhatsApp</dd><dt><User size={17}/> Assigned to</dt><dd>{selectedConversation.assigned_agent_name || "—"}</dd></dl>
              {(selectedConversation.lead_id || selectedConversation.leadId) && <Link className="cv-outline cv-view" to={`/dashboard/leads/${encodeURIComponent(selectedConversation.lead_id || selectedConversation.leadId)}`}><ArrowUpRight size={16}/> View Lead</Link>}
            </>}
          </section>
              {/* AI SUMMARY BOX BANNER */}
              <div className="ai-summary horizontal-summary-banner">
                <div className="summary-banner-content-top">
                  <h4><Sparkles size={19}/> {t("whatsapp.aiSummary")}</h4>
                  {selectedIntelligence?.property && (
                    <div className="wa-property-summary">
                      <div>🏠 {selectedIntelligence.property.title}</div>

                      <div>
                        {selectedIntelligence.property.city}
                        {selectedIntelligence.property.state
                          ? `, ${selectedIntelligence.property.state}`
                          : ""}
                      </div>

                      <div>
                        {selectedIntelligence.property.price
                          ? `$${Number(selectedIntelligence.property.price).toLocaleString()}`
                          : ""}
                      </div>
                    </div>
                  )}
                  <div className="wa-lead-badges">
                    {selectedIntelligence?.lead?.status && (
                      <span className="wa-badge status">
                        {selectedIntelligence.lead.status}
                      </span>
                    )}

                    {selectedIntelligence?.lead?.priority && (
                      <span className="wa-badge priority">
                        {selectedIntelligence.lead.priority}
                      </span>
                    )}

                    {selectedIntelligence?.lead?.source && (
                      <span className="wa-badge source">
                        {selectedIntelligence.lead.source}
                      </span>
                    )}
                  </div>
                  <p>
                    {intelligenceLoading
                      ? t("whatsapp.analyzingConversation")
                      : selectedIntelligence.summary ||
                        t("whatsapp.defaultSummary")}
                  </p>
                </div>

                <div className="summary-divider"></div>
                <div className="summary-metrics-grid">
                  <div className="metric-col">
                    <span className="metric-col-label">{t("whatsapp.sentiment")}</span>
                    <span className="metric-col-value sentiment-positive">
                      {selectedIntelligence.sentiment || "-"}
                    </span>
                  </div>

                  <div className="metric-col">
                    <span className="metric-col-label">{t("whatsapp.intent")}</span>
                    <span className="metric-col-value intent-high">
                      {selectedIntelligence.intent || "-"}
                    </span>
                  </div>

                  <div className="metric-col">
                    <span className="metric-col-label">{t("whatsapp.aiScore")}</span>
                    <span className="metric-col-value score-blue">
                      {selectedIntelligence.score
                        ? `${selectedIntelligence.score}%`
                        : "-"}
                    </span>
                  </div>

                  <div className="metric-col">
                    <span className="metric-col-label">{t("whatsapp.nextAction")}</span>
                    <span className="metric-col-value action-text">
                      {genericNextAction}
                    </span>
                  </div>
                </div>
              </div>

          <details className="cv-extra"><summary>Conversation insights &amp; activity</summary>

          <div className="ai-status-card">
            <div className="card-header">
              <h3 className="card-title">{t("whatsapp.aiStatus")}</h3>
              <span
                className={`badge ${status?.connected ? "badge-active" : "badge-off"}`}
              >
                {status?.connected ? t("whatsapp.statusActive") : t("whatsapp.statusOffline")}
              </span>
            </div>

            <div className="status-metrics-list">
              <div className="metric-row">
                <span className="metric-label">AI Status</span>
                <span
                  className={`badge ${status?.connected ? "badge-active" : "badge-off"}`}
                >
                  {status?.connected ? t("whatsapp.statusActive") : t("whatsapp.statusOffline")}
                </span>
              </div>

              <div className="metric-row">
                <span className="metric-label">{t("whatsapp.humanMode")}</span>
                <span
                  className={`badge ${
                    (aiStatus?.human ?? 0) > 0 ? "badge-active" : "badge-off"
                  }`}
                >
                  {(aiStatus?.human ?? 0) > 0 ? t("whatsapp.on") : t("whatsapp.off")}
                </span>
              </div>

              <div className="divider" />

              <div className="metric-row font-medium">
                <span className="metric-label text-dark">
                  {t("whatsapp.conversationsManagedToday")}
                </span>
                <span className="metric-value text-dark font-bold">
                  {aiStatus?.conversationsToday ?? 0}
                </span>
              </div>

              <div className="metric-row font-medium">
                <span className="metric-label text-dark">
                  {t("whatsapp.appointmentsBooked")}
                </span>
                <span className="metric-value text-dark font-bold">
                  {aiStatus?.appointmentsToday ?? 0}
                </span>
              </div>

              <div className="metric-row font-medium">
                <span className="metric-label text-dark">
                  {t("whatsapp.averageResponseTime")}
                </span>
                <span className="metric-value text-dark font-bold">
                  {aiStatus?.averageResponseTime ?? "-"}
                </span>
              </div>
            </div>
            <div className="action-buttons-stack">
              <button
                className="btn-action btn-pause"
                onClick={toggleSelectedAi}
                disabled={!selectedConversation}
              >
                <Pause size={16} fill="currentColor" />
                {selectedConversation?.ai_enabled ? t("whatsapp.pauseAi") : t("whatsapp.resumeAi")}
              </button>

              <button
                className="btn-action btn-view-activity"
                onClick={() => setShowAiActivityDrawer(true)}
              >
                <TrendingUp size={16} /> {t("whatsapp.viewAiActivity")}
              </button>
            </div>
          </div>
          {/* CONVERSATION INTELLIGENCE */}
          <div className="insight-card metrics-box-panel">
            <div className="panel-header line-header">
              <h3>{t("whatsapp.conversationIntelligence")}</h3>
            </div>
            <div className="intelligence-donut-chart-row">
              <div className="radial-progress-gauge">
                <svg
                  width="80"
                  height="80"
                  viewBox="0 0 80 80"
                  className="gauge-svg"
                >
                  <defs>
                    <linearGradient
                      id="rightBlueGradient"
                      x1="0%"
                      y1="0%"
                      x2="0%"
                      y2="100%"
                    >
                      <stop offset="0%" stopColor="#2563eb" />
                      <stop offset="100%" stopColor="#3b82f6" />
                    </linearGradient>

                    <linearGradient
                      id="leftGreenGradient"
                      x1="0%"
                      y1="0%"
                      x2="0%"
                      y2="100%"
                    >
                      <stop offset="0%" stopColor="#10b981" />
                      <stop offset="100%" stopColor="#059669" />
                    </linearGradient>
                  </defs>

                  <circle
                    cx="40"
                    cy="40"
                    r="34"
                    fill="transparent"
                    stroke="#e2e8f0"
                    strokeWidth="5"
                  />

                  <circle
                    cx="40"
                    cy="40"
                    r="34"
                    fill="transparent"
                    stroke="url(#rightBlueGradient)"
                    strokeWidth="5"
                    strokeDasharray={2 * Math.PI * 34}
                    strokeDashoffset={2 * Math.PI * 34 * (1 - 0.5)}
                    strokeLinecap="round"
                    transform="rotate(-90 40 40)"
                  />

                  <circle
                    cx="40"
                    cy="40"
                    r="34"
                    fill="transparent"
                    stroke="url(#leftGreenGradient)"
                    strokeWidth="5"
                    strokeDasharray={2 * Math.PI * 34}
                    strokeDashoffset={2 * Math.PI * 34 * (1 - 0.5)}
                    strokeLinecap="round"
                    transform="scale(-1, 1) translate(-80, 0) rotate(-90 40 40)"
                  />
                </svg>

                <div className="gauge-internal-text">
                  <h2>{selectedIntelligence.score}%</h2>
                  <span>{t("whatsapp.aiScore")}</span>
                </div>
              </div>
              <div className="gauge-metrics-list-right">
                <div className="metric-row-item-flat">
                  <span className="flat-lbl">{t("whatsapp.sentiment")}</span>
                  <span className="flat-val positive-text">
                    {selectedIntelligence.sentiment}
                  </span>
                </div>
                <div className="metric-row-item-flat">
                  <span className="flat-lbl">{t("whatsapp.intentLevel")}</span>
                  <span className="flat-val high-intent-badge-pill">
                    {selectedIntelligence.intent}
                  </span>
                </div>
                <div className="metric-row-item-flat">
                  <span className="flat-lbl">{t("whatsapp.responseLikelihood")}</span>
                  <span className="flat-val positive-text">
                    {selectedIntelligence.responseLikelihood}
                  </span>
                </div>
                <div className="metric-row-item-flat">
                  <span className="flat-lbl">{t("whatsapp.closeProbability")}</span>
                  <span className="flat-val positive-text">
                    {selectedIntelligence.closeProbability}
                  </span>
                </div>
              </div>
            </div>
          </div>
          <div className="insights-panel timeline-metrics-column">
            {/* JOURNEY TIMELINE */}
            <div className="insight-card metrics-box-panel">
              <div className="panel-header line-header">
                <h3>{t("whatsapp.journeyTimeline")}</h3>
              </div>
              <div className="timeline-container vertical-stepper-axis">
                <div className="timeline-vertical-line axis-offset"></div>

                {timeline.length ? (
                  timeline.slice(0, 5).map((item) => (
                    <div className="timeline-item stepper-node" key={item.id}>
                      <div
                        className={`timeline-dot node-dot-style ${
                          item.type === "inbound" ? "dot-green" : "dot-blue"
                        }`}
                      ></div>

                      <div className="timeline-content box-content-layout">
                        <div className="timeline-content-top text-row-space">
                          <h5 className="timeline-title font-bold">
                            {item.title}
                          </h5>
                          <span className="timeline-time time-stamp-meta">
                            {formatChatDateTime(item.created_at)}
                          </span>
                        </div>

                        <p className="timeline-desc desc-dim text-small">
                          {item.description}
                        </p>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="timeline-item stepper-node">
                    <div className="timeline-dot dot-blue node-dot-style"></div>
                    <div className="timeline-content box-content-layout">
                      <h5 className="timeline-title font-bold">
                        {t("whatsapp.noActivityYet")}
                      </h5>
                    </div>
                  </div>
                )}
              </div>

              <div className="timeline-footer link-footer-row">
                <button
                  className="full-timeline-btn centered-link-btn"
                  onClick={() => setShowTimelineDrawer(true)}
                >
                  {t("whatsapp.viewFullTimeline")}
                </button>
              </div>
            </div>
          </div>
          </details>
        </div>
      </div>
      {showTimelineDrawer && (
        <div
          className="wa-drawer-overlay"
          onClick={() => setShowTimelineDrawer(false)}
        >
          <div
            className="wa-timeline-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="wa-drawer-header">
              <div>
                <h3>{t("whatsapp.conversationTimeline")}</h3>
                <p>{selectedConversation?.displayName || t("whatsapp.whatsappLead")}</p>
              </div>

              <button
                className="wa-drawer-close"
                onClick={() => setShowTimelineDrawer(false)}
              >
                ×
              </button>
            </div>

            <div className="wa-drawer-timeline-list">
              {timeline.length ? (
                timeline.map((item) => (
                  <div className="timeline-item stepper-node" key={item.id}>
                    <div
                      className={`timeline-dot node-dot-style ${
                        item.type === "inbound"
                          ? "dot-green"
                          : item.type === "system"
                            ? "dot-blue"
                            : "dot-blue"
                      }`}
                    />

                    <div className="timeline-content box-content-layout">
                      <div className="timeline-content-top text-row-space">
                        <h5 className="timeline-title font-bold">
                          {item.title}
                        </h5>
                        <span className="timeline-time time-stamp-meta">
                          {item.created_at
                            ? new Date(item.created_at).toLocaleString()
                            : ""}
                        </span>
                      </div>

                      <p className="timeline-desc desc-dim text-small">
                        {item.description}
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <p className="timeline-desc desc-dim text-small">
                  {t("whatsapp.noTimelineAvailable")}
                </p>
              )}

              {timelineHasMore && (
                <button
                  className="wa-load-more-btn"
                  onClick={loadMoreTimeline}
                  disabled={timelineLoading}
                >
                  {timelineLoading ? t("whatsapp.loading") : t("whatsapp.loadMore")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {showAiActivityDrawer && (
        <div
          className="wa-drawer-overlay"
          onClick={() => setShowAiActivityDrawer(false)}
        >
          <div
            className="wa-timeline-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="wa-drawer-header">
              <div>
                <h3>{t("whatsapp.aiActivity")}</h3>
                <p>{selectedConversation?.displayName || t("whatsapp.whatsappLead")}</p>
              </div>

              <button
                className="wa-drawer-close"
                onClick={() => setShowAiActivityDrawer(false)}
              >
                ×
              </button>
            </div>

            <div className="wa-drawer-timeline-list">
              {aiActivityItems.length ? (
                aiActivityItems.map((item) => (
                  <div className="timeline-item stepper-node" key={item.id}>
                    <div className="timeline-dot node-dot-style dot-blue" />

                    <div className="timeline-content box-content-layout">
                      <div className="timeline-content-top text-row-space">
                        <h5 className="timeline-title font-bold">
                          {item.title}
                        </h5>
                        <span className="timeline-time time-stamp-meta">
                          {formatChatDateTime(item.created_at)}
                        </span>
                      </div>

                      <p className="timeline-desc desc-dim text-small">
                        {item.description}
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <p className="timeline-desc desc-dim text-small">
                  {t("whatsapp.noAiActivityYet")}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
      {showAiAssist && (
        <div
          className="wa-ai-assist-overlay"
          onClick={() => setShowAiAssist(false)}
        >
          <div
            className="wa-ai-assist-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="wa-ai-assist-header">
              <div>
                <h3>{t("whatsapp.aiAssist")}</h3>
                <p>{t("whatsapp.generateSuggestedReply")}</p>
              </div>

              <button
                className="wa-drawer-close"
                onClick={() => setShowAiAssist(false)}
              >
                ×
              </button>
            </div>

            <div className="wa-ai-assist-body">
              {aiAssistLoading ? (
                <div className="wa-ai-loading-box">
                  <span className="wa-send-spinner" />
                  <p>{t("whatsapp.aiWritingReply")}</p>
                </div>
              ) : (
                <textarea
                  className="wa-ai-reply-textarea"
                  value={aiAssistReply}
                  onChange={(e) => setAiAssistReply(e.target.value)}
                  placeholder={t("whatsapp.aiReplyPlaceholder")}
                />
              )}
            </div>

            <div className="wa-ai-assist-actions">
              <button
                className="wa-ai-secondary-btn"
                onClick={generateAiAssistReply}
                disabled={aiAssistLoading}
              >
                {t("whatsapp.regenerate")}
              </button>

              <button
                className="wa-ai-secondary-btn"
                onClick={() =>
                  navigator.clipboard?.writeText(aiAssistReply || "")
                }
                disabled={!aiAssistReply}
              >
                {t("whatsapp.copy")}
              </button>

              <button
                className="wa-ai-primary-btn"
                disabled={!aiAssistReply}
                onClick={() => {
                  setMessageText(aiAssistReply);
                  setShowAiAssist(false);
                }}
              >
                {t("whatsapp.insertReply")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
