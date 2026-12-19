import assert from "node:assert/strict"
import test from "node:test"
import { buildCompressionBlockViews, buildSnapshotHistory } from "../lib/v2/history"
import type { CompressionBlock, SessionState, WithParts } from "../lib/state"

function block(): CompressionBlock {
    return {
        blockId: 2,
        runId: 1,
        active: true,
        deactivatedByUser: false,
        compressedTokens: 1200,
        summaryTokens: 200,
        durationMs: 350,
        mode: "range",
        topic: "Old work",
        startId: "m1",
        endId: "m3",
        anchorMessageId: "m3",
        compressMessageId: "m4",
        includedBlockIds: [],
        consumedBlockIds: [],
        parentBlockIds: [],
        directMessageIds: ["m1", "m2"],
        directToolIds: ["t1"],
        effectiveMessageIds: ["m1", "m2"],
        effectiveToolIds: ["t1"],
        createdAt: 2000,
        summary: "Condensed old work.",
    }
}

function state(): SessionState {
    const compressionBlock = block()
    return {
        modelContextLimit: 128000,
        prune: {
            tools: new Map(),
            messages: {
                byMessageId: new Map(),
                blocksById: new Map([[compressionBlock.blockId, compressionBlock]]),
                activeBlockIds: new Set([compressionBlock.blockId]),
                activeByAnchorMessageId: new Map(),
                nextBlockId: 3,
                nextRunId: 2,
            },
        },
    } as unknown as SessionState
}

function messages(): WithParts[] {
    return [
        {
            info: {
                role: "assistant",
                time: { created: 1000 },
                tokens: {
                    input: 100,
                    output: 50,
                    reasoning: 10,
                    cache: { read: 20, write: 30 },
                },
            },
            parts: [],
        },
    ] as unknown as WithParts[]
}

test("V2 history is derived from messages and compression blocks", () => {
    const history = buildSnapshotHistory(state(), messages())
    assert.deepEqual(history.context, [{ at: 1000, total: 210 }])
    assert.equal(history.contextLimit, 128000)
    assert.deepEqual(history.compressions, [
        {
            at: 2000,
            blockId: 2,
            topic: "Old work",
            compressedTokens: 1200,
            summaryTokens: 200,
            durationMs: 350,
            active: true,
        },
    ])
})

test("V2 block views expose stored block details newest first", () => {
    const views = buildCompressionBlockViews(state())
    assert.equal(views.length, 1)
    assert.equal(views[0]!.blockId, 2)
    assert.equal(views[0]!.directMessageCount, 2)
    assert.equal(views[0]!.directToolCount, 1)
    assert.equal(views[0]!.summary, "Condensed old work.")
})
