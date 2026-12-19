import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

type ContextStats = {
    system: number
    user: number
    assistant: number
    tools: number
    toolCount: number
    toolsInContextCount: number
    prunedTokens: number
    prunedToolCount: number
    prunedMessageCount: number
    total: number
}

type StatsReport = {
    sessionTokens: number
    sessionSummaryTokens: number
    sessionDurationMs: number
    sessionTools: number
    sessionMessages: number
    allTime: {
        totalTokens: number
        totalTools: number
        totalMessages: number
        sessionCount: number
    }
}

type ContextHistoryPoint = {
    at: number
    total: number
}

type CompressionHistoryPoint = {
    at: number
    blockId: number
    topic: string
    compressedTokens: number
    summaryTokens: number
    durationMs: number
    active: boolean
}

type SnapshotHistory = {
    context: ContextHistoryPoint[]
    compressions: CompressionHistoryPoint[]
    contextLimit?: number
}

type Snapshot = {
    manualMode: boolean
    canCompress: boolean
    blockedReason?: string
    context: ContextStats
    stats: StatsReport
    history?: SnapshotHistory
}

type CompressionBlock = {
    blockId: number
    runId: number
    active: boolean
    deactivatedByUser: boolean
    deactivatedByBlockId?: number
    mode?: string
    topic: string
    batchTopic?: string
    compressedTokens: number
    summaryTokens: number
    durationMs: number
    createdAt: number
    deactivatedAt?: number
    startId: string
    endId: string
    anchorMessageId: string
    compressMessageId: string
    directMessageCount: number
    directToolCount: number
    effectiveMessageCount: number
    effectiveToolCount: number
    includedBlockIds: number[]
    consumedBlockIds: number[]
    parentBlockIds: number[]
    summary: string
}

type TabId = "overview" | "context" | "blocks" | "stats"
type BlocksFilter = "all" | "active" | "archived"

type LiveSample = {
    at: number
    total: number
    saved: number
    summary: number
}

type ViewState = {
    sessionId: string
    requestedSessionId: string
    attempt: number
    loading: boolean
    refreshing: boolean
    savingManual: boolean
    enabled: boolean | null
    error: string | null
    snapshot: Snapshot | null
    tab: TabId
    blocks: CompressionBlock[] | null
    blocksAttempt: number
    blocksLoading: boolean
    blocksError: string | null
    blocksFilter: BlocksFilter
    expandedBlocks: Set<number>
    hoveredCompression: number | null
}

type UiChild = UiNode | string | number | null | undefined | false

const CARD_STYLE: UiBoxProps = {
    fill: "surface-1",
    border: "border-weak",
    borderWidth: 1,
    radius: 8,
    pad: 12,
    gap: 10,
    w: "full",
}

const TILE_STYLE: UiBoxProps = {
    fill: "surface-2",
    radius: 6,
    pad: 10,
    gap: 2,
    grow: 1,
    shrink: true,
    minW: 0,
}

function formatTokens(tokens: number): string {
    const safe = Math.max(0, Math.round(tokens))
    if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
    if (safe >= 1000) return `${(safe / 1000).toFixed(1).replace(/\.0$/, "")}K`
    return `${safe}`
}

function formatDuration(ms: number): string {
    const safeMs = Math.max(0, Math.round(ms))
    if (safeMs < 1000) return `${safeMs} ms`

    const totalSeconds = safeMs / 1000
    if (totalSeconds < 60) return `${totalSeconds.toFixed(1)} s`

    const wholeSeconds = Math.floor(totalSeconds)
    const hours = Math.floor(wholeSeconds / 3600)
    const minutes = Math.floor((wholeSeconds % 3600) / 60)
    const seconds = wholeSeconds % 60
    if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`
    return `${minutes}m ${seconds}s`
}

function formatRatio(inputTokens: number, outputTokens: number): string {
    if (inputTokens <= 0) return "0:1"
    if (outputTokens <= 0) return "∞:1"
    return `${Math.max(1, Math.round(inputTokens / outputTokens))}:1`
}

function pct(value: number, total: number): string {
    if (total <= 0) return "0.0%"
    return `${((value / total) * 100).toFixed(1)}%`
}

function formatTime(at: number): string {
    if (!at) return "Unknown time"
    try {
        return new Date(at).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
        })
    } catch {
        return "Unknown time"
    }
}

function sample<T>(items: T[], limit: number): T[] {
    if (items.length <= limit) return items
    const result: T[] = []
    const step = (items.length - 1) / (limit - 1)
    let previous = -1
    for (let index = 0; index < limit; index++) {
        const source = Math.round(index * step)
        if (source === previous) continue
        previous = source
        result.push(items[source]!)
    }
    return result
}

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message
    if (typeof error === "string") return error
    return "Unexpected error."
}

function responseError(response: ServerResponse<any>): string {
    if (response.error) return response.error
    const json = response.json
    if (json && typeof json === "object") {
        const record = json as Record<string, unknown>
        if (typeof record.error === "string") return record.error
        if (typeof record.message === "string") return record.message
    }
    if (response.text) return response.text
    if (response.status) return `Request failed with status ${response.status}`
    return "Request failed."
}

function isSnapshot(value: unknown): value is Snapshot {
    if (!value || typeof value !== "object") return false
    const snapshot = value as Partial<Snapshot>
    return (
        typeof snapshot.manualMode === "boolean" &&
        typeof snapshot.canCompress === "boolean" &&
        !!snapshot.context &&
        typeof snapshot.context === "object" &&
        !!snapshot.stats &&
        typeof snapshot.stats === "object"
    )
}

function rpcOutput<T>(response: ServerResponse<unknown>): T | undefined {
    const json = response.json
    if (!json || typeof json !== "object") return undefined
    const record = json as Record<string, unknown>
    return (Object.prototype.hasOwnProperty.call(record, "output") ? record.output : json) as
        | T
        | undefined
}

function card(title: string | null, children: UiChild[]): UiNode {
    return ui.col(CARD_STYLE, [
        title ? ui.text(title, { size: 12, weight: "semibold", color: "text-strong" }) : null,
        ...children,
    ])
}

function statRow(label: string, value: string): UiNode {
    return ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.text(label, { size: 12, color: "text-weak" }),
        ui.text(value, { size: 12, color: "text-strong", weight: "medium", tabular: true }),
    ])
}

function metricTile(label: string, value: number, text: string): UiNode {
    return ui.col(TILE_STYLE, [
        ui.text(label, { size: 11, color: "text-weak" }),
        ui.metric({ value, text, size: 18, weight: "semibold", color: "text-strong" }),
    ])
}

function contextRow(
    label: string,
    tokens: number,
    total: number,
    tone: UiProgressBarProps["tone"],
): UiNode {
    return ui.col({ w: "full", gap: 4 }, [
        ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
            ui.text(label, { size: 12, color: "text-base", weight: "medium" }),
            ui.text(`${formatTokens(tokens)} · ${pct(tokens, total)}`, {
                size: 11,
                color: "text-weak",
                tabular: true,
            }),
        ]),
        ui.progressBar({
            value: tokens,
            max: Math.max(total, tokens, 1),
            tone,
            height: 4,
            label: `${label} context usage`,
        }),
    ])
}

export default plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server")
    const Layout = ctx.GetService("Layout")
    const Toast = ctx.GetService("Toast")
    const changed = ctx.CreateSignal()

    const state: ViewState = {
        sessionId: "",
        requestedSessionId: "",
        attempt: 0,
        loading: false,
        refreshing: false,
        savingManual: false,
        enabled: null,
        error: null,
        snapshot: null,
        tab: "overview",
        blocks: null,
        blocksAttempt: 0,
        blocksLoading: false,
        blocksError: null,
        blocksFilter: "all",
        expandedBlocks: new Set(),
        hoveredCompression: null,
    }

    let inFlight: string | null = null
    let pendingRefresh: string | null = null
    let refreshTimer: TaskHandle | null = null
    let blocksInFlight = false
    let pendingBlocks: string | null = null
    let liveSessionId = ""
    let liveSamples: LiveSample[] = []
    const canChart = typeof (ui as unknown as { chart?: unknown }).chart === "function"

    const IGNORED_EVENTS = new Set([
        "session.text.delta",
        "session.reasoning.delta",
        "session.tool.input.delta",
        "session.tool.progress",
        "session.step.streamed",
        "session.compaction.delta",
    ])

    function eventSessionId(event: any): string | undefined {
        const payload = event?.data
        const body = payload?.properties ? payload : (payload?.data ?? payload)
        const props = payload?.properties ?? body?.properties
        const candidates = [
            body?.sessionID,
            body?.sessionId,
            props?.sessionID,
            props?.sessionId,
            props?.info?.sessionID,
            props?.info?.sessionId,
            props?.info?.id,
            props?.part?.sessionID,
            props?.part?.sessionId,
            body?.info?.sessionID,
            body?.info?.sessionId,
            body?.info?.id,
            body?.part?.sessionID,
            body?.part?.sessionId,
        ]
        for (const candidate of candidates) {
            if (typeof candidate === "string" && candidate) return candidate
        }
        return undefined
    }

    function scheduleRefresh(sessionId: string) {
        if (refreshTimer) refreshTimer.cancel()
        refreshTimer = task.delay(0.25, () => {
            refreshTimer = null
            if (state.requestedSessionId === sessionId) refresh(sessionId, true)
        })
    }

    function loadBlocks(sessionId: string, quiet = false) {
        if (!sessionId) return
        if (quiet && blocksInFlight) {
            pendingBlocks = sessionId
            return
        }
        const attempt = ++state.blocksAttempt
        blocksInFlight = true
        state.blocksLoading = true
        state.blocksError = null
        changed.Fire()

        task.spawn(async () => {
            try {
                if (!Server.IsLive()) {
                    if (attempt !== state.blocksAttempt) return
                    state.blocksError = "Not connected to a live OpenCode server."
                    return
                }
                const response = await Server.RpcAsync<unknown, { sessionID: string }>(
                    "dcp",
                    "blocks",
                    { sessionID: sessionId },
                )
                if (attempt !== state.blocksAttempt || state.sessionId !== sessionId) return
                if (!response.ok) {
                    state.blocksError = responseError(response)
                    return
                }
                const output = rpcOutput<{ blocks?: unknown }>(response)
                if (!output || !Array.isArray(output.blocks)) {
                    state.blocksError = "DCP returned invalid compressed blocks."
                    return
                }
                state.blocks = output.blocks as CompressionBlock[]
                state.blocksError = null
            } catch (error) {
                if (attempt !== state.blocksAttempt || state.sessionId !== sessionId) return
                state.blocksError = errorMessage(error)
            } finally {
                if (attempt === state.blocksAttempt && state.sessionId === sessionId) {
                    state.blocksLoading = false
                    blocksInFlight = false
                    changed.Fire()
                    if (pendingBlocks === sessionId) {
                        pendingBlocks = null
                        loadBlocks(sessionId, true)
                    }
                }
            }
        })
    }

    function recordLiveSample(sessionId: string, snapshot: Snapshot) {
        if (liveSessionId !== sessionId) {
            liveSessionId = sessionId
            liveSamples = []
        }
        const samplePoint: LiveSample = {
            at: Date.now(),
            total: snapshot.context.total,
            saved: snapshot.stats.sessionTokens,
            summary: snapshot.stats.sessionSummaryTokens,
        }
        const last = liveSamples[liveSamples.length - 1]
        if (
            last &&
            last.total === samplePoint.total &&
            last.saved === samplePoint.saved &&
            last.summary === samplePoint.summary
        ) {
            last.at = samplePoint.at
            return
        }
        liveSamples.push(samplePoint)
        if (liveSamples.length > 120) liveSamples = liveSamples.slice(-120)
    }

    function refresh(sessionId: string, quiet = false) {
        if (!sessionId) return
        if (quiet && inFlight === sessionId) {
            pendingRefresh = sessionId
            return
        }

        const attempt = ++state.attempt
        state.requestedSessionId = sessionId
        if (state.sessionId !== sessionId) {
            if (refreshTimer) {
                refreshTimer.cancel()
                refreshTimer = null
            }
            pendingRefresh = null
            pendingBlocks = null
            state.sessionId = sessionId
            state.snapshot = null
            state.enabled = null
            state.error = null
            state.tab = "overview"
            state.blocks = null
            state.blocksAttempt++
            state.blocksLoading = false
            state.blocksError = null
            state.blocksFilter = "all"
            state.expandedBlocks = new Set()
            state.hoveredCompression = null
            liveSessionId = sessionId
            liveSamples = []
            blocksInFlight = false
        }
        state.loading = state.snapshot === null
        if (!quiet) state.refreshing = true
        inFlight = sessionId
        changed.Fire()

        task.spawn(async () => {
            try {
                if (!Server.IsLive()) {
                    if (attempt !== state.attempt) return
                    state.enabled = null
                    state.error = "Not connected to a live OpenCode server."
                    state.loading = false
                    state.refreshing = false
                    return
                }

                const status = await Server.RpcAsync<{ enabled?: boolean }, Record<string, never>>(
                    "dcp",
                    "status",
                    {},
                )
                if (attempt !== state.attempt) return
                if (!status.ok) {
                    state.enabled = null
                    state.error = responseError(status)
                    return
                }
                if (rpcOutput<{ enabled?: boolean }>(status)?.enabled === false) {
                    state.enabled = false
                    state.snapshot = null
                    state.error = null
                    return
                }
                state.enabled = true

                const response = await Server.RpcAsync<unknown, { sessionID: string }>(
                    "dcp",
                    "snapshot",
                    { sessionID: sessionId },
                )
                if (attempt !== state.attempt) return
                if (!response.ok) {
                    state.error = responseError(response)
                    return
                }
                const snapshot = rpcOutput<Snapshot>(response)
                if (!isSnapshot(snapshot)) {
                    state.error = "DCP returned an invalid snapshot."
                    return
                }
                state.snapshot = snapshot
                state.error = null
                recordLiveSample(sessionId, snapshot)
                if (state.tab === "blocks") loadBlocks(sessionId, true)
            } catch (error) {
                if (attempt !== state.attempt) return
                state.error = errorMessage(error)
            } finally {
                if (attempt === state.attempt) {
                    state.loading = false
                    state.refreshing = false
                    if (inFlight === sessionId) inFlight = null
                    changed.Fire()
                    if (pendingRefresh === sessionId && state.requestedSessionId === sessionId) {
                        pendingRefresh = null
                        refresh(sessionId, true)
                    }
                }
            }
        })
    }

    async function setManual(sessionId: string, enabled: boolean) {
        if (state.savingManual) return
        state.savingManual = true
        changed.Fire()
        try {
            const response = await Server.RpcAsync<
                Record<string, never>,
                { sessionID: string; enabled: boolean }
            >("dcp", "manual", { sessionID: sessionId, enabled })
            if (!response.ok) {
                Toast.Error("DCP: could not update manual mode", responseError(response))
                return
            }
            if (state.sessionId === sessionId && state.snapshot) {
                state.snapshot = { ...state.snapshot, manualMode: enabled }
                state.error = null
            }
            refresh(sessionId, true)
        } catch (error) {
            Toast.Error("DCP: could not update manual mode", errorMessage(error))
        } finally {
            state.savingManual = false
            changed.Fire()
        }
    }

    Server.Connected.Connect(() => {
        const sessionId = state.requestedSessionId
        if (sessionId) refresh(sessionId, true)
    })

    function onServerEvent(event: any) {
        const sessionId = state.requestedSessionId
        if (!sessionId) return
        if (event?.type && IGNORED_EVENTS.has(event.type)) return
        const id = eventSessionId(event)
        if (id && id !== sessionId) return
        scheduleRefresh(sessionId)
    }

    for (const prefix of ["session.", "message."]) {
        Server.OnEvent<any>(prefix).Connect(onServerEvent)
    }

    function renderEmpty(title: string, detail?: string): UiNode {
        return ui.col(
            { w: "full", h: "full", align: "center", justify: "center", gap: 8, pad: 24 },
            [
                ui.icon("scissors", { size: 22, color: "icon-weak" }),
                ui.text(title, {
                    size: 13,
                    weight: "medium",
                    color: "text-base",
                    textAlign: "center",
                }),
                detail
                    ? ui.text(detail, {
                          size: 12,
                          color: "text-weak",
                          textAlign: "center",
                          wrap: true,
                      })
                    : null,
            ],
        )
    }

    function renderLoading(): UiNode {
        return ui.col({ w: "full", grow: 1, align: "center", justify: "center", gap: 8, py: 32 }, [
            ui.loader({ size: 18 }),
            ui.text("Loading DCP data…", { size: 12, color: "text-weak" }),
        ])
    }

    function renderNotice(title: string, detail: string, onRetry: UiHandler): UiNode {
        return card(null, [
            ui.text(title, { size: 13, weight: "semibold", color: "text-strong" }),
            ui.text(detail, { size: 12, color: "text-weak", wrap: true }),
            ui.button({
                text: "Retry",
                icon: "refresh",
                variant: "outline",
                size: "small",
                onPress: onRetry,
            }),
        ])
    }

    function renderErrorBanner(message: string, onRetry: UiHandler): UiNode {
        return ui.row(
            {
                w: "full",
                gap: 8,
                align: "center",
                justify: "between",
                fill: "status-danger-bg",
                radius: 6,
                px: 10,
                py: 8,
            },
            [
                ui.text(message, {
                    size: 11,
                    color: "status-danger-strong",
                    wrap: true,
                    grow: 1,
                }),
                ui.button({ text: "Retry", variant: "ghost", size: "small", onPress: onRetry }),
            ],
        )
    }

    function renderHeader(
        view: View,
        sessionId: string,
        snapshot: Snapshot | null,
        live: boolean,
    ): UiNode {
        const badge = !live
            ? ui.badge({ text: "Offline", variant: "warning" })
            : snapshot?.manualMode
              ? ui.badge({ text: "Manual", variant: "accent" })
              : snapshot
                ? snapshot.canCompress
                    ? ui.badge({ text: "Auto", variant: "success" })
                    : ui.badge({ text: "Blocked", variant: "danger" })
                : null
        return ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
            ui.col({ gap: 1, grow: 1, minW: 0 }, [
                ui.text("Dynamic Context Pruning", {
                    size: 14,
                    weight: "semibold",
                    color: "text-strong",
                    truncate: true,
                }),
                ui.text("Session overview", { size: 11, color: "text-weak" }),
            ]),
            ui.row({ align: "center", gap: 6 }, [
                badge,
                ui.iconButton({
                    icon: "refresh",
                    variant: "ghost",
                    size: "small",
                    label: "Refresh DCP data",
                    help: "Refresh DCP data",
                    disabled: !live || state.loading || state.refreshing,
                    onPress: view.Handler(() => refresh(sessionId)),
                }),
            ]),
        ])
    }

    function renderTabs(view: View, active: TabId): UiNode {
        return ui.tabs({
            value: active,
            variant: "pill",
            size: "small",
            items: [
                { id: "overview", label: "Overview" },
                { id: "context", label: "Context" },
                { id: "blocks", label: "Blocks" },
                { id: "stats", label: "Stats" },
            ],
            onChange: view.Handler((event) => {
                const value = event.value
                if (
                    value === "overview" ||
                    value === "context" ||
                    value === "blocks" ||
                    value === "stats"
                ) {
                    if (state.tab !== value) {
                        state.tab = value
                        changed.Fire()
                        if (value === "blocks" && state.requestedSessionId) {
                            loadBlocks(state.requestedSessionId)
                        }
                    }
                }
            }),
        })
    }

    function compressionEvents(snapshot: Snapshot): CompressionHistoryPoint[] {
        const fromHistory = snapshot.history?.compressions
        if (fromHistory && fromHistory.length > 0) return fromHistory
        if (state.blocks && state.blocks.length > 0) {
            return [...state.blocks]
                .sort((left, right) => left.createdAt - right.createdAt)
                .map((block) => ({
                    at: block.createdAt,
                    blockId: block.blockId,
                    topic: block.topic,
                    compressedTokens: block.compressedTokens,
                    summaryTokens: block.summaryTokens,
                    durationMs: block.durationMs,
                    active: block.active,
                }))
        }
        return []
    }

    function contextTrendValues(snapshot: Snapshot): number[] {
        const points: ContextHistoryPoint[] = [...(snapshot.history?.context ?? [])]
        for (const samplePoint of liveSamples) {
            points.push({ at: samplePoint.at, total: samplePoint.total })
        }
        if (points.length === 0) {
            points.push({ at: Date.now(), total: snapshot.context.total })
        }
        const indexed = points.map((point, index) => ({ ...point, index }))
        indexed.sort((left, right) => left.at - right.at || left.index - right.index)
        const compact: ContextHistoryPoint[] = []
        for (const point of indexed) {
            const last = compact[compact.length - 1]
            if (last && last.total === point.total) continue
            compact.push({ at: point.at, total: point.total })
        }
        const current = compact[compact.length - 1]
        if (!current || current.total !== snapshot.context.total) {
            compact.push({ at: Date.now(), total: snapshot.context.total })
        }
        return sample(compact, 120).map((point) => point.total)
    }

    function savedTrendValues(snapshot: Snapshot): number[] {
        if (liveSamples.length > 1) {
            return sample(liveSamples, 120).map((point) => point.saved)
        }
        const events = compressionEvents(snapshot)
        if (events.length > 0) {
            let total = 0
            return events.map((event) => {
                total += event.compressedTokens
                return total
            })
        }
        return [snapshot.stats.sessionTokens]
    }

    function renderSparkline(
        label: string,
        value: string,
        values: number[],
        color: Color,
        detail: string,
    ): UiNode {
        return ui.col({ w: "full", gap: 4 }, [
            ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
                ui.text(label, { size: 11, color: "text-weak" }),
                ui.text(value, {
                    size: 12,
                    weight: "semibold",
                    color: "text-strong",
                    tabular: true,
                }),
            ]),
            ui.chart({
                kind: "sparkline",
                series: [{ name: label, values, color }],
                height: 28,
                w: "full",
            }),
            ui.text(detail, { size: 10, color: "text-weaker", tabular: true }),
        ])
    }

    function renderOverview(view: View, sessionId: string, snapshot: Snapshot): UiNode {
        const { stats } = snapshot
        const ratioValue =
            stats.sessionSummaryTokens > 0
                ? stats.sessionTokens / stats.sessionSummaryTokens
                : stats.sessionTokens > 0
                  ? 1
                  : 0

        return ui.col({ w: "full", gap: 12 }, [
            card("Compression", [
                ui.row({ w: "full", align: "center", justify: "between", gap: 10 }, [
                    ui.col({ gap: 2, grow: 1, minW: 0 }, [
                        ui.text("Manual mode", {
                            size: 12,
                            weight: "medium",
                            color: "text-strong",
                        }),
                        ui.text("Compress only when you run /dcp-compress.", {
                            size: 11,
                            color: "text-weak",
                            wrap: true,
                        }),
                    ]),
                    ui.switch({
                        checked: snapshot.manualMode,
                        disabled: state.savingManual,
                        label: "Manual mode",
                        onChange: view.Handler((event) => {
                            void setManual(sessionId, event.checked === true)
                        }),
                    }),
                ]),
                ui.divider({ color: "border-weak" }),
                statRow("Compression permission", snapshot.canCompress ? "Allowed" : "Blocked"),
                snapshot.blockedReason
                    ? ui.text(snapshot.blockedReason, {
                          size: 11,
                          color: "text-weak",
                          wrap: true,
                      })
                    : null,
            ]),
            ui.col({ w: "full", gap: 8 }, [
                ui.row({ w: "full", gap: 8, align: "stretch" }, [
                    metricTile(
                        "Tokens saved",
                        stats.sessionTokens,
                        `~${formatTokens(stats.sessionTokens)}`,
                    ),
                    metricTile(
                        "Compression ratio",
                        ratioValue,
                        formatRatio(stats.sessionTokens, stats.sessionSummaryTokens),
                    ),
                ]),
                ui.row({ w: "full", gap: 8, align: "stretch" }, [
                    metricTile("Tools pruned", stats.sessionTools, `${stats.sessionTools}`),
                    metricTile(
                        "Summary size",
                        stats.sessionSummaryTokens,
                        `~${formatTokens(stats.sessionSummaryTokens)}`,
                    ),
                ]),
            ]),
            canChart
                ? card("Trends", [
                      renderSparkline(
                          "Context tokens",
                          formatTokens(snapshot.context.total),
                          contextTrendValues(snapshot),
                          "accent",
                          snapshot.history?.contextLimit
                              ? `${pct(snapshot.context.total, snapshot.history.contextLimit)} of ${formatTokens(snapshot.history.contextLimit)} limit`
                              : "Live context size",
                      ),
                      ui.divider({ color: "border-weak" }),
                      renderSparkline(
                          "Tokens saved",
                          `~${formatTokens(stats.sessionTokens)}`,
                          savedTrendValues(snapshot),
                          "status-success",
                          "Cumulative pruning savings",
                      ),
                  ])
                : null,
            card("Manual compression", [
                ui.row({ gap: 6, align: "center", wrap: true }, [
                    ui.badge({ text: "/dcp-compress", variant: "neutral", mono: true }),
                    ui.text("optionally followed by a focus instruction.", {
                        size: 11,
                        color: "text-weak",
                    }),
                ]),
            ]),
        ])
    }

    function renderContext(snapshot: Snapshot): UiNode {
        const context = snapshot.context
        const total = Math.max(
            context.total,
            context.system + context.user + context.assistant + context.tools,
        )
        return ui.col({ w: "full", gap: 12 }, [
            card("Context window", [
                ui.row({ w: "full", align: "end", justify: "between", gap: 8 }, [
                    ui.col({ gap: 1 }, [
                        ui.text("Total tokens", { size: 11, color: "text-weak" }),
                        ui.metric({
                            value: context.total,
                            text: formatTokens(context.total),
                            size: 22,
                            weight: "semibold",
                            color: "text-strong",
                        }),
                    ]),
                    context.prunedTokens > 0
                        ? ui.text(`~${formatTokens(context.prunedTokens)} pruned`, {
                              size: 11,
                              color: "text-weak",
                              tabular: true,
                          })
                        : null,
                ]),
                ui.divider({ color: "border-weak" }),
                contextRow("System", context.system, total, "accent"),
                contextRow("User", context.user, total, "success"),
                contextRow("Assistant", context.assistant, total, "warning"),
                contextRow("Tools", context.tools, total, "neutral"),
            ]),
            card("Pruning", [
                statRow(
                    "Tool outputs in context",
                    `${context.toolsInContextCount} / ${context.toolCount}`,
                ),
                statRow("Pruned tokens", formatTokens(context.prunedTokens)),
                statRow("Pruned tool outputs", `${context.prunedToolCount}`),
                statRow("Pruned messages", `${context.prunedMessageCount}`),
            ]),
        ])
    }

    function renderBlockCard(view: View, block: CompressionBlock): UiNode {
        const open = state.expandedBlocks.has(block.blockId)
        const deactivated = block.deactivatedAt ? ` · ${formatTime(block.deactivatedAt)}` : ""
        return card(null, [
            ui.row({ w: "full", justify: "between", align: "start", gap: 8 }, [
                ui.col({ gap: 4, grow: 1, minW: 0 }, [
                    ui.row({ gap: 6, align: "center", wrap: true }, [
                        ui.text(`Block #${block.blockId}`, {
                            size: 12,
                            weight: "semibold",
                            color: "text-strong",
                        }),
                        ui.badge({
                            text: block.active ? "Active" : "Archived",
                            variant: block.active ? "success" : "neutral",
                        }),
                        ui.badge({
                            text: block.mode ?? "message",
                            variant: "subtle",
                            mono: true,
                        }),
                    ]),
                    ui.text(block.topic || block.batchTopic || "Untitled block", {
                        size: 12,
                        color: "text-base",
                        wrap: true,
                    }),
                ]),
                ui.text(`~${formatTokens(block.compressedTokens)}`, {
                    size: 12,
                    weight: "semibold",
                    color: "status-success",
                    tabular: true,
                }),
            ]),
            ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
                ui.badge({
                    text: `summary ~${formatTokens(block.summaryTokens)}`,
                    variant: "subtle",
                    mono: true,
                }),
                ui.badge({
                    text: `${formatDuration(block.durationMs)}`,
                    variant: "neutral",
                    mono: true,
                }),
                ui.badge({
                    text: `run #${block.runId}`,
                    variant: "neutral",
                    mono: true,
                }),
            ]),
            ui.text(`Created ${formatTime(block.createdAt)}${deactivated}`, {
                size: 10,
                color: "text-weak",
            }),
            ui.collapsible(
                {
                    title: "Summary & references",
                    open,
                    ghost: true,
                    size: "small",
                    onToggle: view.Handler((event) => {
                        if (event.open) state.expandedBlocks.add(block.blockId)
                        else state.expandedBlocks.delete(block.blockId)
                        changed.Fire()
                    }),
                },
                [
                    ui.text(block.summary || "No summary stored.", {
                        size: 12,
                        color: "text-base",
                        wrap: true,
                        selectable: true,
                    }),
                    ui.divider({ color: "border-weak" }),
                    statRow(
                        "Direct messages / tools",
                        `${block.directMessageCount} / ${block.directToolCount}`,
                    ),
                    statRow(
                        "Effective messages / tools",
                        `${block.effectiveMessageCount} / ${block.effectiveToolCount}`,
                    ),
                    statRow(
                        "Related blocks (included / consumed / parent)",
                        `${block.includedBlockIds.length} / ${block.consumedBlockIds.length} / ${block.parentBlockIds.length}`,
                    ),
                    statRow("Anchor message", block.anchorMessageId || "—"),
                    statRow("Compress message", block.compressMessageId || "—"),
                ],
            ),
        ])
    }

    function renderBlocks(view: View): UiNode {
        const blocks = state.blocks ?? []
        const active = blocks.filter((block) => block.active)
        const archived = blocks.filter((block) => !block.active)
        const filtered =
            state.blocksFilter === "active"
                ? active
                : state.blocksFilter === "archived"
                  ? archived
                  : blocks
        const totalCompressed = blocks.reduce((total, block) => total + block.compressedTokens, 0)
        const totalSummary = blocks.reduce((total, block) => total + block.summaryTokens, 0)

        const children: UiChild[] = [
            card("Stored compressed blocks", [
                ui.row({ w: "full", gap: 8, align: "stretch" }, [
                    metricTile("Active", active.length, `${active.length}`),
                    metricTile("Archived", archived.length, `${archived.length}`),
                ]),
                statRow("Total compressed", `~${formatTokens(totalCompressed)}`),
                statRow("Total summary size", `~${formatTokens(totalSummary)}`),
                statRow("Overall ratio", formatRatio(totalCompressed, totalSummary)),
                ui.tabs({
                    value: state.blocksFilter,
                    variant: "pill",
                    size: "small",
                    items: [
                        { id: "all", label: `All (${blocks.length})` },
                        { id: "active", label: `Active (${active.length})` },
                        { id: "archived", label: `Archived (${archived.length})` },
                    ],
                    onChange: view.Handler((event) => {
                        const value = event.value
                        if (value === "all" || value === "active" || value === "archived") {
                            if (state.blocksFilter !== value) {
                                state.blocksFilter = value
                                changed.Fire()
                            }
                        }
                    }),
                }),
            ]),
        ]

        if (state.blocksLoading && state.blocks === null) {
            children.push(renderLoading())
        } else if (state.blocksError) {
            children.push(
                renderNotice(
                    "Could not load compressed blocks",
                    state.blocksError,
                    view.Handler(() => loadBlocks(state.requestedSessionId)),
                ),
            )
        } else if (filtered.length === 0) {
            children.push(
                card(null, [
                    ui.text(
                        blocks.length === 0
                            ? "No compressed blocks stored for this session yet."
                            : "No blocks match this filter.",
                        { size: 12, color: "text-weak", wrap: true },
                    ),
                ]),
            )
        } else {
            for (const block of filtered) {
                children.push(renderBlockCard(view, block))
            }
        }

        return ui.col({ w: "full", gap: 12 }, children)
    }

    function renderCompressionCharts(view: View, snapshot: Snapshot): UiNode[] {
        const events = compressionEvents(snapshot)
        if (!canChart) return []
        if (events.length === 0) {
            return [
                card("Compression savings", [
                    ui.text(
                        "No compression events recorded yet. Savings charts appear after the first compression.",
                        { size: 12, color: "text-weak", wrap: true },
                    ),
                ]),
            ]
        }

        const labels = events.map((event) => `#${event.blockId}`)
        const compressed = events.map((event) => event.compressedTokens)
        let cumulativeCompressed = 0
        let cumulativeSummary = 0
        const cumulativeCompressedValues = events.map((event) => {
            cumulativeCompressed += event.compressedTokens
            return cumulativeCompressed
        })
        const cumulativeSummaryValues = events.map((event) => {
            cumulativeSummary += event.summaryTokens
            return cumulativeSummary
        })
        const hoveredIndex =
            state.hoveredCompression !== null && events[state.hoveredCompression]
                ? state.hoveredCompression
                : undefined
        const hovered = hoveredIndex !== undefined ? events[hoveredIndex]! : null

        return [
            card("Compression savings", [
                ui.text("Tokens compressed per block", {
                    size: 11,
                    color: "text-weak",
                }),
                ui.chart({
                    kind: "bar",
                    labels,
                    series: [
                        {
                            name: "Compressed tokens",
                            values: compressed,
                            color: "status-success",
                        },
                    ],
                    height: 140,
                    w: "full",
                    hoveredIndex,
                    onHover: view.Handler((event) => {
                        const index = typeof event.index === "number" ? event.index : null
                        if (state.hoveredCompression !== index) {
                            state.hoveredCompression = index
                            changed.Fire()
                        }
                    }),
                }),
                hovered
                    ? ui.text(
                          `Block #${hovered.blockId} · ${hovered.topic || "Untitled"} · ~${formatTokens(hovered.compressedTokens)} compressed → ~${formatTokens(hovered.summaryTokens)} summary · ${formatDuration(hovered.durationMs)} · ${formatTime(hovered.at)}`,
                          { size: 11, color: "text-base", wrap: true, tabular: true },
                      )
                    : ui.text("Hover a bar to inspect a compression block.", {
                          size: 10,
                          color: "text-weaker",
                      }),
            ]),
            card("Cumulative savings", [
                ui.chart({
                    kind: "line",
                    labels,
                    series: [
                        {
                            name: "Compressed tokens",
                            values: cumulativeCompressedValues,
                            color: "status-success",
                        },
                        {
                            name: "Summary tokens",
                            values: cumulativeSummaryValues,
                            color: "status-warning",
                        },
                    ],
                    height: 140,
                    w: "full",
                }),
                ui.row({ gap: 10, align: "center", wrap: true }, [
                    ui.text("Compressed", { size: 10, color: "status-success" }),
                    ui.text("Summary", { size: 10, color: "status-warning" }),
                ]),
            ]),
        ]
    }

    function renderStats(view: View, snapshot: Snapshot): UiNode {
        const stats = snapshot.stats
        return ui.col({ w: "full", gap: 12 }, [
            ...renderCompressionCharts(view, snapshot),
            card("This session", [
                statRow("Tokens saved", `~${formatTokens(stats.sessionTokens)}`),
                statRow("Summary size", `~${formatTokens(stats.sessionSummaryTokens)}`),
                statRow(
                    "Compression ratio",
                    formatRatio(stats.sessionTokens, stats.sessionSummaryTokens),
                ),
                statRow("Compression time", formatDuration(stats.sessionDurationMs)),
                statRow("Tools pruned", `${stats.sessionTools}`),
                statRow("Messages pruned", `${stats.sessionMessages}`),
            ]),
            card("All time", [
                statRow("Tokens saved", `~${formatTokens(stats.allTime.totalTokens)}`),
                statRow("Tools pruned", `${stats.allTime.totalTools}`),
                statRow("Messages pruned", `${stats.allTime.totalMessages}`),
                statRow("Sessions", `${stats.allTime.sessionCount}`),
            ]),
        ])
    }

    function renderPanel(view: View, props: PanelProps, live: boolean): UiNode {
        const sessionId = props.sessionId
        if (!sessionId) {
            return ui.frame(
                {
                    direction: "col",
                    w: "full",
                    h: "full",
                    fill: "bg-base",
                    scrollY: true,
                    px: 14,
                    py: 14,
                },
                [renderEmpty("No active session", "Open a session to inspect DCP data.")],
            )
        }

        const current = state.sessionId === sessionId && state.requestedSessionId === sessionId
        const snapshot = current ? state.snapshot : null
        const header = renderHeader(view, sessionId, snapshot, live)

        let body: UiNode | null
        if (!live) {
            body = renderNotice(
                "Not connected",
                "OpenCode Desktop is not connected to a live server right now.",
                view.Handler(() => refresh(sessionId)),
            )
        } else if (!current || state.loading) {
            body = renderLoading()
        } else if (state.enabled === false) {
            body = renderEmpty(
                "DCP is disabled",
                "DCP is turned off in this workspace or its configuration.",
            )
        } else if (!snapshot) {
            body = renderNotice(
                "Could not load DCP data",
                state.error ?? "No data was returned by the DCP server plugin.",
                view.Handler(() => refresh(sessionId)),
            )
        } else {
            body = ui.col({ w: "full", gap: 12 }, [
                state.error
                    ? renderErrorBanner(
                          state.error,
                          view.Handler(() => refresh(sessionId)),
                      )
                    : null,
                renderTabs(view, state.tab),
                state.tab === "overview"
                    ? renderOverview(view, sessionId, snapshot)
                    : state.tab === "context"
                      ? renderContext(snapshot)
                      : state.tab === "blocks"
                        ? renderBlocks(view)
                        : renderStats(view, snapshot),
            ])
        }

        return ui.frame(
            {
                direction: "col",
                w: "full",
                h: "full",
                fill: "bg-base",
                scrollY: true,
                gap: 12,
                px: 14,
                py: 14,
            },
            [header, body],
        )
    }

    ctx.AddCommand({
        id: "toggle",
        title: "DCP: Toggle panel",
        description: "Open or close the Dynamic Context Pruning panel",
        keywords: "dcp dynamic context pruning compress stats",
        group: "DCP",
        slash: { name: "dcp-panel" },
        requiresSession: true,
        run: () => Layout.TogglePanel("panel"),
    })

    ctx.AddPanel({
        id: "panel",
        title: "DCP",
        description: "Context usage, pruning stats, and manual mode",
        icon: "scissors",
        order: 50,
        width: 360,
        launcher: true,
        mobile: {
            title: "DCP",
            order: 50,
            kind: "drawer",
            icon: "scissors",
        },
        onFocus: (props) => {
            if (props.sessionId) refresh(props.sessionId, state.sessionId === props.sessionId)
        },
        render: (view, props) => {
            const sessionId = props.sessionId
            const live = Server.IsLive()
            const version = `${sessionId}:${changed.Version()}:${live ? 1 : 0}`

            if (sessionId && state.requestedSessionId !== sessionId) {
                state.requestedSessionId = sessionId
                task.defer(() => {
                    if (state.requestedSessionId === sessionId) refresh(sessionId)
                })
            }

            return view.Memo("dcp-panel", version, () => renderPanel(view, props, live))
        },
    })
})
