import { tool } from "@opencode-ai/plugin"

const z = tool.schema
const session = z.object({ sessionID: z.string() })
const stats = z.object({
    sessionTokens: z.number(),
    sessionSummaryTokens: z.number(),
    sessionDurationMs: z.number(),
    sessionTools: z.number(),
    sessionMessages: z.number(),
    allTime: z.object({
        totalTokens: z.number(),
        totalTools: z.number(),
        totalMessages: z.number(),
        sessionCount: z.number(),
    }),
})
const context = z.object({
    system: z.number(),
    user: z.number(),
    assistant: z.number(),
    tools: z.number(),
    toolCount: z.number(),
    toolsInContextCount: z.number(),
    prunedTokens: z.number(),
    prunedToolCount: z.number(),
    prunedMessageCount: z.number(),
    total: z.number(),
})
const history = z.object({
    context: z.array(z.object({ at: z.number(), total: z.number() })),
    compressions: z.array(
        z.object({
            at: z.number(),
            blockId: z.number(),
            topic: z.string(),
            compressedTokens: z.number(),
            summaryTokens: z.number(),
            durationMs: z.number(),
            active: z.boolean(),
        }),
    ),
    contextLimit: z.number().optional(),
})
const block = z.object({
    blockId: z.number(),
    runId: z.number(),
    active: z.boolean(),
    deactivatedByUser: z.boolean(),
    deactivatedByBlockId: z.number().optional(),
    mode: z.string().optional(),
    topic: z.string(),
    batchTopic: z.string().optional(),
    compressedTokens: z.number(),
    summaryTokens: z.number(),
    durationMs: z.number(),
    createdAt: z.number(),
    deactivatedAt: z.number().optional(),
    startId: z.string(),
    endId: z.string(),
    anchorMessageId: z.string(),
    compressMessageId: z.string(),
    directMessageCount: z.number(),
    directToolCount: z.number(),
    effectiveMessageCount: z.number(),
    effectiveToolCount: z.number(),
    includedBlockIds: z.array(z.number()),
    consumedBlockIds: z.array(z.number()),
    parentBlockIds: z.array(z.number()),
    summary: z.string(),
})

export const rpc = {
    id: "dcp",
    methods: {
        status: { input: z.object({}), output: z.object({ enabled: z.boolean() }) },
        snapshot: {
            input: session,
            output: z.object({
                manualMode: z.boolean(),
                canCompress: z.boolean(),
                blockedReason: z.string().optional(),
                context,
                stats,
                history: history.optional(),
            }),
        },
        blocks: {
            input: session,
            output: z.object({ blocks: z.array(block) }),
        },
        manual: { input: session.extend({ enabled: z.boolean() }), output: z.object({}) },
    },
    events: {},
} as const
