import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import apiClient from "../../api/apiClient";
import "./pipeline.css";
import "./PipelineReference.css";
import {
  Search,
  SlidersHorizontal,
  Download,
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
  Settings2,
  Home,
  Smile,
  Paperclip,
  ImageIcon,
  Mic,
  ArrowUpRight,
  LayoutDashboard,
  Building2,
  Contact2,
  KanbanSquare,
  Megaphone,
  LineChartIcon,
  CheckSquare,
  HelpCircle,
  Settings,
  Bell,
  LogOut,
  AlertTriangle,
  FileText,
  BriefcaseBusiness,
  DollarSign,
  ShieldCheck,
  CheckCircle2,
  RefreshCw,
  Layers,
  GitFork,
  AlertCircle,
  UserCheck,
  Star,
  Handshake,
  Trophy,
  CircleX,
  Target,
  Info,
} from "lucide-react";
import PipelineListModal from "./components/PipelineListModal";
import { openFeatureAddOns, FEATURE_TO_ADDON } from "../../components/FeatureAddOns";
import { ResponsiveContainer, LineChart, Line, YAxis } from "recharts";
export default function PipelinePage() {
  const { t } = useTranslation();
  const [pipelineStats, setPipelineStats] = useState([]);
  const [workspaceOptions, setWorkspaceOptions] = useState([]);
  const [pipelineOptions, setPipelineOptions] = useState([]);
  const [activePipelineId, setActivePipelineId] = useState("");
  const [assignOpen, setAssignOpen] = useState(false);
  const [assigneeId, setAssigneeId] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [stagePerformance, setStagePerformance] = useState([]);
  const [stageEditorOpen, setStageEditorOpen] = useState(false);
  const [stageDraft, setStageDraft] = useState([]);
  const [pipelineLoadError, setPipelineLoadError] = useState(false);
  const [designView, setDesignView] = useState("board");
  const [pipelineColumns, setPipelineColumns] = useState([]);
  const [pipelineLoading, setPipelineLoading] = useState(false);
  const [movingDealId, setMovingDealId] = useState(null);
  const [search, setSearch] = useState("");
  const [showCreateDealModal, setShowCreateDealModal] = useState(false);
  const [selectedDeal, setSelectedDeal] = useState(null);
  const [selectedDealEvents, setSelectedDealEvents] = useState([]);
  const [selectedDealLoading, setSelectedDealLoading] = useState(false);
  const [riskQueue, setRiskQueue] = useState([]);
  const [forecast, setForecast] = useState(null);
  const [automationHealth, setAutomationHealth] = useState([]);
  const [operationalMetrics, setOperationalMetrics] = useState(null);
  const [forecastRange, setForecastRange] = useState(
    localStorage.getItem("pipeline_forecast_range") || "month",
  );
  const [showFilters, setShowFilters] = useState(false);
  const [scoringDealId, setScoringDealId] = useState(null);
  const [analyzingPipeline, setAnalyzingPipeline] = useState(false);
  const [pipelineInsight, setPipelineInsight] = useState(null);
  const [prioritizingDeals, setPrioritizingDeals] = useState(false);
  const [priorityInsight, setPriorityInsight] = useState(null);
  const [sendingSuggestions, setSendingSuggestions] = useState(false);
  const [showDealModal, setShowDealModal] = useState(false);
  const [editingDeal, setEditingDeal] = useState(null);
  const [savingDeal, setSavingDeal] = useState(false);
  const [deletingDeal, setDeletingDeal] = useState(false);

  const [draggingDeal, setDraggingDeal] = useState(null);
  const [dragOverStage, setDragOverStage] = useState(null);
  const [dateRange, setDateRange] = useState("this_week");
  const [pipelineViewMode, setPipelineViewMode] = useState("ai");
  const [commandActionLoading, setCommandActionLoading] = useState(null);
  const [commandOutput, setCommandOutput] = useState(null);
  const [aiMetrics, setAiMetrics] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = (message, type = "error") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  // Free accounts hit the backend FeatureAccessGuard on the AI actions, which
  // returns a 403 tagged as a subscription error. Turn that silent failure into
  // the same upgrade prompt the dashboard and sidebar use, focused on the add-on
  // that unlocks these pipeline AI features. Any other error still shows a toast.
  const handleAiActionError = (err, fallbackMsg) => {
    if (err?.isSubscriptionError || err?.status === 403) {
      openFeatureAddOns(FEATURE_TO_ADDON.advancedAiAgent);
      return;
    }
    showToast(fallbackMsg || err?.message || "Something went wrong. Please try again.");
  };

  const [activityModalOpen, setActivityModalOpen] = useState(false);
  const [activityModalEvents, setActivityModalEvents] = useState([]);
  const [activityModalOffset, setActivityModalOffset] = useState(0);
  const [activityModalHasMore, setActivityModalHasMore] = useState(false);
  const [activityModalLoading, setActivityModalLoading] = useState(false);

  const [riskModalOpen, setRiskModalOpen] = useState(false);
  const [riskModalLimit, setRiskModalLimit] = useState(5);
  const visibleRiskItems = riskQueue.slice(0, riskModalLimit);
  const riskHasMore = riskQueue.length > riskModalLimit;

  const [agents, setAgents] = useState([]);
  const [agentFilter, setAgentFilter] = useState(
    localStorage.getItem("pipeline_agent_filter") || "all",
  );
  const [pipelineFilters, setPipelineFilters] = useState({
    stage: "all",
    risk: "all",
    tag: "all",
    minValue: "",
  });

  const [createDealForm, setCreateDealForm] = useState({
    name: "",
    value: "",
    stage: "new",
    notes: "",
  });
  const statIcons = {
    users: <Users size={20} />,
    dollar: <DollarSign size={20} />,
    check: <CheckCircle2 size={20} />,
    flame: <Flame size={20} />,
    bot: <Bot size={20} />,
    alert: <AlertTriangle size={20} />,
  };

  const fetchPipelineDashboard = async () => {
    try {
      setPipelineLoading(true);
      setPipelineLoadError(false);

      const response = await apiClient.request(
        `/pipeline/dashboard?forecastRange=${encodeURIComponent(forecastRange)}&agentId=${encodeURIComponent(agentFilter)}${workspaceId ? `&workspaceId=${encodeURIComponent(workspaceId)}` : ""}`,
        {
          method: "GET",
        },
      );

      const data = response?.data || response || {};

      setOperationalMetrics(data.operationalMetrics || null);
      setStagePerformance(Array.isArray(data.stagePerformance) ? data.stagePerformance : []);
      setPipelineStats(Array.isArray(data.stats) ? data.stats : []);
      setPipelineColumns(Array.isArray(data.columns) ? data.columns : []);
      setRiskQueue(Array.isArray(data.riskQueue) ? data.riskQueue : []);
      setForecast(data.forecast || null);
      setAiMetrics(data.aiMetrics || null);
      setAutomationHealth(
        Array.isArray(data.automationHealth) ? data.automationHealth : [],
      );
      const columns = Array.isArray(data.columns) ? data.columns : [];
      // Do not auto-select the first deal. Command actions require explicit selection.
      setSelectedDeal((current) => current && columns.some((col) =>
        (col.deals || []).some((deal) => deal.id === current.id)) ? current : null);
    } catch (err) {
      console.error("Fetch pipeline dashboard error:", err);
      setPipelineLoadError(true);
    } finally {
      setPipelineLoading(false);
    }
  };

  useEffect(() => {
    apiClient.request('/pipeline/workspaces').then(r => {
      const data = r?.data || r;
      const options = Array.isArray(data) ? data : [];
      setWorkspaceOptions(options);
      setWorkspaceId(current => current || (options.length === 1 ? String(options[0].id) : ""));
    }).catch(() => setWorkspaceOptions([]));
  }, []);

  useEffect(() => {
    let alive = true;
    apiClient.request(`/pipeline/pipelines${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ''}`)
      .then(r => {
        if (!alive) return;
        const items = r?.data || r || [];
        const options = Array.isArray(items) ? items : [];
        setPipelineOptions(options);
        setActivePipelineId(current => options.some(p => String(p.id) === String(current)) ? current : (options[0]?.id || ''));
      }).catch(() => { if (alive) { setPipelineOptions([]); setActivePipelineId(''); } });
    return () => { alive = false; };
  }, [workspaceId]);

  useEffect(() => {
    fetchPipelineAgents();
  }, []);

  useEffect(() => {
    localStorage.setItem("pipeline_forecast_range", forecastRange);
    localStorage.setItem("pipeline_agent_filter", agentFilter);

    const params = new URLSearchParams(window.location.search);
    params.set("forecast", forecastRange);
    params.set("agent", agentFilter);

    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}?${params.toString()}`,
    );

    fetchPipelineDashboard();
  }, [forecastRange, agentFilter, workspaceId]);

  const moveDealToNextStage = async (deal, currentStage) => {
    const stageOrder = pipelineColumns.map(column => column.id);
    const index = stageOrder.indexOf(currentStage);
    const nextStage = stageOrder[index + 1];

    if (!deal?.id || !nextStage) return;

    try {
      setMovingDealId(deal.id);

      await apiClient.request(`/pipeline/deals/${deal.id}/move`, {
        method: "PATCH",
        body: JSON.stringify({
          stage: nextStage,
        }),
      });

      fetchPipelineDashboard();
    } catch (err) {
      console.error("Move deal error:", err);
    } finally {
      setMovingDealId(null);
    }
  };

  const visibleColumns = pipelineColumns
    .filter((column) => {
      return (
        pipelineFilters.stage === "all" || column.id === pipelineFilters.stage
      );
    })
    .map((column) => {
      const keyword = search.trim().toLowerCase();
      const isWithinDateRange = (deal) => {
        if (dateRange === "all") return true;

        const updatedAt = deal.updatedAt || deal.createdAt || deal.aiScoredAt;
        if (!updatedAt) return true;

        const date = new Date(updatedAt);
        const now = new Date();

        if (dateRange === "today") {
          return date.toDateString() === now.toDateString();
        }

        if (dateRange === "this_week") {
          const sevenDaysAgo = new Date();
          sevenDaysAgo.setDate(now.getDate() - 7);
          return date >= sevenDaysAgo;
        }

        if (dateRange === "this_month") {
          return (
            date.getMonth() === now.getMonth() &&
            date.getFullYear() === now.getFullYear()
          );
        }

        if (dateRange === "this_quarter") {
          const currentQuarter = Math.floor(now.getMonth() / 3);
          const dealQuarter = Math.floor(date.getMonth() / 3);

          return (
            dealQuarter === currentQuarter &&
            date.getFullYear() === now.getFullYear()
          );
        }

        return true;
      };
      return {
        ...column,
        deals: (column.deals || []).filter((deal) => {
          const matchesSearch = !keyword
            ? true
            : [deal.name, deal.property, deal.amount, deal.tag, deal.stage]
                .filter(Boolean)
                .some((value) => String(value).toLowerCase().includes(keyword));

          const matchesRisk =
            pipelineFilters.risk === "all" ||
            String(deal.risk || "").toLowerCase() === pipelineFilters.risk;

          const matchesTag =
            pipelineFilters.tag === "all" ||
            String(deal.tag || "").toLowerCase() === pipelineFilters.tag;

          const matchesValue =
            !pipelineFilters.minValue ||
            Number(deal.value || 0) >= Number(pipelineFilters.minValue || 0);
          const matchesDate = isWithinDateRange(deal);

          return (
            matchesSearch &&
            matchesRisk &&
            matchesTag &&
            matchesValue &&
            matchesDate
          );
        }),
      };
    });
  const createDeal = async (e) => {
    e.preventDefault();

    try {
      await apiClient.request("/pipeline/deals", {
        method: "POST",
        body: JSON.stringify({
          name: createDealForm.name,
          value: Number(createDealForm.value || 0),
          stage: createDealForm.stage,
          notes: createDealForm.notes,
        }),
      });

      setShowCreateDealModal(false);

      setCreateDealForm({
        name: "",
        value: "",
        stage: "new",
        notes: "",
      });

      fetchPipelineDashboard();
    } catch (err) {
      console.error("Create deal error:", err);
      showToast(
        err?.message || t("pipeline.createDealError"),
      );
    }
  };
  const fetchDealEvents = async (dealId) => {
    if (!dealId) return;

    try {
      setSelectedDealLoading(true);

      const response = await apiClient.request(
        `/pipeline/deals/${dealId}/events?limit=5&offset=0`,
        { method: "GET" },
      );

      const data = response?.data || response || {};
      setSelectedDealEvents(Array.isArray(data.events) ? data.events : []);
    } catch (err) {
      console.error("Fetch deal events error:", err);
      setSelectedDealEvents([]);
    } finally {
      setSelectedDealLoading(false);
    }
  };
  const selectDeal = (deal) => {
    setSelectedDeal(deal);
    fetchDealEvents(deal.id);
  };
  const reviewRiskDeal = (dealId) => {
    const allDeals = pipelineColumns.flatMap((col) => col.deals || []);
    const matchedDeal = allDeals.find(
      (deal) => String(deal.id) === String(dealId),
    );

    if (!matchedDeal) return;

    selectDeal(matchedDeal);

    setTimeout(() => {
      document
        .querySelector(".selected-deal-bottom-drilldown-inspector-panel")
        ?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
    }, 100);
  };
  const renderTrend = (trend, fallback = "—") => {
    if (!trend) return fallback;
    if (typeof trend === "string") return trend;
    return trend.text || fallback;
  };

  const getTrendClass = (trend, fallback = "text-slate") => {
    if (!trend || typeof trend === "string") return fallback;
    return trend.className || fallback;
  };
  const exportPipelineCsv = () => {
    const rows = visibleColumns.flatMap((column) =>
      (column.deals || []).map((deal) => ({
        stage: column.title,
        name: deal.name || "",
        contact: deal.property || "",
        amount: deal.amount || "",
        value: deal.value || 0,
        score: deal.score || "",
        tag: deal.tag || "",
        risk: deal.risk || "",
        nextAction: deal.action || "",
        updated: deal.time || "",
      })),
    );

    const headers = [
      t("pipeline.stage"),
      t("pipeline.dealName"),
      t("pipeline.csvContact"),
      t("pipeline.csvAmount"),
      t("pipeline.csvRawValue"),
      t("pipeline.aiScore"),
      t("pipeline.csvTag"),
      t("pipeline.risk"),
      t("pipeline.nextAction"),
      t("pipeline.csvUpdated"),
    ];

    const csv = [
      headers,
      ...rows.map((row) => [
        row.stage,
        row.name,
        row.contact,
        row.amount,
        row.value,
        row.score,
        row.tag,
        row.risk,
        row.nextAction,
        row.updated,
      ]),
    ]
      .map((row) =>
        row
          .map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`)
          .join(","),
      )
      .join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = "pipeline-deals.csv";
    link.click();

    URL.revokeObjectURL(url);
  };

  const scoreDeal = async (deal) => {
    if (!deal?.id) return;

    try {
      setScoringDealId(deal.id);

      const response = await apiClient.request(
        `/pipeline/deals/${deal.id}/score`,
        {
          method: "POST",
        },
      );

      const result = response?.data || response;

      setSelectedDeal((prev) =>
        prev?.id === deal.id
          ? {
              ...prev,
              score: `${result.score || 0}%`,
              tag: result.tag || prev.tag,
              risk: result.risk || prev.risk,
              suggestedSteps: result.nextActions || prev.suggestedSteps,
              aiReason: result.reason || prev.aiReason,
            }
          : prev,
      );

      await fetchDealEvents(deal.id);
      await fetchPipelineDashboard();
    } catch (err) {
      console.error("Score deal error:", err);
      handleAiActionError(err);
    } finally {
      setScoringDealId(null);
    }
  };

  const analyzePipeline = async () => {
    try {
      setAnalyzingPipeline(true);

      const response = await apiClient.request("/pipeline/analyze", {
        method: "POST",
      });

      const data = response?.data || response;
      setPipelineInsight(data || null);
    } catch (err) {
      console.error("Analyze pipeline error:", err);
      handleAiActionError(err);
    } finally {
      setAnalyzingPipeline(false);
    }
  };
  const autoPrioritizeDeals = async () => {
    try {
      setPrioritizingDeals(true);

      const response = await apiClient.request("/pipeline/auto-prioritize", {
        method: "POST",
      });

      const data = response?.data || response;

      setPriorityInsight(data || null);
      await fetchPipelineDashboard();

      if (selectedDeal?.id) {
        await fetchDealEvents(selectedDeal.id);
      }
    } catch (err) {
      console.error("Auto prioritize error:", err);
      handleAiActionError(err);
    } finally {
      setPrioritizingDeals(false);
    }
  };
  const sendAiSuggestions = async () => {
    if (!selectedDeal?.id) return;

    try {
      setSendingSuggestions(true);

      await apiClient.request(
        `/pipeline/deals/${selectedDeal.id}/send-suggestions`,
        {
          method: "POST",
        },
      );

      await fetchDealEvents(selectedDeal.id);
    } catch (err) {
      console.error("Send AI suggestions error:", err);
      handleAiActionError(err);
    } finally {
      setSendingSuggestions(false);
    }
  };
  const exportPipelineReport = () => {
    const report = {
      generatedAt: new Date().toISOString(),
      stats: pipelineStats,
      forecast,
      riskQueue,
      automationHealth,
      columns: pipelineColumns.map((col) => ({
        stage: col.title,
        count: col.count,
        amount: col.amount,
        insight: col.insight,
        deals: (col.deals || []).map((deal) => ({
          name: deal.name,
          amount: deal.amount,
          score: deal.score,
          tag: deal.tag,
          risk: deal.risk,
          nextAction: deal.action,
          updated: deal.time,
        })),
      })),
    };

    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: "application/json",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "pipeline-ai-report.json";
    link.click();

    URL.revokeObjectURL(url);
  };
  const openDealModal = (deal) => {
    setEditingDeal({
      id: deal.id,
      name: deal.name || "",
      value: deal.value || "",
      stage: deal.stage || "new",
      notes: deal.notes || "",
    });

    setShowDealModal(true);
  };
  const updateDeal = async (e) => {
    e.preventDefault();
    if (!editingDeal?.id) return;

    try {
      setSavingDeal(true);

      await apiClient.request(`/pipeline/deals/${editingDeal.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editingDeal.name,
          value: Number(editingDeal.value || 0),
          stage: editingDeal.stage,
          notes: editingDeal.notes,
        }),
      });

      setShowDealModal(false);
      setEditingDeal(null);
      await fetchPipelineDashboard();

      if (selectedDeal?.id === editingDeal.id) {
        await fetchDealEvents(editingDeal.id);
      }
    } catch (err) {
      console.error("Update deal error:", err);
    } finally {
      setSavingDeal(false);
    }
  };

  const deleteDeal = async () => {
    if (!editingDeal?.id) return;

    try {
      setDeletingDeal(true);

      await apiClient.request(`/pipeline/deals/${editingDeal.id}`, {
        method: "DELETE",
      });

      setShowDealModal(false);
      setEditingDeal(null);

      if (selectedDeal?.id === editingDeal.id) {
        setSelectedDeal(null);
        setSelectedDealEvents([]);
      }

      await fetchPipelineDashboard();
    } catch (err) {
      console.error("Delete deal error:", err);
    } finally {
      setDeletingDeal(false);
    }
  };
  const handleDropDeal = async (targetStage) => {
    if (!draggingDeal?.id || !targetStage) return;

    if (draggingDeal.stage === targetStage) {
      setDraggingDeal(null);
      setDragOverStage(null);
      return;
    }

    try {
      setMovingDealId(draggingDeal.id);

      await apiClient.request(`/pipeline/deals/${draggingDeal.id}/move`, {
        method: "PATCH",
        body: JSON.stringify({
          stage: targetStage,
        }),
      });

      await fetchPipelineDashboard();

      if (selectedDeal?.id === draggingDeal.id) {
        setSelectedDeal((prev) =>
          prev ? { ...prev, stage: targetStage } : prev,
        );
        await fetchDealEvents(draggingDeal.id);
      }
    } catch (err) {
      console.error("Drop deal error:", err);
    } finally {
      setMovingDealId(null);
      setDraggingDeal(null);
      setDragOverStage(null);
    }
  };

  const commandMoveDeal = async (stage) => {
    if (!selectedDeal?.id || !stage) return;

    try {
      setCommandActionLoading(`move-${stage}`);

      await apiClient.request(`/pipeline/deals/${selectedDeal.id}/move`, {
        method: "PATCH",
        body: JSON.stringify({ stage }),
      });

      setSelectedDeal((prev) => (prev ? { ...prev, stage } : prev));
      await fetchPipelineDashboard();
      await fetchDealEvents(selectedDeal.id);
    } catch (err) {
      console.error("Command move deal error:", err);
    } finally {
      setCommandActionLoading(null);
    }
  };

  const commandScoreDeal = async () => {
    if (!selectedDeal?.id) return;

    try {
      setCommandActionLoading("score");

      const response = await apiClient.request(
        `/pipeline/deals/${selectedDeal.id}/score`,
        { method: "POST" },
      );

      const result = response?.data || response;

      setSelectedDeal((prev) =>
        prev
          ? {
              ...prev,
              score: `${result.score || 0}%`,
              tag: result.tag || prev.tag,
              risk: result.risk || prev.risk,
              suggestedSteps: result.nextActions || prev.suggestedSteps,
              aiReason: result.reason || prev.aiReason,
            }
          : prev,
      );

      await fetchDealEvents(selectedDeal.id);
      await fetchPipelineDashboard();
    } catch (err) {
      console.error("Command score deal error:", err);
      handleAiActionError(err);
    } finally {
      setCommandActionLoading(null);
    }
  };

  const commandGenerateFollowUp = async () => {
    if (!selectedDeal?.id) return;

    try {
      setCommandActionLoading("followup");

      const response = await apiClient.request(
        `/pipeline/deals/${selectedDeal.id}/generate-followup`,
        { method: "POST" },
      );

      const data = response?.data || response;

      setCommandOutput(data || null);
      await fetchDealEvents(selectedDeal.id);
    } catch (err) {
      console.error("Command generate follow-up error:", err);
      handleAiActionError(err);
    } finally {
      setCommandActionLoading(null);
    }
  };

  const commandSendSuggestions = async () => {
    if (!selectedDeal?.id) return;

    try {
      setCommandActionLoading("suggestions");

      await apiClient.request(
        `/pipeline/deals/${selectedDeal.id}/send-suggestions`,
        { method: "POST" },
      );

      await fetchDealEvents(selectedDeal.id);
    } catch (err) {
      console.error("Command send suggestions error:", err);
      handleAiActionError(err);
    } finally {
      setCommandActionLoading(null);
    }
  };

  const commandAssignDeal = async () => {
    if (!selectedDeal?.id || !assigneeId) return;
    try {
      setCommandActionLoading('assign');
      await apiClient.request(`/pipeline/deals/${selectedDeal.id}/assign`, {
        method: 'PATCH', body: JSON.stringify({ assignedTo: assigneeId }),
      });
      setSelectedDeal(current => current ? { ...current, assignedTo: assigneeId } : current);
      setAssignOpen(false);
      setAssigneeId('');
      await fetchPipelineDashboard();
      await fetchDealEvents(selectedDeal.id);
      showToast('Item assigned successfully', 'success');
    } catch (err) {
      showToast(err?.message || 'Unable to assign this item');
    } finally { setCommandActionLoading(null); }
  };

  const scrollToSelectedDeal = () => {
    document
      .querySelector(".selected-deal-bottom-drilldown-inspector-panel")
      ?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
  };

  const openActivityModal = async () => {
    if (!selectedDeal?.id) return;

    setActivityModalOpen(true);
    setActivityModalEvents([]);
    setActivityModalOffset(0);
    await loadMoreActivity(true);
  };

  const loadMoreActivity = async (reset = false) => {
    if (!selectedDeal?.id) return;

    const nextOffset = reset ? 0 : activityModalOffset;

    try {
      setActivityModalLoading(true);

      const response = await apiClient.request(
        `/pipeline/deals/${selectedDeal.id}/events?limit=10&offset=${nextOffset}`,
        { method: "GET" },
      );

      const data = response?.data || response || {};
      const events = Array.isArray(data.events) ? data.events : [];

      setActivityModalEvents((prev) => (reset ? events : [...prev, ...events]));
      setActivityModalOffset(nextOffset + events.length);
      setActivityModalHasMore(Boolean(data.pagination?.hasMore));
    } catch (err) {
      console.error("Load activity error:", err);
    } finally {
      setActivityModalLoading(false);
    }
  };
  const fetchPipelineAgents = async () => {
    try {
      const response = await apiClient.request("/pipeline/agents", {
        method: "GET",
      });

      const data = response?.data || response || [];
      setAgents(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Fetch pipeline agents error:", err);
      setAgents([]);
    }
  };
  const mobilePipelineTotalDeals = visibleColumns.reduce(
    (sum, col) => sum + Number(col.count ?? col.deals?.length ?? 0),
    0,
  );

  const getMobileStagePercent = (col) => {
    const count = Number(col.count ?? col.deals?.length ?? 0);
    if (!mobilePipelineTotalDeals) return 0;
    return Math.round((count / mobilePipelineTotalDeals) * 100);
  };

  const getRiskDealDetails = (row) => {
    const allDeals = pipelineColumns.flatMap((col) => col.deals || []);
    const matchedDeal = allDeals.find(
      (deal) => String(deal.id) === String(row?.id),
    );

    const rawScore =
      matchedDeal?.score ??
      row?.winProbability ??
      row?.probability ??
      row?.score ??
      null;

    const scoreNumber =
      rawScore === null || rawScore === undefined || rawScore === ""
        ? null
        : Number(String(rawScore).replace("%", ""));

    return {
      matchedDeal,
      probability: Number.isFinite(scoreNumber) ? `${scoreNumber}%` : "-",
      subtitle:
        matchedDeal?.property ||
        row?.plan ||
        row?.company ||
        row?.reason ||
        "-",
      closeDate:
        row?.closeDate ||
        row?.expectedCloseDate ||
        matchedDeal?.closeDate ||
        matchedDeal?.expectedCloseDate ||
        "-",
      inactivity:
        row?.inactivity ||
        row?.inactiveFor ||
        row?.reason ||
        "-",
    };
  };

  const renderMobileStageIcon = (stageId) => {
    switch (String(stageId || "").toLowerCase()) {
      case "new":
        return <Plus size={30} />;
      case "qualified":
        return <UserCheck size={30} />;
      case "proposal":
      case "showing":
        return <FileText size={29} />;
      case "negotiation":
      case "offer":
        return <Handshake size={30} />;
      case "won":
      case "closed":
        return <Trophy size={30} />;
      case "lost":
        return <CircleX size={30} />;
      default:
        return <GitFork size={29} />;
    }
  };

  return (
    <div className="pipeline-container-layout pipeline-page pipeline-reference">
      <div className="heading_page">
        <Users className="header-icon" size={20} />
        <h1>{t("pipeline.pageTitle")}</h1>
      </div>
      <p className="sub_head">{t("pipeline.subheading")}</p>
      <header className="pipeline-page-header">
        <div className="header-global-actions">
          <div className="header-search-input-wrapper">
            <Search size={16} className="search-icon-inside" />
            <input
              type="text"
              placeholder={t("pipeline.searchPlaceholder")}
              className="global-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            className={`secondary-btn filter-btn ${showFilters ? "active" : ""}`}
            onClick={() => setShowFilters((prev) => !prev)}
          >
            <SlidersHorizontal size={15} /> {t("pipeline.filters")}
          </button>
          <button
            className={`secondary-btn active-view-btn ${
              pipelineViewMode === "ai" ? "active" : ""
            }`}
            onClick={() =>
              setPipelineViewMode((prev) => (prev === "ai" ? "standard" : "ai"))
            }
          >
            <Sparkles size={15} />
            {pipelineViewMode === "ai"
              ? t("pipeline.aiPipelineView")
              : t("pipeline.standardView")}
          </button>
          <button className="secondary-btn" onClick={exportPipelineCsv}>
            <Download size={15} /> {t("pipeline.export")}
          </button>
          <button
            className="primary-btn"
            onClick={() => setShowCreateDealModal(true)}
          >
            <Plus size={16} /> {t("pipeline.addDeal")}
          </button>
        </div>
      </header>

      <div className="pipeline-design-desktop">
        <div className="pd-heading-row">
          <h1>{t("pipelineDesign.heading", "Pipeline")}</h1></div>
          <div className="pd-toolbar">
            <label className="pd-select"><select aria-label={t("pipelineDesign.workspace", "Active Workspace")} value={workspaceId} onChange={e=>{setWorkspaceId(e.target.value);setActivePipelineId("");setSelectedDeal(null);setPipelineInsight(null)}}><option value="">{t("pipelineDesign.workspace", "Active Workspace")}</option>{workspaceOptions.map(w=><option key={w.id} value={w.id}>{w.name||w.id}</option>)}</select></label>
            <label className="pd-select"><select aria-label={t("pipelineDesign.mainPipeline", "Main Pipeline")} value={activePipelineId} onChange={e=>{ const id=e.target.value;setActivePipelineId(id);const item=pipelineOptions.find(p=>String(p.id)===String(id));if(item?.workspaceId && String(item.workspaceId)!==String(workspaceId)){setWorkspaceId(String(item.workspaceId));}setSelectedDeal(null);setPipelineInsight(null); }}><option value="" disabled>{t("pipelineDesign.mainPipeline", "Main Pipeline")}</option>{pipelineOptions.map(p=><option key={p.id} value={p.id}>{p.name}{!workspaceId ? ` (${workspaceOptions.find(w=>w.id===p.workspaceId)?.name||p.workspaceId})` : ""}</option>)}</select></label>
            <label className="pd-select"><select aria-label={t("pipeline.allStages")} value={pipelineFilters.stage} onChange={e=>setPipelineFilters(v=>({...v,stage:e.target.value}))}><option value="all">{t("pipeline.allStages")}</option>{pipelineColumns.map(c=><option key={c.id} value={c.id}>{c.title||c.name||c.id}</option>)}</select></label>
            <label className="pd-select"><select aria-label={t("pipeline.allAgents")} value={agentFilter} onChange={e=>setAgentFilter(e.target.value)}><option value="all">{t("pipeline.allAgents")}</option>{agents.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
            <div className="pd-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={t("pipelineDesign.searchPipeline", "Search pipeline…")}/></div>
            <div className="pd-header-actions">            <button onClick={exportPipelineCsv}><Download size={17}/>{t("pipeline.export")}</button>            <button className="pd-primary" onClick={()=>setShowCreateDealModal(true)}><Plus size={17}/>{t("pipelineDesign.addItem", "Add Item")}</button></div>
            <button className="pd-filter-disclosure" aria-label={t("pipeline.filters")} title={t("pipeline.filters")} aria-expanded={showFilters} onClick={()=>setShowFilters(v=>!v)}><SlidersHorizontal size={17}/></button>
          </div>
        {showFilters && <div className="pd-filters"><button onClick={()=>{setAgentFilter("all");setPipelineFilters(v=>({...v,stage:"all"}));setSearch("")}}>{t("pipeline.resetFilters")}</button></div>}
        <div className="pd-kpis">
          {[
            ["activeItems",pipelineColumns.reduce((n,c)=>n+(c.deals||[]).filter(d=>!["won","lost","closed","completed"].includes(String(d.stage||c.id).toLowerCase())).length,0),Users,"blue","open"],
            ["addedPeriod",operationalMetrics?.addedThisPeriod ?? null,Plus,"green","last30"],
            ["completedPeriod",operationalMetrics?.completedThisPeriod ?? null,CheckCircle2,"purple","last30"],
            ["needsAttention",riskQueue.length,AlertTriangle,"orange","current"],
            ["overdue",operationalMetrics?.overdueFollowUps ?? null,Clock3,"pink","dueNow"],
            ["avgStage",operationalMetrics?.averageTimeInStageDays ?? null,TrendingUp,"indigo","noActivity"],
          ].map(([key,value,Icon,color,desc])=><div className="pd-kpi" key={key}><span className={`pd-icon ${color}`}><Icon size={24}/></span><div><span>{t(`pipelineDesign.${key}`)}</span><strong>{pipelineLoading?"…":pipelineLoadError?"—":value??"—"}</strong><small>{t(`pipelineDesign.${desc}`)}</small></div></div>)}
        </div>
        <div className="pd-main">
        <section className="pd-board pd-card"><div className="pd-card-heading"><h2><Users size={21}/>{t("pipelineDesign.board", "Pipeline Board")}</h2><div className="pd-view-toggle"><button className={designView==="board"?"active":""} onClick={()=>setDesignView("board")}><KanbanSquare size={15}/>{t("pipelineDesign.boardBtn", "Board")}</button><button className={designView==="list"?"active":""} onClick={()=>setDesignView("list")}><Layers size={15}/>{t("pipelineDesign.list", "List")}</button></div><span className="pd-stage-hint"><Info size={14}/>{t("pipelineDesign.stagesInfo", "Stages follow your workspace configuration.")}</span><button onClick={()=>{setStageDraft(pipelineColumns.map(c=>({key:c.id,label:c.title||c.name||c.id,color:"#3b82f6"})));setStageEditorOpen(true)}}><Settings size={16}/>{t("pipelineDesign.manageStages", "Manage Stages")}</button></div>
          {pipelineLoadError ? <div className="pd-board-state" role="alert"><AlertTriangle size={34}/><h2>{t("pipelineDesign.loadErrorTitle", "Couldn’t load pipeline data")}</h2><p>{t("pipelineDesign.loadError", "There was a problem loading pipeline data. Please try again.")}</p><button onClick={fetchPipelineDashboard}>{t("pipelineDesign.retry", "Retry")}</button></div> : pipelineLoading ? <div className="pd-board-state" role="status"><RefreshCw size={24}/>{t("common.loading", "Loading…")}</div> : <div className={`pd-stage-grid ${designView === "list" ? "pd-stage-grid--list" : ""}`}>{visibleColumns.map((column,i)=><div className="pd-stage" key={column.id} onDragOver={e=>e.preventDefault()} onDrop={()=>{if(draggingDeal)handleDropDeal(column.id)}}><header><span className={`pd-dot pd-dot-${i%6}`}/><strong>{column.title||column.name||column.label||column.id}</strong><span className="pd-stage-count">{(column.deals||[]).length} {t("pipelineDesign.items", "items")}</span><button aria-label={t("pipelineDesign.addItem", "Add Item")} onClick={()=>{setCreateDealForm(v=>({...v,stage:column.id}));setShowCreateDealModal(true)}}><MoreVertical size={17}/></button></header>{(column.deals||[]).length ? (column.deals||[]).map(deal=><button draggable onDragStart={()=>setDraggingDeal(deal)} className="pd-deal" key={deal.id} onClick={()=>selectDeal(deal)}><strong>{deal.name}</strong><span>{deal.amount||"—"}</span><small>{deal.stage||column.id}</small></button>):<div className="pd-empty-stage"><FileText size={26}/><p>{t("pipelineDesign.noItems", "No items yet.")}</p><button onClick={()=>{setCreateDealForm(v=>({...v,stage:column.id}));setShowCreateDealModal(true)}}><Plus size={14}/>{t("pipelineDesign.addItem", "Add Item")}</button></div>}</div>)}</div>}
        </section>
        <section className="pd-card pd-detail"><h2>{t("pipelineDesign.itemDetails", "Item Details")}</h2><div className="pd-selected"><div><FileText size={27} className="pd-selected-icon"/><div><h2>{selectedDeal?.name||t("pipelineDesign.selectItem", "Select an item to view details")}</h2><p>{selectedDeal?.name ? (selectedDeal.amount||"—") : t("pipelineDesign.detailsSub", "Owner, stage, follow-ups and activity will appear here.")}</p></div></div><div><span>{t("pipelineDesign.assigned", "Assigned To")}</span><strong>{selectedDeal?.assignedTo||"—"}</strong></div><div><span>{t("pipelineDesign.stage", "Stage")}</span><strong>{selectedDeal?.stage||"—"}</strong></div><div><span>{t("pipelineDesign.nextAction", "Next Action")}</span><strong>{selectedDeal?.nextAction||"—"}</strong></div></div><div className="pd-command-actions"><button disabled={!selectedDeal?.id} onClick={commandScoreDeal}><Brain size={16}/>{t("pipelineDesign.reviewAi", "Review with AI")}</button><button disabled={!selectedDeal?.id} onClick={commandGenerateFollowUp}><Calendar size={16}/>{t("pipelineDesign.scheduleFollowup", "Schedule Follow-Up")}</button><button disabled={!selectedDeal?.id} onClick={()=>{setAssigneeId(selectedDeal?.assignedTo||"");setAssignOpen(true)}}><Users size={16}/>{t("pipelineDesign.assign", "Assign")}</button><select aria-label={t("pipelineDesign.moveStage", "Move Stage")} disabled={!selectedDeal?.id} value={selectedDeal?.stage||""} onChange={e=>commandMoveDeal(e.target.value)}><option value="" disabled>{t("pipelineDesign.moveStage", "Move Stage")}</option>{pipelineColumns.map(c=><option key={c.id} value={c.id}>{c.title||c.name||c.id}</option>)}</select><button disabled={!selectedDeal?.id} onClick={openActivityModal}><Clock3 size={16}/>{t("pipelineDesign.timeline", "Timeline")}</button></div></section>
        </div>
        <section className="pd-insights"><span className="pd-insights-icon"><Brain size={30}/></span><div className="pd-insights-copy"><h2>{t("pipelineDesign.insights", "AI Pipeline Insights")}</h2><p>{t("pipelineDesign.insightSub", "Identify stalled items and recommend next actions.")}</p></div><div className="pd-insight-result"><Info size={18}/>{pipelineInsight?.headline || t("pipelineDesign.noAnalysis", "No analysis generated yet.")}</div><div className="pd-insight-buttons"><button className="pd-primary" disabled={analyzingPipeline} onClick={analyzePipeline}><Brain size={17}/>{t("pipelineDesign.analyze", "Analyze Pipeline")}</button><button onClick={autoPrioritizeDeals} disabled={prioritizingDeals}>{t("pipelineDesign.review", "Review Priorities")}</button></div></section>
        <div className="pd-three"><section className="pd-card"><div className="pd-card-heading"><h2><AlertTriangle size={20} color="#ef4444"/>{t("pipelineDesign.needsAttention", "Needs Attention")}</h2><button onClick={()=>setShowFilters(true)}>{t("pipelineDesign.viewAll", "View All")}</button></div>{riskQueue.length?riskQueue.slice(0,5).map((d,i)=><button className="pd-risk-row" key={d.id||i} onClick={()=>reviewRiskDeal(d.id)}>{d.name||d.dealName||"—"}<ArrowRight size={14}/></button>):<div className="pd-empty"><AlertTriangle size={29}/>{t("pipelineDesign.noAttention", "No items need attention.")}</div>}</section>
        <section className="pd-card"><div className="pd-card-heading"><h2><LineChartIcon size={20}/>{t("pipelineDesign.stagePerformance", "Stage Performance")}</h2></div><div className="pd-table-head"><span>{t("pipelineDesign.stage", "Stage")}</span><span>{t("pipelineDesign.items", "items")}</span><span>{t("pipelineDesign.avgTime", "Avg Time")}</span></div>{visibleColumns.map(c=><div className="pd-table-row" key={c.id}><span>{c.title||c.name||c.id}</span><span>{(c.deals||[]).length}</span><span>{stagePerformance.find(s=>s.stage===c.id)?.averageTimeInStageDays == null ? "—" : `${stagePerformance.find(s=>s.stage===c.id).averageTimeInStageDays}d`}</span></div>)}</section>
        <section className="pd-card"><div className="pd-card-heading"><h2><Settings size={20} color="#2563eb"/>{t("pipelineDesign.automationStatus", "Automation Status")}</h2></div>{["Follow-Up Automation", "Pipeline Sync", "AI Prioritization"].map((name) => {
          const matched = automationHealth.find((item) => String(item.title || item.name || "").toLowerCase() === name.toLowerCase());
          return <div className="pd-automation-row" key={name}><span>{name}</span><strong title={matched ? String(matched.state || matched.status || "Unknown") : "Not verified"}>{matched?.state || matched?.status || "—"}</strong></div>;
        })}<p className="pd-note"><Info size={14}/>{t("pipelineDesign.verifyStatus", "Status appears after verification.")}</p></section></div>
        {stageEditorOpen && <div className="pd-modal-backdrop" role="presentation" onMouseDown={(event)=>{if(event.target===event.currentTarget)setStageEditorOpen(false)}}>
          <section className="pd-stage-modal" role="dialog" aria-modal="true" aria-labelledby="pd-stage-modal-title">
            <header className="pd-stage-modal-header">
              <div className="pd-stage-modal-title"><span className="pd-stage-modal-icon"><Settings2 size={20}/></span><div><h2 id="pd-stage-modal-title">{t("pipelineDesign.manageStages", "Manage Stages")}</h2><p>{t("pipelineDesign.stageConfiguration", "Configure stages for your active workspace.")}</p></div></div>
              <button type="button" className="pd-stage-modal-close" aria-label="Close" onClick={()=>setStageEditorOpen(false)}>×</button>
            </header>
            <div className="pd-stage-modal-body">
              <div className="pd-stage-modal-columns"><span>{t("pipelineDesign.stage", "Stage")}</span><span>{t("pipelineDesign.stageKey", "Internal ID")}</span></div>
              {stageDraft.map((stage,index)=><div className="pd-stage-edit-row" key={stage.key}>
                <div className="pd-stage-edit-input"><span className="pd-stage-edit-dot" style={{background:stage.color||"#3b82f6"}}/><input value={stage.label} aria-label={`${t("pipelineDesign.stage", "Stage")} ${index+1}`} onChange={event=>setStageDraft(previous=>previous.map((value,i)=>i===index?{...value,label:event.target.value}:value))}/></div>
                <code title={stage.key}>{stage.key}</code>
              </div>)}
            </div>
            <footer className="pd-stage-modal-footer">
              <button type="button" className="pd-stage-modal-cancel" onClick={()=>setStageEditorOpen(false)}>{t("common.cancel", "Cancel")}</button>
              <button type="button" className="pd-stage-modal-save" disabled={!workspaceId||stageDraft.some(stage=>!stage.label.trim())} onClick={async()=>{try {await apiClient.request('/pipeline/stages',{method:'PATCH',body:JSON.stringify({workspaceId,stages:stageDraft})});setStageEditorOpen(false);await fetchPipelineDashboard()}catch(error){showToast(error.message||'Unable to save stages')}}}>{t("common.save", "Save Changes")}</button>
            </footer>
          </section>
        </div>}
        {assignOpen && selectedDeal?.id && <div className="pd-assign-overlay" role="presentation" onClick={()=>setAssignOpen(false)}><div className="pd-assign-dialog" role="dialog" aria-modal="true" aria-label={t("pipelineDesign.assign", "Assign")} onClick={e=>e.stopPropagation()}><h3>{t("pipelineDesign.assign", "Assign")}: {selectedDeal.name}</h3><p>{t("pipelineDesign.workspace", "Active Workspace")}</p><select aria-label={t("pipelineDesign.assigned", "Assigned To")} value={assigneeId} onChange={e=>setAssigneeId(e.target.value)}><option value="">{t("pipelineDesign.assigned", "Assigned To")}</option>{agents.map(a=><option key={a.id} value={a.id}>{a.name||a.email}</option>)}</select><div className="pd-assign-dialog-actions"><button type="button" onClick={()=>setAssignOpen(false)}>Cancel</button><button type="button" disabled={!assigneeId||commandActionLoading==='assign'} onClick={commandAssignDeal}>{t("pipelineDesign.assign", "Assign")}</button></div></div></div>}

      </div>

      <div className="pipeline-legacy-desktop">
      {/* CONTROLS & DRILLDOWN FILTER BAR */}
      {showFilters && (
        <section className="pipeline-horizontal-filters">
          {/* 1. Date Filter */}
          <div className="secondary-btn dropdown-filter">
            <div>
              <Calendar size={15} />
              <select
                value={dateRange}
                onChange={(e) => setDateRange(e.target.value)}
              >
                <option value="today">{t("pipeline.today")}</option>
                <option value="this_week">{t("pipeline.thisWeek")}</option>
                <option value="this_month">{t("pipeline.thisMonth")}</option>
                <option value="this_quarter">
                  {t("pipeline.thisQuarter")}
                </option>
                <option value="all">{t("pipeline.allTime")}</option>
              </select>
            </div>
            <ChevronDown size={14} />
          </div>

          {/* 2. Sources Filter */}
          <div className="secondary-btn dropdown-filter">
            <div>
              <DollarSign size={15} />
              <input
                type="number"
                placeholder={t("pipeline.minValuePlaceholder")}
                value={pipelineFilters.minValue}
                onChange={(e) =>
                  setPipelineFilters((prev) => ({
                    ...prev,
                    minValue: e.target.value,
                  }))
                }
              />
            </div>
          </div>

          {/* 3. Stages Filter */}
          <div className="secondary-btn dropdown-filter">
            <div>
              <GitFork size={15} />
              <select
                value={pipelineFilters.stage}
                onChange={(e) =>
                  setPipelineFilters((prev) => ({
                    ...prev,
                    stage: e.target.value,
                  }))
                }
              >
                <option value="all">{t("pipeline.allStages")}</option>
                <option value="new">{t("pipeline.new")}</option>
                <option value="qualified">{t("pipeline.qualified")}</option>
                <option value="proposal">{t("pipeline.proposal")}</option>
                <option value="negotiation">
                  {t("pipeline.negotiation")}
                </option>
                <option value="won">{t("pipeline.won")}</option>
                <option value="lost">{t("pipeline.lost")}</option>
              </select>
            </div>
            <ChevronDown size={14} />
          </div>

          {/* 4. Priorities Filter */}
          <div className="secondary-btn dropdown-filter">
            <div>
              <AlertCircle size={15} />
              <select
                value={pipelineFilters.risk}
                onChange={(e) =>
                  setPipelineFilters((prev) => ({
                    ...prev,
                    risk: e.target.value,
                  }))
                }
              >
                <option value="all">{t("pipeline.allPriorities")}</option>
                <option value="low">{t("pipeline.low")}</option>
                <option value="medium">{t("pipeline.medium")}</option>
                <option value="high">{t("pipeline.high")}</option>
              </select>
            </div>
            <ChevronDown size={14} />
          </div>

          {/* 5. AI Scores Filter */}
          <div className="secondary-btn dropdown-filter">
            <div>
              <Sparkles size={15} />
              <select
                value={pipelineFilters.tag}
                onChange={(e) =>
                  setPipelineFilters((prev) => ({
                    ...prev,
                    tag: e.target.value,
                  }))
                }
              >
                <option value="all">{t("pipeline.allAiScores")}</option>
                <option value="hot">{t("pipeline.hot")}</option>
                <option value="warm">{t("pipeline.warm")}</option>
                <option value="cool">{t("pipeline.cool")}</option>
                <option value="won">{t("pipeline.won")}</option>
                <option value="lost">{t("pipeline.lost")}</option>
              </select>
            </div>
            <ChevronDown size={14} />
          </div>

          {/* 6. Agents Filter */}
          <div className="secondary-btn dropdown-filter">
            <div>
              <UserCheck size={15} />
              <select
                value={agentFilter}
                onChange={(e) => setAgentFilter(e.target.value)}
              >
                <option value="all">{t("pipeline.allAgents")}</option>

                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name} ({agent.totalDeals})
                  </option>
                ))}
              </select>
            </div>
            <ChevronDown size={14} />
          </div>
          <button
            className="secondary-btn filter-btn"
            onClick={() => {
              setSearch("");
              setAgentFilter("all");
              setPipelineFilters({
                stage: "all",
                risk: "all",
                tag: "all",
                minValue: "",
              });
            }}
          >
            {t("pipeline.resetFilters")}
          </button>
        </section>
      )}

      {/* SUMMARY STATS GRID */}
      <section
        className={`pipeline-stats-cards-grid ${
          pipelineViewMode === "ai" ? "is-ai-view" : "is-standard-view"
        }`}
      >
        {pipelineStats.map((card, idx) => (
          <div className="pipeline-stat-card-item" key={idx}>
            <div className={`stat-card-icon-box ${card.className}`}>
              {statIcons[card.iconKey]}
            </div>
            <div className="stat-card-content-wrapper">
              <span className="stat-card-label-title">{card.title}</span>
              <h2 className="stat-card-numeric-value">{card.value}</h2>
              <span className={`stat-card-trend-indicator ${card.changeClass}`}>
                {card.change}
              </span>
            </div>
          </div>
        ))}
      </section>

      {/* AI INSIGHTS NOTIFICATION BANNER */}
      {pipelineViewMode === "ai" && (
        <section className="ai-intelligence-insight-banner">
          <div className="ai-banner-left-info">
            <div className="ai-sparkle-avatar-glow">
              <Brain size={22} className="text-white" />
            </div>
            <div className="ai-banner-text-details">
              <div className="flex items-center gap-2 mb-1">
                <h3 className="ai-banner-header-title">
                  {t("pipeline.aiPipelineIntelligence")}
                </h3>
                <span className="ai-intelligence-active-badge">
                  {t("pipeline.active")}
                </span>
              </div>
              <p className="ai-banner-description">
                {t("pipeline.aiBannerDescription")}
              </p>
              {pipelineInsight && (
                <div className="pipeline-ai-analysis-result">
                  <strong>{pipelineInsight.headline}</strong>
                  <p>{pipelineInsight.revenueAtRiskReason}</p>
                </div>
              )}
              {priorityInsight && (
                <div className="pipeline-ai-analysis-result">
                  <strong>{t("pipeline.aiPrioritizationComplete")}</strong>
                  <p>{priorityInsight.summary}</p>
                </div>
              )}
            </div>
          </div>

          <div className="ai-banner-metrics-container">
            {[
              aiMetrics?.confidence,
              aiMetrics?.revenueAtRisk,
              aiMetrics?.expectedClosings,
            ].map((metric, index) => (
              <div
                className={`ai-metric-column-box ai-metric-column-box-${index + 1}`}
                key={index}
              >
                <div className="ai-mobile-metric-icon" aria-hidden="true">
                  {index === 0 ? (
                    <Star size={34} />
                  ) : index === 1 ? (
                    <AlertTriangle size={34} />
                  ) : (
                    <Building2 size={34} />
                  )}
                </div>

                <div className="ai-mobile-metric-main">
                  <span className="ai-metric-box-label">
                    {metric?.label || t("pipeline.metricFallback")}
                  </span>

                  <div className="ai-metric-content-wrapper">
                    <div className="ai-metric-value-group">
                      <strong className="ai-metric-box-value">
                        {metric?.value || "0"}
                      </strong>

                      <span
                        className={metric?.badgeClass || "ai-metric-pill-blue"}
                      >
                        {metric?.badge || t("pipeline.pending")}
                      </span>
                    </div>

                    <div className="ai-mini-chart-inline">
                      <ResponsiveContainer width="100%" height={24}>
                        <LineChart data={metric?.chart || [{ v: 0 }, { v: 0 }]}>
                          <YAxis hide domain={["dataMin", "dataMax"]} />
                          <Line
                            type="monotone"
                            dataKey="v"
                            strokeWidth={1.5}
                            dot={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="ai-mobile-metric-progress">
                    <span />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="ai-banner-action-buttons-group">
            <div className="ai-mobile-actions-heading">
              <Sparkles size={36} />
              <h3>
                {t("pipeline.pipelineIntelligenceActions", {
                  defaultValue: "Pipeline Intelligence Actions",
                })}
              </h3>
              <p>
                {t("pipeline.pipelineIntelligenceActionsSubtitle", {
                  defaultValue: "AI-powered tools to optimize your pipeline",
                })}
              </p>
            </div>

            <div className="ai-mobile-actions-list">
              <button
                className="ai-action-primary-trigger-btn"
                onClick={analyzePipeline}
                disabled={analyzingPipeline}
              >
                <span className="ai-action-icon-box">
                  <Sparkles size={34} />
                </span>

                <span className="ai-action-copy">
                  <strong>
                    {analyzingPipeline
                      ? t("pipeline.analyzing")
                      : t("pipeline.analyzePipeline")}
                  </strong>
                  <small>
                    {t("pipeline.analyzePipelineDescription", {
                      defaultValue: "Get AI insights and recommendations",
                    })}
                  </small>
                </span>

                <ArrowRight className="ai-action-chevron" size={28} />
              </button>

              <button
                className="ai-action-secondary-trigger-btn"
                onClick={autoPrioritizeDeals}
                disabled={prioritizingDeals}
              >
                <span className="ai-action-icon-box">
                  <Building2 size={34} />
                </span>

                <span className="ai-action-copy">
                  <strong>
                    {prioritizingDeals
                      ? t("pipeline.prioritizing")
                      : t("pipeline.autoPrioritizeDeals")}
                  </strong>
                  <small>
                    {t("pipeline.autoPrioritizeDealsDescription", {
                      defaultValue:
                        "Let AI rank and prioritize your best opportunities",
                    })}
                  </small>
                </span>

                <ArrowRight className="ai-action-chevron" size={28} />
              </button>

              <button
                className="ai-action-secondary-trigger-btn"
                onClick={exportPipelineReport}
              >
                <span className="ai-action-icon-box">
                  <Download size={34} />
                </span>

                <span className="ai-action-copy">
                  <strong>{t("pipeline.exportReport")}</strong>
                  <small>
                    {t("pipeline.exportReportDescription", {
                      defaultValue: "Download your pipeline report",
                    })}
                  </small>
                </span>

                <ArrowRight className="ai-action-chevron" size={28} />
              </button>
            </div>

            <div className="ai-mobile-actions-footer">
              <AlertCircle size={34} />
              <p>
                {t("pipeline.pipelineActionsFooter", {
                  defaultValue:
                    "AI analyzes deal velocity, risk, and value to help you focus on what closes.",
                })}
              </p>
              <TrendingUp size={34} />
            </div>
          </div>
        </section>
      )}

      {/* KANBAN BOARD SECTION */}
      <section className="pipeline-mobile-stages-panel">
        <div className="pipeline-mobile-stages-heading">
          <GitFork size={38} />
          <h2>
            {t("pipeline.pipelineStages", {
              defaultValue: "Pipeline Stages",
            })}
          </h2>
          <p>
            {t("pipeline.pipelineStagesSubtitle", {
              defaultValue: "Track deals across every stage of your pipeline",
            })}
          </p>
        </div>

        <div className="pipeline-mobile-stage-list">
          {pipelineLoading ? (
            <div className="pipeline-mobile-stages-loading">
              <RefreshCw size={20} className="spin" />
              {t("pipeline.loadingPipeline")}
            </div>
          ) : visibleColumns.length ? (
            visibleColumns.map((col) => (
              <button
                type="button"
                key={col.id}
                className={`pipeline-mobile-stage-card stage-${String(
                  col.id || "",
                ).toLowerCase()}`}
                onClick={() => {
                  setPipelineFilters((prev) => ({
                    ...prev,
                    stage: col.id,
                  }));

                  setTimeout(() => {
                    document
                      .querySelector(
                        `.kanban-stage-column-wrapper[data-stage-id="${col.id}"]`,
                      )
                      ?.scrollIntoView({
                        behavior: "smooth",
                        block: "start",
                      });
                  }, 50);
                }}
              >
                <span className="pipeline-mobile-stage-icon">
                  {renderMobileStageIcon(col.id)}
                </span>

                <span className="pipeline-mobile-stage-copy">
                  <strong className="pipeline-mobile-stage-title">
                    {col.title}
                  </strong>

                  <b className="pipeline-mobile-stage-count">
                    {Number(col.count ?? col.deals?.length ?? 0)}
                  </b>

                  <span className="pipeline-mobile-stage-meta">
                    <em>{col.amount || "$0"}</em>
                    <i>•</i>
                    <span>
                      {getMobileStagePercent(col)}%{" "}
                      {t("pipeline.ofPipeline", {
                        defaultValue: "of pipeline",
                      })}
                    </span>
                  </span>
                </span>
              </button>
            ))
          ) : (
            <div className="pipeline-mobile-stages-loading">
              {t("pipeline.noDealsFound", {
                defaultValue: "No pipeline stages available",
              })}
            </div>
          )}
        </div>

        <div className="pipeline-mobile-stages-footer">
          <AlertCircle size={31} />
          <p>
            {t("pipeline.pipelineStagesFooter", {
              defaultValue:
                "Keep your pipeline moving and focus on the deals that matter most.",
            })}
          </p>
          <TrendingUp size={32} />
        </div>
      </section>

      <div className="pipeline-desktop-kanban-wrap">
        <section className="pipeline-kanban-board-scrollable-container">
          {pipelineLoading ? (
            <div className="pipeline-loading-state">
              <RefreshCw size={18} className="spin" />
              {t("pipeline.loadingPipeline")}
            </div>
          ) : (
            visibleColumns.map((col) => (
              <div
                className={`kanban-stage-column-wrapper ${
                  dragOverStage === col.id ? "drag-over" : ""
                }`}
                data-stage-id={col.id}
                key={col.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverStage(col.id);
                }}
                onDragLeave={() => setDragOverStage(null)}
                onDrop={() => handleDropDeal(col.id)}
              >
                <div className="kanban-column-header-details">
                  <div className="flex justify-between items-center w-full">
                    <div className="flex items-center gap-2">
                      <span className={`column-status-dot dot-${col.id}`}></span>
                      <h3 className="column-stage-title-text">{col.title}</h3>
                    </div>
                  </div>
                </div>

                <div className="kanban-sub flex items-center gap-2 text-xs text-slate-500">
                  <span className="column-deals-counter-badge">
                    {t("pipeline.dealsCount", { count: col.count })}
                  </span>
                  <span className="column-header-divider">•</span>
                  <span className="column-aggregate-financial-sum">
                    {col.amount}
                  </span>
                </div>

                <div className="kanban-column-ai-insight-strip">
                  <span>
                    {t("pipeline.aiInsightLabel", { insight: col.insight })}
                  </span>
                </div>

                <div className="kanban-cards-vertical-stack">
                  {col.deals.map((deal, dIdx) => (
                    <div
                      className={`kanban-deal-card-item ${
                        selectedDeal?.id === deal.id ? "active" : ""
                      } ${draggingDeal?.id === deal.id ? "dragging" : ""}`}
                      key={deal.id}
                      draggable
                      onDragStart={() => setDraggingDeal(deal)}
                      onDragEnd={() => {
                        setDraggingDeal(null);
                        setDragOverStage(null);
                      }}
                      onClick={() => selectDeal(deal)}
                    >
                      <div className="deal-card-header-top-row">
                        <div
                          className={`deal-card-avatar-circle ${deal.avatarClass}`}
                        >
                          {deal.avatarInitials}
                        </div>

                        <div className="deal-card-lead-identity">
                          <div className="flex justify-between items-start w-full">
                            <h4 className="deal-card-client-name">{deal.name}</h4>

                            <span
                              className={`deal-card-temperature-tag tag-${deal.tag.toLowerCase()}`}
                            >
                              {deal.tag}
                            </span>
                          </div>
                          <span className="deal-card-property-title">
                            {deal.property}
                          </span>
                          <strong className="deal-card-financial-value">
                            {deal.amount}
                          </strong>
                        </div>
                        <button
                          className="deal-card-context-menu-trigger"
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openDealModal(deal);
                          }}
                        >
                          <MoreVertical size={14} />
                        </button>
                      </div>

                      <div className="deal-card-ai-score-metric-row">
                        <div className="flex justify-between items-center mb-1">
                          <span className="ai-score-label-text">
                            {t("pipeline.aiScore")}
                          </span>
                          <span className="ai-score-numeric-percentage">
                            {deal.score}
                          </span>
                        </div>
                        <div className="ai-score-horizontal-progress-bar-bg">
                          <div
                            className="ai-score-horizontal-progress-fill-active"
                            style={{ width: deal.score }}
                          ></div>
                        </div>
                      </div>

                      <div className="deal-card-recommended-next-action-box">
                        <div className="flex justify-between items-center">
                          <span className="next-action-label-title">
                            {t("pipeline.nextBestAction")}
                          </span>
                          <span className="next-action-timestamp-clock">
                            <Clock3 size={11} /> {deal.time}
                          </span>
                        </div>
                        <span className="next-action-description-text">
                          <Clock3 size={11} /> {deal.action}
                        </span>
                      </div>

                      <div className="deal-card-bottom-interactive-action-triggers">
                        <button
                          className="deal-card-footer-action-trigger-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            scoreDeal(deal);
                          }}
                          disabled={scoringDealId === deal.id}
                        >
                          <Sparkles size={12} />
                          {scoringDealId === deal.id
                            ? t("pipeline.scoring")
                            : t("pipeline.score")}
                        </button>
                        <button
                          className="deal-card-footer-action-trigger-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            moveDealToNextStage(deal, col.id);
                          }}
                          disabled={movingDealId === deal.id || col.id === "lost"}
                        >
                          <ArrowUpRight size={12} />
                          {movingDealId === deal.id
                            ? t("pipeline.moving")
                            : t("pipeline.move")}
                        </button>
                      </div>
                    </div>
                  ))}

                  <button
                    className="kanban-column-add-deal-inline-trigger-btn"
                    onClick={() => {
                      setCreateDealForm((prev) => ({
                        ...prev,
                        stage: col.id,
                      }));
                      setShowCreateDealModal(true);
                    }}
                  >
                    <Plus size={14} /> {t("pipeline.addDeal")}
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      </div>

      {/* SPLIT BOTTOM INTELLIGENCE GRID */}
      {pipelineViewMode === "ai" && (
        <section className="pipeline-bottom-split-intelligence-grid">
          {/* PANEL 1: AI DEAL RISK QUEUE */}
          <div className="bottom-intelligence-card-panel risk-queue-panel">
            <div className="mobile-risk-queue-layout">
              <div className="mobile-risk-queue-heading">
                <AlertTriangle size={42} />
                <h2>{t("pipeline.aiDealRiskQueue", { defaultValue: "AI Deal Risk Queue" })}</h2>
                <p>{t("pipeline.riskQueueMobileSubtitle", { defaultValue: "Deals that need your attention" })}</p>
              </div>

              <div className="mobile-risk-deals-list">
                {riskQueue.length ? (
                  riskQueue.map((row, index) => {
                    const details = getRiskDealDetails(row);
                    const status = String(row.status || "medium").toLowerCase();
                    const statusLabel =
                      status === "high"
                        ? t("pipeline.highRisk", { defaultValue: "High Risk" })
                        : status === "low"
                          ? t("pipeline.lowRisk", { defaultValue: "Low Risk" })
                          : t("pipeline.mediumRisk", { defaultValue: "Medium Risk" });

                    const RiskIcon =
                      index % 3 === 0 ? Building2 : index % 3 === 1 ? Handshake : Users;

                    return (
                      <button
                        type="button"
                        className={`mobile-risk-deal-card risk-${status}`}
                        key={row.id}
                        onClick={() => reviewRiskDeal(row.id)}
                      >
                        <div className="mobile-risk-deal-top">
                          <span className="mobile-risk-deal-icon">
                            <RiskIcon size={31} />
                          </span>

                          <span className="mobile-risk-deal-main">
                            <strong>{row.name || t("pipeline.unnamedDeal", { defaultValue: "Deal" })}</strong>
                            <small>{details.subtitle}</small>
                            <b>{row.value || "$0"}</b>
                          </span>

                          <span className="mobile-risk-deal-status">
                            <em>{statusLabel}</em>
                            <small>{details.inactivity}</small>
                          </span>

                          <ArrowRight className="mobile-risk-deal-chevron" size={28} />
                        </div>

                        <div className="mobile-risk-deal-metrics">
                          <span className="mobile-risk-metric">
                            <TrendingUp size={24} />
                            <span>
                              <small>{t("pipeline.winProbability", { defaultValue: "Win Probability" })}</small>
                              <strong>{details.probability}</strong>
                            </span>
                          </span>

                          <span className="mobile-risk-metric">
                            <DollarSign size={24} />
                            <span>
                              <small>{t("pipeline.revenueAtRisk", { defaultValue: "Revenue at Risk" })}</small>
                              <strong>{row.value || "$0"}</strong>
                            </span>
                          </span>

                          <span className="mobile-risk-metric">
                            <Calendar size={24} />
                            <span>
                              <small>{t("pipeline.closeDate", { defaultValue: "Close Date" })}</small>
                              <strong>{details.closeDate}</strong>
                            </span>
                          </span>
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div className="mobile-risk-empty-state">
                    <AlertTriangle size={30} />
                    <strong>{t("pipeline.noAtRiskDeals")}</strong>
                    <span>{t("pipeline.pipelineHealthy")}</span>
                  </div>
                )}
              </div>

              <div className="mobile-risk-queue-footer">
                <AlertCircle size={31} />
                <p>{t("pipeline.riskQueueFooter", { defaultValue: "Focus on high-risk deals to improve win rate and protect your revenue." })}</p>
                <TrendingUp size={32} />
              </div>
            </div>

            <div className="desktop-risk-queue-layout">
              <div className="intelligence-card-header-row">
                <div className="flex items-center gap-2">
                  <AlertTriangle size={18} className="intelligence-header-icon" />
                  <h3 className="intelligence-card-main-title">{t("pipeline.aiDealRiskQueue")}</h3>
                  <span className="intelligence-card-sub-header-counter">
                    {t("pipeline.atRiskDealsAttention", { count: riskQueue.length })}
                  </span>
                </div>
                <button
                  className="intelligence-view-all-navigation-link"
                  onClick={() => {
                    setRiskModalLimit(5);
                    setRiskModalOpen(true);
                  }}
                >
                  {t("pipeline.viewAll")} <ArrowRight size={14} />
                </button>
              </div>

              <div className="risk-queue-table-rows-wrapper">
                {riskQueue.length ? (
                  riskQueue.map((row) => (
                    <div className="risk-queue-table-row-item" key={row.id}>
                      <span className="risk-table-cell-property-name">{row.name}</span>
                      <strong className="risk-table-cell-deal-value">{row.value}</strong>
                      <span className="risk-table-cell-risk-reason-desc">{row.reason}</span>
                      <span className={`risk-table-cell-severity-badge status-${String(row.status || "medium").toLowerCase()}`}>
                        {row.status}
                      </span>
                      <button
                        className="risk-table-cell-action-review-trigger-btn"
                        onClick={() => reviewRiskDeal(row.id)}
                      >
                        {t("pipeline.review")}
                      </button>
                    </div>
                  ))
                ) : (
                  <div className="risk-queue-table-row-item">
                    <span className="risk-table-cell-property-name">{t("pipeline.noAtRiskDeals")}</span>
                    <strong className="risk-table-cell-deal-value">$0</strong>
                    <span className="risk-table-cell-risk-reason-desc">{t("pipeline.pipelineHealthy")}</span>
                    <span className="risk-table-cell-severity-badge status-medium">{t("pipeline.low")}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* PANEL 2: REVENUE FORECAST */}
          <div className="bottom-intelligence-card-panel revenue-forecast-panel">
            {/* MOBILE / TABLET REVENUE FORECAST */}
            <div className="mobile-revenue-forecast-layout">
              <div className="mobile-revenue-forecast-heading">
                <TrendingUp size={48} />
                <h2>
                  {t("pipeline.revenueForecast", {
                    defaultValue: "Revenue Forecast",
                  })}
                </h2>
                <p>
                  {t("pipeline.revenueForecastMobileSubtitle", {
                    defaultValue: "Real-time forecast of your pipeline revenue",
                  })}
                </p>
              </div>

              <div className="mobile-revenue-forecast-cards">
                <div className="mobile-forecast-card forecast-purple">
                  <span className="mobile-forecast-icon">
                    <DollarSign size={38} />
                  </span>

                  <div className="mobile-forecast-content">
                    <span className="mobile-forecast-label">
                      {t("pipeline.forecastedRevenue")}
                    </span>
                    <strong>
                      {forecast?.forecastedRevenue || "$0"}
                    </strong>
                    <small>
                      {t("pipeline.totalPipelineValue", {
                        defaultValue: "Total Pipeline Value",
                      })}
                    </small>

                    <div className="mobile-forecast-progress">
                      <span style={{ width: "72%" }} />
                    </div>
                  </div>
                </div>

                <div className="mobile-forecast-card forecast-green">
                  <span className="mobile-forecast-icon">
                    <CheckSquare size={36} />
                  </span>

                  <div className="mobile-forecast-content">
                    <span className="mobile-forecast-label">
                      {t("pipeline.expectedClosings", {
                        defaultValue: "Expected Closings",
                      })}
                    </span>
                    <strong>
                      {forecast?.forecastedClosings || "$0"}
                    </strong>
                    <small>
                      {forecastRange === "week"
                        ? t("pipeline.thisWeek")
                        : forecastRange === "quarter"
                          ? t("pipeline.thisQuarter")
                          : forecastRange === "year"
                            ? t("pipeline.thisYear")
                            : t("pipeline.thisMonth")}
                    </small>

                    <div className="mobile-forecast-progress">
                      <span style={{ width: "63%" }} />
                    </div>
                  </div>
                </div>

                <div className="mobile-forecast-card forecast-orange">
                  <span className="mobile-forecast-icon">
                    <TrendingUp size={36} />
                  </span>

                  <div className="mobile-forecast-content">
                    <span className="mobile-forecast-label">
                      {t("pipeline.pipelineVelocity")}
                    </span>
                    <strong>
                      {forecast?.pipelineVelocity || "-"}
                    </strong>
                    <small>
                      {t("pipeline.perWeek", {
                        defaultValue: "Per Week",
                      })}
                    </small>

                    <div className="mobile-forecast-progress">
                      <span style={{ width: "70%" }} />
                    </div>
                  </div>
                </div>

                <div className="mobile-forecast-card forecast-pink">
                  <span className="mobile-forecast-icon">
                    <Target size={36} />
                  </span>

                  <div className="mobile-forecast-content">
                    <span className="mobile-forecast-label">
                      {t("pipeline.closeConfidence")}
                    </span>
                    <strong>
                      {forecast?.closeConfidence || "0%"}
                    </strong>
                    <small>
                      {renderTrend(
                        forecast?.closeConfidenceTrend,
                        t("pipeline.mediumConfidence"),
                      )}
                    </small>

                    <div className="mobile-forecast-progress">
                      <span
                        style={{
                          width: `${Math.max(
                            0,
                            Math.min(
                              100,
                              Number(
                                String(
                                  forecast?.closeConfidence || "0",
                                ).replace("%", ""),
                              ) || 0,
                            ),
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="mobile-revenue-forecast-footer">
                <Info size={32} />
                <p>
                  {forecast?.description ||
                    t("pipeline.revenueForecastFooter", {
                      defaultValue:
                        "AI analyzes your pipeline data to provide accurate revenue forecasts and probabilities.",
                    })}
                </p>
                <TrendingUp size={36} />
              </div>
            </div>

            {/* DESKTOP REVENUE FORECAST */}
            <div className="desktop-revenue-forecast-layout">
              <div className="intelligence-card-header-row">
                <div className="flex items-center gap-2">
                  <LineChartIcon size={18} className="intelligence-header-icon" />
                  <h3 className="intelligence-card-main-title">
                    {t("pipeline.revenueForecast")}
                  </h3>
                </div>
                <div className="secondary-btn compact-dropdown-trigger">
                  <select
                    value={forecastRange}
                    onChange={(e) => setForecastRange(e.target.value)}
                  >
                    <option value="week">{t("pipeline.thisWeek")}</option>
                    <option value="month">{t("pipeline.thisMonth")}</option>
                    <option value="quarter">{t("pipeline.thisQuarter")}</option>
                    <option value="year">{t("pipeline.thisYear")}</option>
                  </select>
                </div>
              </div>

              <div className="revenue-forecast-metrics-grid-quad">
                <div className="revenue-forecast-metric-quad-card">
                  <span className="forecast-quad-card-label">
                    {t("pipeline.forecastedRevenue")}
                  </span>
                  <strong className="forecast-quad-card-large-numeric">
                    {forecast?.forecastedRevenue || "$0"}
                  </strong>
                  <span
                    className={`forecast-quad-card-trend-subtext ${getTrendClass(
                      forecast?.forecastedRevenueTrend,
                    )}`}
                  >
                    {renderTrend(forecast?.forecastedRevenueTrend)}
                  </span>
                </div>

                <div className="revenue-forecast-metric-quad-card">
                  <span className="forecast-quad-card-label">
                    {t("pipeline.forecastedClosings")}
                  </span>
                  <strong className="forecast-quad-card-large-numeric">
                    {forecast?.forecastedClosings || 0}
                  </strong>
                  <span
                    className={`forecast-quad-card-trend-subtext ${getTrendClass(
                      forecast?.forecastedClosingsTrend,
                    )}`}
                  >
                    {renderTrend(forecast?.forecastedClosingsTrend)}
                  </span>
                </div>

                <div className="revenue-forecast-metric-quad-card">
                  <span className="forecast-quad-card-label">
                    {t("pipeline.pipelineVelocity")}
                  </span>
                  <strong className="forecast-quad-card-large-numeric">
                    {forecast?.pipelineVelocity || "0x"}
                  </strong>
                  <span
                    className={`forecast-quad-card-trend-subtext ${getTrendClass(
                      forecast?.pipelineVelocityTrend,
                    )}`}
                  >
                    {renderTrend(forecast?.pipelineVelocityTrend)}
                  </span>
                </div>

                <div className="revenue-forecast-metric-quad-card">
                  <span className="forecast-quad-card-label">
                    {t("pipeline.closeConfidence")}
                  </span>
                  <strong className="forecast-quad-card-large-numeric">
                    {forecast?.closeConfidence || "0%"}
                  </strong>
                  <span
                    className={`forecast-quad-card-trend-subtext ${getTrendClass(
                      forecast?.closeConfidenceTrend,
                    )}`}
                  >
                    {renderTrend(
                      forecast?.closeConfidenceTrend,
                      t("pipeline.mediumConfidence"),
                    )}
                  </span>
                </div>
              </div>

              <p className="revenue-forecast-footer-explanatory-text">
                {forecast?.description || t("pipeline.noForecastAvailable")}
              </p>
            </div>
          </div>

          {/* PANEL 3: AUTOMATION HEALTH */}
          <div className="bottom-intelligence-card-panel">
            <div className="intelligence-card-header-row">
              <div className="flex items-center gap-2">
                <Settings size={18} className="intelligence-header-icon" />
                <h3 className="intelligence-card-main-title">
                  {t("pipeline.automationHealth")}
                </h3>
              </div>
              <span className="automation-global-status-indicator-pill">
                <span className="live-status-dot-green"></span>{" "}
                {t("pipeline.allSystemsOperational")}
              </span>
            </div>

            <div className="automation-health-list-rows-stack">
              {automationHealth.map((item, iIdx) => (
                <div className="automation-health-row-item" key={iIdx}>
                  <div className="flex items-center gap-2">
                    <CheckSquare
                      size={14}
                      className="automation-item-check-icon"
                    />
                    <span className="automation-health-item-title-text">
                      {item.title}
                    </span>
                  </div>
                  <span className="automation-health-item-status-active-badge">
                    {item.state}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}


      {/* MOBILE SELECTED DEAL DETAIL */}
      <section className="mobile-selected-deal-detail-panel">
        {selectedDeal ? (
          <>
            <div className="mobile-selected-deal-summary-card">
              <div className="mobile-selected-deal-summary-top">
                <div className="mobile-selected-deal-avatar">
                  {selectedDeal?.avatarInitials ||
                    String(selectedDeal?.name || "D")
                      .split(" ")
                      .map((part) => part?.[0] || "")
                      .join("")
                      .slice(0, 2)
                      .toUpperCase()}
                </div>

                <div className="mobile-selected-deal-title-block">
                  <h2>{selectedDeal?.name || t("pipeline.selectADeal")}</h2>
                  <p>{selectedDeal?.property || t("pipeline.noDealSelected")}</p>
                  <strong>{selectedDeal?.amount || "$0"}</strong>
                  <span className="mobile-selected-deal-probability-inline">
                    • {selectedDeal?.score || "0%"}{" "}
                    {t("pipeline.probability", { defaultValue: "Probability" })}
                  </span>
                </div>

                <div className="mobile-selected-deal-stage-block">
                  <span className="mobile-selected-deal-stage-pill">
                    {String(selectedDeal?.stage || "new").toUpperCase()}
                  </span>
                  <small>
                    {t("pipeline.expectedClose", {
                      defaultValue: "Expected Close",
                    })}
                    :{" "}
                    {selectedDeal?.expectedCloseDate ||
                      selectedDeal?.closeDate ||
                      "-"}
                  </small>
                </div>

                <ArrowRight className="mobile-selected-deal-top-chevron" size={28} />
              </div>

              <div className="mobile-selected-deal-summary-metrics">
                <div className="mobile-selected-summary-metric">
                  <DollarSign size={26} />
                  <span>{t("pipeline.dealValue")}</span>
                  <strong>{selectedDeal?.amount || "$0"}</strong>
                </div>

                <div className="mobile-selected-summary-metric">
                  <Target size={26} />
                  <span>
                    {t("pipeline.probability", {
                      defaultValue: "Probability",
                    })}
                  </span>
                  <strong>{selectedDeal?.score || "0%"}</strong>
                </div>

                <div className="mobile-selected-summary-metric">
                  <Calendar size={26} />
                  <span>
                    {t("pipeline.forecastedClose", {
                      defaultValue: "Forecasted Close",
                    })}
                  </span>
                  <strong>
                    {selectedDeal?.expectedCloseDate ||
                      selectedDeal?.closeDate ||
                      "-"}
                  </strong>
                </div>

                <div className="mobile-selected-summary-metric">
                  <Users size={26} />
                  <span>
                    {t("pipeline.dealOwner", {
                      defaultValue: "Deal Owner",
                    })}
                  </span>
                  <strong>
                    {selectedDeal?.ownerName ||
                      selectedDeal?.owner?.name ||
                      selectedDeal?.agentName ||
                      "-"}
                  </strong>
                </div>
              </div>
            </div>

            <div className="mobile-selected-deal-activity-card">
              <div className="mobile-selected-deal-activity-heading">
                <h3>{t("pipeline.dealActivity")}</h3>
                <span />
              </div>

              <div className="mobile-selected-deal-activity-list">
                {selectedDealLoading ? (
                  <div className="mobile-selected-deal-activity-empty">
                    {t("pipeline.loadingActivity")}
                  </div>
                ) : selectedDealEvents.length ? (
                  selectedDealEvents.slice(0, 4).map((event, index) => {
                    const ActivityIcon =
                      index === 0
                        ? Send
                        : index === 1
                          ? MessageCircle
                          : index === 2
                            ? Brain
                            : Phone;

                    return (
                      <div
                        className="mobile-selected-deal-activity-row"
                        key={event.id || index}
                      >
                        <span className="mobile-selected-activity-timeline-dot" />

                        <div className="mobile-selected-activity-icon">
                          <ActivityIcon size={23} />
                        </div>

                        <div className="mobile-selected-activity-copy">
                          <strong>
                            {event.metadata?.title ||
                              event.title ||
                              t("pipeline.dealActivityItem")}
                          </strong>
                          <span>
                            {event.metadata?.date ||
                              event.createdAt ||
                              event.timeAgo ||
                              t("pipeline.recentlyUpdated")}
                          </span>
                        </div>

                        <ArrowRight size={24} />
                      </div>
                    );
                  })
                ) : (
                  <div className="mobile-selected-deal-activity-empty">
                    {t("pipeline.noActivityYet")}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="mobile-selected-view-all-activity"
                onClick={openActivityModal}
                disabled={!selectedDeal?.id}
              >
                {t("pipeline.viewAllActivity", {
                  defaultValue: "View All Activity",
                })}
                <ArrowRight size={18} />
              </button>
            </div>

            <div className="mobile-selected-deal-action-cards">
              <button
                type="button"
                className="mobile-selected-action-card action-purple"
                onClick={sendAiSuggestions}
                disabled={sendingSuggestions || !selectedDeal?.id}
              >
                <span className="mobile-selected-action-icon">
                  <Sparkles size={28} />
                </span>
                <span className="mobile-selected-action-copy">
                  <strong>
                    {t("pipeline.aiSuggestedNextSteps")}
                  </strong>
                  <small>
                    {t("pipeline.aiSuggestedNextStepsDescription", {
                      defaultValue:
                        "Recommended actions to move this deal forward",
                    })}
                  </small>
                </span>
                <ArrowRight size={26} />
              </button>

              <button
                type="button"
                className="mobile-selected-action-card action-red"
                onClick={commandGenerateFollowUp}
                disabled={!selectedDeal?.id || commandActionLoading === "followup"}
              >
                <span className="mobile-selected-action-icon">
                  <MessageCircle size={28} />
                </span>
                <span className="mobile-selected-action-copy">
                  <strong>
                    {t("pipeline.followUpActions", {
                      defaultValue: "Follow-Up Actions",
                    })}
                  </strong>
                  <small>
                    {t("pipeline.followUpActionsDescription", {
                      defaultValue:
                        "Tasks and follow-ups to keep this deal moving",
                    })}
                  </small>
                </span>
                <ArrowRight size={26} />
              </button>

              <button
                type="button"
                className="mobile-selected-action-card action-amber"
              >
                <span className="mobile-selected-action-icon">
                  <Users size={28} />
                </span>
                <span className="mobile-selected-action-copy">
                  <strong>
                    {t("pipeline.stakeholderEngagement", {
                      defaultValue: "Stakeholder Engagement",
                    })}
                  </strong>
                  <small>
                    {t("pipeline.stakeholderEngagementDescription", {
                      defaultValue:
                        "Key people involved and engagement insights",
                    })}
                  </small>
                </span>
                <ArrowRight size={26} />
              </button>

              <button
                type="button"
                className="mobile-selected-action-card action-green"
                onClick={commandScoreDeal}
                disabled={!selectedDeal?.id || commandActionLoading === "score"}
              >
                <span className="mobile-selected-action-icon">
                  <TrendingUp size={28} />
                </span>
                <span className="mobile-selected-action-copy">
                  <strong>
                    {t("pipeline.dealInsightsAnalysis", {
                      defaultValue: "Deal Insights & Analysis",
                    })}
                  </strong>
                  <small>
                    {t("pipeline.dealInsightsAnalysisDescription", {
                      defaultValue:
                        "AI insights, win probability and deal health",
                    })}
                  </small>
                </span>
                <ArrowRight size={26} />
              </button>

              <button
                type="button"
                className="mobile-selected-action-card action-blue"
              >
                <span className="mobile-selected-action-icon">
                  <ShieldCheck size={28} />
                </span>
                <span className="mobile-selected-action-copy">
                  <strong>
                    {t("pipeline.riskCompetitionMonitor", {
                      defaultValue: "Risk & Competition Monitor",
                    })}
                  </strong>
                  <small>
                    {t("pipeline.riskCompetitionMonitorDescription", {
                      defaultValue:
                        "Identify risks, competitors and objections",
                    })}
                  </small>
                </span>
                <ArrowRight size={26} />
              </button>
            </div>

            <div className="mobile-selected-deal-personalized-note">
              <Info size={30} />
              <p>
                {t("pipeline.personalizedRecommendationsNote", {
                  defaultValue:
                    "All recommendations are personalized based on deal stage, activity, and historical win patterns.",
                })}
              </p>
              <TrendingUp size={34} />
            </div>
          </>
        ) : (
          <div className="mobile-selected-deal-empty">
            {t("pipeline.selectADeal")}
          </div>
        )}
      </section>

      {/* SELECTED DEAL BOTTOM DRILLDOWN VIEW CARD */}
      <section className="selected-deal-bottom-drilldown-inspector-panel desktop-selected-deal-inspector">
        <div className="inspector-panel-grid-layout">
          <div className="select-deal">
            <div className="inspector-left-identity-column">
              <span className="inspector-section-small-overhead-label">
                {t("pipeline.selectedDeal")}
              </span>
              <div className="flex items-start gap-3 mt-2">
                <div
                  className={`inspector-deal-avatar-circle ${selectedDeal?.avatarClass || "avatar-purple"}`}
                >
                  {selectedDeal?.avatarInitials || "D"}
                </div>
                <div className="inspector-deal-wrap">
                  <h4 className="inspector-deal-client-name">
                    {selectedDeal?.name || t("pipeline.selectADeal")}
                  </h4>

                  <span className="inspector-deal-property-title">
                    {selectedDeal?.property || t("pipeline.noDealSelected")}
                  </span>
                  <div className="flex items-center gap-2 mt-2">
                    <strong className="inspector-deal-financial-value">
                      {selectedDeal?.amount || "$0"}
                    </strong>
                    <span
                      className={`deal-card-temperature-tag tag-${String(selectedDeal?.tag || "warm").toLowerCase()}`}
                    >
                      {selectedDeal?.tag || t("pipeline.warm")}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="inspector-center-metrics-column">
              <div className="inspector-metric-box-card">
                <span className="inspector-metric-card-label">
                  {t("pipeline.aiScore")}
                </span>
                <div className="flex items-baseline gap-2 mt-1">
                  <strong className="inspector-metric-card-large-value">
                    {selectedDeal?.score || "0%"}
                  </strong>
                </div>
                <div className="inspector-metric-horizontal-progress-bar-bg">
                  <div
                    className="inspector-metric-horizontal-progress-fill"
                    style={{ width: selectedDeal?.score || "0%" }}
                  ></div>
                </div>
              </div>

              <div className="inspector-metric-box-card">
                <span className="inspector-metric-card-label">
                  {t("pipeline.risk")}
                </span>
                <strong className="inspector-metric-card-large-value text-red mt-1 tag-hot">
                  {selectedDeal?.risk || t("pipeline.low")}
                </strong>
              </div>

              <div className="inspector-metric-box-card">
                <span className="inspector-metric-card-label">
                  {t("pipeline.stage")}
                </span>
                <div className="flex items-center gap-2 mt-2">
                  <span
                    className={`column-status-dot dot-${selectedDeal?.stage || "new"}`}
                  ></span>
                  <strong className="inspector-metric-card-standard-text tag-purple">
                    {selectedDeal?.stage || "new"}
                  </strong>
                </div>
              </div>

              <div className="ofmobile inspector-metric-box-card">
                <span className="inspector-metric-card-label">
                {t("pipeline.nextAction")}
              </span>
                <div className="follow-up flex items-center gap-1 mt-2 text-slate-800 font-semibold">
                  <Calendar size={14} />{" "}
                  <span>{selectedDeal?.action || t("pipeline.noAction")}</span>
                </div>
                <span className="inspector-metric-card-sub-timestamp">
                  <Clock3 size={11} />{" "}
                  {selectedDeal?.time || t("pipeline.recentlyUpdated")}
                </span>
              </div>
            </div>
            <div className="mobile inspector-metric-box-card">
              <span className="inspector-metric-card-label">
                {t("pipeline.nextAction")}
              </span>
              <div className="follow-up-right">
                <span className="inspector-metric-card-sub-timestamp">
                  <Clock3 size={11} />{" "}
                  {selectedDeal?.time || t("pipeline.recentlyUpdated")}
                </span>
                <div className="follow-up flex items-center gap-1 mt-2 text-slate-800 font-semibold">
                  <Calendar size={14} />{" "}
                  <span>{selectedDeal?.action || t("pipeline.noAction")}</span>
                </div>
              </div>
            </div>
          </div>
          <div className="inspector-deal-activity-log-column">
            <div className="flex justify-between items-center mb-2">
              <span className="inspector-section-small-overhead-label">
                {t("pipeline.dealActivity")}
              </span>
              <button
                className="intelligence-view-all-navigation-link text-xs"
                onClick={openActivityModal}
                disabled={!selectedDeal?.id}
              >
                {t("pipeline.viewAll")}
              </button>
            </div>
            <div className="inspector-activity-logs-mini-stack">
              {selectedDealLoading ? (
                <div className="inspector-activity-log-row-item">
                  <span className="activity-log-dot-indicator blue-dot"></span>
                  <span className="activity-log-description-text">
                    {t("pipeline.loadingActivity")}
                  </span>
                </div>
              ) : selectedDealEvents.length ? (
                selectedDealEvents.map((event) => (
                  <div
                    className="inspector-activity-log-row-item"
                    key={event.id}
                  >
                    <span className="activity-log-dot-indicator blue-dot"></span>
                    <span className="activity-log-description-text">
                      {event.metadata?.title || t("pipeline.dealActivityItem")}
                    </span>
                    <span className="activity-log-relative-timestamp">
                      {event.timeAgo || t("pipeline.recentlyUpdated")}
                    </span>
                  </div>
                ))
              ) : (
                <div className="inspector-activity-log-row-item">
                  <span className="activity-log-dot-indicator green-dot"></span>
                  <span className="activity-log-description-text">
                    {t("pipeline.noActivityYet")}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="inspector-ai-next-steps-actions-column">
            <span className="inspector-section-small-overhead-label">
              {t("pipeline.aiSuggestedNextSteps")}
            </span>
            {selectedDeal?.aiReason && (
              <p className="inspector-ai-reason-text">
                {selectedDeal.aiReason}
              </p>
            )}
            <div className="inspector-ai-action-steps-rows-stack mt-2">
              {(selectedDeal?.suggestedSteps || []).length ? (
                selectedDeal.suggestedSteps.map((step, index) => (
                  <div
                    className="inspector-ai-action-step-row-item"
                    key={index}
                  >
                    <span className="ai-step-title-text">{step.title}</span>
                    <span
                      className={`ai-step-impact-badge impact-${String(
                        step.impact || "medium",
                      ).toLowerCase()}`}
                    >
                      {step.impactLabel || t("pipeline.mediumImpact")}
                    </span>
                  </div>
                ))
              ) : (
                <div className="inspector-ai-action-step-row-item">
                  <span className="ai-step-title-text">
                    {t("pipeline.noAiSuggestions")}
                  </span>
                  <span className="ai-step-impact-badge impact-medium">
                    {t("pipeline.pending")}
                  </span>
                </div>
              )}
            </div>
            <button
              className="inspector-ai-action-primary-trigger-cta-btn"
              onClick={sendAiSuggestions}
              disabled={sendingSuggestions || !selectedDeal?.id}
            >
              {sendingSuggestions
                ? t("pipeline.sending")
                : t("pipeline.sendAiSuggestions")}
            </button>
          </div>
        </div>
      </section>

      {/* BOTTOM REVENUE COMMAND CENTER BAR */}
      <section className="revenue-command-center-sticky-bottom-bar">
        <div className="command-center-left">
          <div className="command-center-sparkle-avatar-box">
            <Sparkles size={20} className="text-white" />
          </div>

          <div className="command-center-wrap">
            <h3 className="command-center-main-title">
              {selectedDeal?.name || t("pipeline.revenueCommandCenter")}
            </h3>

            <p className="command-center-sub-description">
              {selectedDeal
                ? t("pipeline.commandCenterDealSummary", {
                    amount: selectedDeal.amount || "$0",
                    stage: selectedDeal.stage || "new",
                    score: selectedDeal.score || "0%",
                    risk: selectedDeal.risk || t("pipeline.low"),
                  })
                : t("pipeline.commandCenterPrompt")}
            </p>
          </div>
        </div>

        <div className="command-center-actions">
          <button
            className="command-center-action-btn primary"
            disabled={!selectedDeal?.id || commandActionLoading === "score"}
            onClick={commandScoreDeal}
          >
            <Sparkles size={15} />
            {commandActionLoading === "score"
              ? t("pipeline.scoring")
              : t("pipeline.reScoreAi")}
          </button>

          <button
            className="command-center-action-btn"
            disabled={!selectedDeal?.id || commandActionLoading === "followup"}
            onClick={commandGenerateFollowUp}
          >
            <MessageCircle size={15} />
            {commandActionLoading === "followup"
              ? t("pipeline.generating")
              : t("pipeline.generateFollowUp")}
          </button>

          <button
            className="command-center-action-btn"
            disabled={
              !selectedDeal?.id || commandActionLoading === "suggestions"
            }
            onClick={commandSendSuggestions}
          >
            <Send size={15} />
            {commandActionLoading === "suggestions"
              ? t("pipeline.sending")
              : t("pipeline.sendSuggestions")}
          </button>

          <div className="command-center-select-wrap">
            <select
              disabled={!selectedDeal?.id}
              value={selectedDeal?.stage || "new"}
              onChange={(e) => commandMoveDeal(e.target.value)}
            >
              <option value="new">{t("pipeline.moveNew")}</option>
              <option value="qualified">{t("pipeline.moveQualified")}</option>
              <option value="proposal">{t("pipeline.moveProposal")}</option>
              <option value="negotiation">
                {t("pipeline.moveNegotiation")}
              </option>
              <option value="won">{t("pipeline.closeAsWon")}</option>
              <option value="lost">{t("pipeline.closeAsLost")}</option>
            </select>
          </div>

          <button
            className="command-center-action-btn"
            disabled={!selectedDeal?.id}
            onClick={scrollToSelectedDeal}
          >
            <Clock3 size={15} />
            {t("pipeline.timeline")}
          </button>
        </div>
      </section>
      </div>
      {showCreateDealModal && (
        <div className="pipeline-modal-overlay pd-new-deal-overlay">
          <div className="pipeline-modal pd-new-deal" role="dialog" aria-modal="true" aria-label={t("pipeline.createNewDeal")}>
            <div className="pipeline-modal-header">
              <h3><span className="pd-new-icon"><BriefcaseBusiness size={22}/></span>{t("pipeline.createNewDeal")}</h3>

              <button
                type="button"
                className="pipeline-modal-close"
                onClick={() => setShowCreateDealModal(false)}
              >
                ✕
              </button>
            </div>

            <form onSubmit={createDeal}>
              <div className="pipeline-modal-body">
                <div className="pipeline-form-grid">
                  <div className="pipeline-form-field full">
                    <label>{t("pipeline.dealName")}</label>
                    <input
                      required
                      autoFocus
                      value={createDealForm.name}
                      onChange={(e) =>
                        setCreateDealForm({
                          ...createDealForm,
                          name: e.target.value,
                        })
                      }
                      placeholder={t("pipeline.dealNameExample")}
                    />
                  </div>

                  <div className="pipeline-form-field">
                    <label>{t("pipeline.dealValue")}</label>
                    <input
                      type="number"
                      value={createDealForm.value}
                      onChange={(e) =>
                        setCreateDealForm({
                          ...createDealForm,
                          value: e.target.value,
                        })
                      }
                      placeholder="0.00"
                    />
                  </div>

                  <div className="pipeline-form-field">
                    <label>{t("pipeline.stage")}</label>
                    <select
                      value={createDealForm.stage}
                      onChange={(e) =>
                        setCreateDealForm({
                          ...createDealForm,
                          stage: e.target.value,
                        })
                      }
                    >
                      <option value="new">{t("pipeline.new")}</option>
                      <option value="qualified">{t("pipeline.qualified")}</option>
                      <option value="proposal">{t("pipeline.proposal")}</option>
                      <option value="negotiation">
                  {t("pipeline.negotiation")}
                </option>
                      <option value="won">{t("pipeline.won")}</option>
                      <option value="lost">{t("pipeline.lost")}</option>
                    </select>
                  </div>

                  <div className="pipeline-form-field full">
                    <label>{t("pipeline.notes")}</label>
                    <textarea
                      rows="4"
                      value={createDealForm.notes}
                      onChange={(e) =>
                        setCreateDealForm({
                          ...createDealForm,
                          notes: e.target.value,
                        })
                      }
                      placeholder={t("pipeline.addDealNotes")}
                    />
                  </div>
                </div>
              </div>

              <div className="pipeline-modal-footer">
                <button
                  type="button"
                  className="pipeline-btn-cancel"
                  onClick={() => setShowCreateDealModal(false)}
                >
                  {t("pipeline.cancel")}
                </button>

                <button type="submit" className="pipeline-btn-save">
                  {t("pipeline.createDeal")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {showDealModal && editingDeal && (
        <div className="pipeline-modal-overlay">
          <div className="pipeline-modal">
            <div className="pipeline-modal-header">
              <h3>{t("pipeline.editDeal")}</h3>

              <button
                type="button"
                className="pipeline-modal-close"
                onClick={() => setShowDealModal(false)}
              >
                ✕
              </button>
            </div>

            <form onSubmit={updateDeal}>
              <div className="pipeline-modal-body">
                <div className="pipeline-form-grid">
                  <div className="pipeline-form-field full">
                    <label>{t("pipeline.dealName")}</label>
                    <input
                      required
                      value={editingDeal.name}
                      onChange={(e) =>
                        setEditingDeal({
                          ...editingDeal,
                          name: e.target.value,
                        })
                      }
                    />
                  </div>

                  <div className="pipeline-form-field">
                    <label>{t("pipeline.dealValue")}</label>
                    <input
                      type="number"
                      value={editingDeal.value}
                      onChange={(e) =>
                        setEditingDeal({
                          ...editingDeal,
                          value: e.target.value,
                        })
                      }
                    />
                  </div>

                  <div className="pipeline-form-field">
                    <label>{t("pipeline.stage")}</label>
                    <select
                      value={editingDeal.stage}
                      onChange={(e) =>
                        setEditingDeal({
                          ...editingDeal,
                          stage: e.target.value,
                        })
                      }
                    >
                      <option value="new">{t("pipeline.new")}</option>
                      <option value="qualified">{t("pipeline.qualified")}</option>
                      <option value="proposal">{t("pipeline.proposal")}</option>
                      <option value="negotiation">
                  {t("pipeline.negotiation")}
                </option>
                      <option value="won">{t("pipeline.won")}</option>
                      <option value="lost">{t("pipeline.lost")}</option>
                    </select>
                  </div>

                  <div className="pipeline-form-field full">
                    <label>{t("pipeline.notes")}</label>
                    <textarea
                      rows="4"
                      value={editingDeal.notes}
                      onChange={(e) =>
                        setEditingDeal({
                          ...editingDeal,
                          notes: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>
              </div>

              <div className="pipeline-modal-footer">
                <button
                  type="button"
                  className="pipeline-btn-danger"
                  onClick={deleteDeal}
                  disabled={deletingDeal}
                >
                  {deletingDeal ? t("pipeline.deleting") : t("pipeline.delete")}
                </button>

                <button
                  type="button"
                  className="pipeline-btn-cancel"
                  onClick={() => setShowDealModal(false)}
                >
                  {t("pipeline.cancel")}
                </button>

                <button
                  type="submit"
                  className="pipeline-btn-save"
                  disabled={savingDeal}
                >
                  {savingDeal ? t("pipeline.saving") : t("pipeline.saveChanges")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {commandOutput && (
        <div className="pipeline-modal-overlay">
          <div className="pipeline-modal command-output-modal">
            <div className="pipeline-modal-header">
              <h3>{t("pipeline.aiFollowUpGenerated")}</h3>

              <button
                type="button"
                className="pipeline-modal-close"
                onClick={() => setCommandOutput(null)}
              >
                ✕
              </button>
            </div>

            <div className="pipeline-modal-body">
              <div className="command-output-section">
                <label>{t("pipeline.emailSubject")}</label>
                <p>
                  {commandOutput.emailSubject ||
                    t("pipeline.noSubjectGenerated")}
                </p>
              </div>

              <div className="command-output-section">
                <label>{t("pipeline.emailBody")}</label>
                <p>{commandOutput.emailBody || t("pipeline.noEmailGenerated")}</p>
              </div>

              <div className="command-output-section">
                <label>{t("pipeline.whatsappMessage")}</label>
                <p>
                  {commandOutput.whatsappMessage ||
                    t("pipeline.noWhatsappMessage")}
                </p>
              </div>

              <div className="command-output-section">
                <label>{t("pipeline.callScript")}</label>
                <p>{commandOutput.callScript || t("pipeline.noCallScript")}</p>
              </div>

              <div className="command-output-section">
                <label>{t("pipeline.recommendedTask")}</label>
                <p>
                  {commandOutput.recommendedTask ||
                    t("pipeline.noTaskGenerated")}
                </p>
              </div>

              <div className="command-output-section">
                <label>{t("pipeline.aiReason")}</label>
                <p>{commandOutput.reason || t("pipeline.noReasonProvided")}</p>
              </div>
            </div>

            <div className="pipeline-modal-footer">
              <button
                type="button"
                className="pipeline-btn-cancel"
                onClick={() => setCommandOutput(null)}
              >
                {t("pipeline.close")}
              </button>
            </div>
          </div>
        </div>
      )}
      <PipelineListModal
        open={riskModalOpen}
        title={t("pipeline.aiDealRiskQueue")}
        subtitle={t("pipeline.atRiskDealsAttention", {
          count: riskQueue.length,
        })}
        items={visibleRiskItems}
        hasMore={riskHasMore}
        onClose={() => setRiskModalOpen(false)}
        onLoadMore={() => setRiskModalLimit((prev) => prev + 5)}
        emptyText={t("pipeline.noAtRiskDealsNow")}
        renderItem={(row) => (
          <div className="activity-modal-row" key={row.id}>
            <span className="activity-log-dot-indicator red-dot"></span>
            <div>
              <strong>{row.name}</strong>
              <p>
                {t("pipeline.riskRowSummary", {
                  value: row.value,
                  reason: row.reason,
                  status: row.status,
                })}
              </p>
            </div>
            <button
              className="risk-table-cell-action-review-trigger-btn"
              onClick={() => {
                setRiskModalOpen(false);
                reviewRiskDeal(row.id);
              }}
            >
              {t("pipeline.review")}
            </button>
          </div>
        )}
      />
      <PipelineListModal
        open={activityModalOpen}
        title={t("pipeline.dealActivity")}
        subtitle={selectedDeal?.name}
        items={activityModalEvents}
        hasMore={activityModalHasMore}
        loading={activityModalLoading}
        onClose={() => setActivityModalOpen(false)}
        onLoadMore={() => loadMoreActivity(false)}
        emptyText={t("pipeline.noActivityYet")}
        renderItem={(event) => (
          <div className="activity-modal-row" key={event.id}>
            <span className="activity-log-dot-indicator blue-dot"></span>
            <div>
              <strong>
                {event.metadata?.title || t("pipeline.dealActivityItem")}
              </strong>
              <p>{event.metadata?.sub || event.eventType}</p>
            </div>
            <span>{event.timeAgo || t("pipeline.recentlyUpdated")}</span>
          </div>
        )}
      />
      {toast && (
        <div
          style={{
            position: "fixed",
            top: 30,
            right: 30,
            background: toast.type === "success" ? "#16a34a" : "#dc2626",
            color: "#fff",
            padding: "14px 18px",
            borderRadius: 14,
            fontWeight: 600,
            boxShadow: "0 10px 30px rgba(0,0,0,0.15)",
            zIndex: 9999,
            minWidth: 280,
          }}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
