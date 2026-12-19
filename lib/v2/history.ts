import type { SessionState, WithParts } from "../state"

export interface ContextHistoryPoint {
    at: number
    total: number
}

export interface CompressionHistoryPoint {
    at: number
    blockId: number
    topic: string
    compressedTokens: number
    summaryTokens: number
    durationMs: number
    active: boolean
}

export interface SnapshotHistory {
    context: ContextHistoryPoint[]
    compressions: CompressionHistoryPoint[]
    contextLimit?: number
}

export interface CompressionBlockView {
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

export function buildSnapshotHistory(state: SessionState, messages: WithParts[]): SnapshotHistory {
    const context: ContextHistoryPoint[] = []
    for (const message of messages) {
        if (message.info.role !== "assistant") continue
        const info = message.info as any
        const tokens = info.tokens
        if (!tokens) continue
        const total =
            (tokens.input ?? 0) +
            (tokens.output ?? 0) +
            (tokens.reasoning ?? 0) +
            (tokens.cache?.read ?? 0) +
            (tokens.cache?.write ?? 0)
        const at = typeof info.time?.created === "number" ? info.time.created : 0
        if (total > 0) context.push({ at, total })
    }
    context.sort((left, right) => left.at - right.at)

    const compressions: CompressionHistoryPoint[] = Array.from(
        state.prune.messages.blocksById.values(),
    )
        .map((block) => ({
            at: block.createdAt,
            blockId: block.blockId,
            topic: block.topic,
            compressedTokens: block.compressedTokens,
            summaryTokens: block.summaryTokens,
            durationMs: block.durationMs,
            active: block.active,
        }))
        .sort((left, right) => left.at - right.at)

    return {
        context: sample(context, 200),
        compressions: sample(compressions, 200),
        ...(typeof state.modelContextLimit === "number" && Number.isFinite(state.modelContextLimit)
            ? { contextLimit: state.modelContextLimit }
            : {}),
    }
}

export function buildCompressionBlockViews(state: SessionState): CompressionBlockView[] {
    return Array.from(state.prune.messages.blocksById.values())
        .map((block) => ({
            blockId: block.blockId,
            runId: block.runId,
            active: block.active,
            deactivatedByUser: block.deactivatedByUser,
            ...(typeof block.deactivatedByBlockId === "number"
                ? { deactivatedByBlockId: block.deactivatedByBlockId }
                : {}),
            ...(block.mode !== undefined ? { mode: block.mode } : {}),
            topic: block.topic,
            ...(block.batchTopic !== undefined ? { batchTopic: block.batchTopic } : {}),
            compressedTokens: block.compressedTokens,
            summaryTokens: block.summaryTokens,
            durationMs: block.durationMs,
            createdAt: block.createdAt,
            ...(typeof block.deactivatedAt === "number"
                ? { deactivatedAt: block.deactivatedAt }
                : {}),
            startId: block.startId,
            endId: block.endId,
            anchorMessageId: block.anchorMessageId,
            compressMessageId: block.compressMessageId,
            directMessageCount: block.directMessageIds.length,
            directToolCount: block.directToolIds.length,
            effectiveMessageCount: block.effectiveMessageIds.length,
            effectiveToolCount: block.effectiveToolIds.length,
            includedBlockIds: [...block.includedBlockIds],
            consumedBlockIds: [...block.consumedBlockIds],
            parentBlockIds: [...block.parentBlockIds],
            summary: block.summary,
        }))
        .sort((left, right) => right.createdAt - left.createdAt)
}
