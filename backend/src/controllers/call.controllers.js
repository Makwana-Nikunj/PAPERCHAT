import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { sql } from "../db/index.js";
import { getIO } from "../sockets/chat.sockets.js";
import { getActiveCallSession, rejectCallSessionFromRest } from "../sockets/call.sockets.js";

const getCallHistory = asyncHandler(async (req, res) => {
    const userId = req.user?.id;
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);

    const logs = await sql`
        SELECT
            cl.id,
            cl.chat_id,
            cl.caller_id,
            cl.callee_id,
            cl.call_type,
            cl.status,
            cl.duration_seconds,
            cl.started_at,
            cl.ended_at,
            CASE WHEN cl.caller_id = ${userId} THEN 'outgoing' ELSE 'incoming' END AS direction,
            CASE WHEN cl.caller_id = ${userId} THEN u2.id ELSE u1.id END AS partner_id,
            CASE
                WHEN cl.caller_id = ${userId} THEN COALESCE(NULLIF(u2.display_name, ''), u2.username)
                ELSE COALESCE(NULLIF(u1.display_name, ''), u1.username)
            END AS partner_name,
            CASE WHEN cl.caller_id = ${userId} THEN u2.avatar ELSE u1.avatar END AS partner_avatar
        FROM call_logs cl
        JOIN users u1 ON cl.caller_id = u1.id
        JOIN users u2 ON cl.callee_id = u2.id
        WHERE cl.caller_id = ${userId} OR cl.callee_id = ${userId}
        ORDER BY cl.started_at DESC
        LIMIT ${limit}
    `;

    return res.status(200).json(new ApiResponse(200, logs, "Call history retrieved successfully"));
});

const clearCallLog = asyncHandler(async (req, res) => {
    const { callId } = req.params || {};
    const userId = req.user?.id;

    if (!callId) {
        throw new ApiError(400, "Call ID is required");
    }

    const deleted = await sql`
        DELETE FROM call_logs
        WHERE id = ${callId}
          AND (caller_id = ${userId} OR callee_id = ${userId})
        RETURNING id
    `;

    if (deleted.length === 0) {
        throw new ApiError(404, "Call log not found");
    }

    return res.status(200).json(new ApiResponse(200, {}, "Call log deleted"));
});

// Socket helper to persist a call log entry
const createCallLogEntry = async ({ chatId, callerId, calleeId, callType = "video", status = "missed", durationSeconds = 0, startedAt = new Date() }) => {
    if (!chatId || !callerId || !calleeId) return null;
    const [row] = await sql`
        INSERT INTO call_logs (chat_id, caller_id, callee_id, call_type, status, duration_seconds, started_at, ended_at)
        VALUES (${chatId}, ${callerId}, ${calleeId}, ${callType}, ${status}, ${Math.max(0, Math.round(durationSeconds))}, ${startedAt}, NOW())
        RETURNING *
    `;
    return row;
};

const checkActiveCall = asyncHandler(async (req, res) => {
    const { chatId } = req.params || {};
    const userId = req.user?.id;
    if (!chatId) throw new ApiError(400, "Chat ID is required");

    const chatRows = await sql`
        SELECT id FROM chats WHERE id = ${chatId} AND (user1_id = ${userId} OR user2_id = ${userId})
    `;
    if (chatRows.length === 0) throw new ApiError(403, "Unauthorized");

    const session = getActiveCallSession(chatId);
    return res.status(200).json(new ApiResponse(200, { active: Boolean(session), session }, "Call session status"));
});

const rejectIncomingCallRest = asyncHandler(async (req, res) => {
    const { chatId } = req.params || {};
    const userId = req.user?.id;
    if (!chatId) throw new ApiError(400, "Chat ID is required");

    const rejected = await rejectCallSessionFromRest(getIO(), userId, chatId);
    return res.status(200).json(new ApiResponse(200, { rejected }, rejected ? "Call rejected" : "Call already ended"));
});

export { getCallHistory, clearCallLog, createCallLogEntry, checkActiveCall, rejectIncomingCallRest };
