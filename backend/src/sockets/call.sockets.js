import { getChatByIdForUser } from "../controllers/message.controllers.js";
import { createCallLogEntry } from "../controllers/call.controllers.js";
import { sendPushToUser } from "../utils/push.js";
import { sql } from "../db/index.js";

// Active call sessions keyed by String(chatId)
// Value: { chatId, callerId, calleeId, callType, status, startedAt, connectedAt, ringTimeout, disconnectTimers: Map<userId, timeout> }
const callSessions = new Map();

const finalizeCallSession = async (io, chatKey, finalStatus) => {
    const session = callSessions.get(chatKey);
    if (!session) return;

    if (session.ringTimeout) {
        clearTimeout(session.ringTimeout);
    }
    session.disconnectTimers.forEach((t) => clearTimeout(t));
    callSessions.delete(chatKey);

    const durationSeconds =
        finalStatus === "completed" && session.connectedAt
            ? Math.max(0, Math.round((Date.now() - session.connectedAt.getTime()) / 1000))
            : 0;

    try {
        const log = await createCallLogEntry({
            chatId: session.chatId,
            callerId: session.callerId,
            calleeId: session.calleeId,
            callType: session.callType,
            status: finalStatus,
            durationSeconds,
            startedAt: session.startedAt,
        });
        if (log) {
            io.to(String(session.callerId)).emit("call_history_updated", log);
            io.to(String(session.calleeId)).emit("call_history_updated", log);
        }
    } catch (err) {
        console.error("[CALL] Failed to save call log:", err);
    }
};

const initCallSocket = (io, socket) => {
    const userId = socket.userId;
    console.log(`[CALL] User ${userId} connected, setting up call handlers`);

    // If this user reconnected during an active call's grace window (FR-73), restore it
    for (const [chatKey, session] of callSessions.entries()) {
        if (Number(session.callerId) === Number(userId) || Number(session.calleeId) === Number(userId)) {
            const timer = session.disconnectTimers.get(String(userId));
            if (timer) {
                clearTimeout(timer);
                session.disconnectTimers.delete(String(userId));
                socket.join(chatKey);
                socket.to(chatKey).emit("peer_reconnected", {
                    chatId: session.chatId,
                    userId,
                });
                console.log(`[CALL] User ${userId} reconnected to ongoing call in chatId ${session.chatId}`);
            }
        }
    }

    // CALL USER (Voice or Video)
    socket.on("call_user", async ({ chatId, callType = "video" }) => {
        if (!chatId) return;
        const chatKey = String(chatId);
        const type = callType === "voice" ? "voice" : "video";

        const chat = await getChatByIdForUser(userId, chatId);
        if (!chat) return;

        const calleeId = Number(chat.user1_id) === Number(userId) ? chat.user2_id : chat.user1_id;

        // Clean up any stale session for this chat
        if (callSessions.has(chatKey)) {
            await finalizeCallSession(io, chatKey, "cancelled");
        }

        const ringTimeout = setTimeout(async () => {
            const current = callSessions.get(chatKey);
            if (current && current.status === "ringing") {
                console.log(`[CALL] Missed call timeout in chatId ${chatId}`);
                io.to(chatKey).emit("call_missed", {
                    chatId: Number(chatId),
                    from: current.callerId,
                    callType: current.callType,
                });
                sendPushToUser(current.calleeId, {
                    type: "missed_calls",
                    chatId: Number(chatId),
                    title: "Missed Call",
                    body: `You missed a ${current.callType} call`,
                    url: "/home",
                });
                await finalizeCallSession(io, chatKey, "missed");
            }
        }, 45000);

        callSessions.set(chatKey, {
            chatId: Number(chatId),
            callerId: userId,
            calleeId,
            callType: type,
            status: "ringing",
            startedAt: new Date(),
            connectedAt: null,
            ringTimeout,
            disconnectTimers: new Map(),
        });

        console.log(`[CALL] User ${userId} calling chatId ${chatId} (${type})`);

        // Check if callee is connected in their personal room to signal "ringing", otherwise send Web Push
        const calleeRoom = io.sockets.adapter.rooms.get(String(calleeId));
        if (calleeRoom && calleeRoom.size > 0) {
            socket.emit("call_ringing", { chatId: Number(chatId) });
        } else {
            sql`SELECT COALESCE(NULLIF(display_name, ''), username) AS name FROM users WHERE id = ${userId}`
                .then((rows) => {
                    const callerName = rows[0]?.name || "Someone";
                    sendPushToUser(calleeId, {
                        type: "incoming_calls",
                        chatId: Number(chatId),
                        title: callerName,
                        body: `Incoming ${type} call`,
                        url: "/home",
                    });
                })
                .catch(() => {});
        }

        socket.to(chatKey).emit("incoming_call", {
            from: userId,
            chatId: Number(chatId),
            callType: type,
        });
    });

    // CALLEE ACKNOWLEDGES RINGING
    socket.on("call_ringing_ack", ({ chatId }) => {
        if (!chatId) return;
        socket.to(String(chatId)).emit("call_ringing", { chatId: Number(chatId) });
    });

    // ACCEPT CALL
    socket.on("call_accepted", ({ chatId }) => {
        if (!chatId) return;
        const chatKey = String(chatId);
        socket.join(chatKey);
        const session = callSessions.get(chatKey);
        if (session) {
            if (session.ringTimeout) {
                clearTimeout(session.ringTimeout);
                session.ringTimeout = null;
            }
            const timer = session.disconnectTimers.get(String(userId));
            if (timer) {
                clearTimeout(timer);
                session.disconnectTimers.delete(String(userId));
            }
            session.status = "connecting";
            session.connectedAt = new Date();
        }

        console.log(`[CALL] User ${userId} accepted call in chatId ${chatId}`);

        socket.to(chatKey).emit("call_accepted", {
            from: userId,
            callType: session?.callType || "video",
        });
    });

    // CALL MEDIA CONNECTED
    socket.on("call_connected", ({ chatId }) => {
        if (!chatId) return;
        const session = callSessions.get(String(chatId));
        if (session) {
            session.status = "active";
            if (!session.connectedAt) session.connectedAt = new Date();
        }
    });

    // WEBRTC OFFER (including ICE restart offers)
    socket.on("webrtc_offer", ({ chatId, offer, isIceRestart = false }) => {
        if (!chatId || !offer) return;
        console.log(`[CALL] User ${userId} sent offer for chatId ${chatId} (iceRestart=${isIceRestart})`);

        socket.to(String(chatId)).emit("webrtc_offer", {
            from: userId,
            chatId: Number(chatId),
            offer,
            isIceRestart,
        });
    });

    // WEBRTC ANSWER
    socket.on("webrtc_answer", ({ chatId, answer }) => {
        if (!chatId || !answer) return;
        console.log(`[CALL] User ${userId} sent answer for chatId ${chatId}`);

        socket.to(String(chatId)).emit("webrtc_answer", {
            from: userId,
            answer,
        });
    });

    // ICE CANDIDATES
    socket.on("webrtc_ice_candidate", ({ chatId, candidate }) => {
        if (!chatId || !candidate) return;

        socket.to(String(chatId)).emit("webrtc_ice_candidate", {
            from: userId,
            candidate,
        });
    });

    // REJECT CALL
    socket.on("call_rejected", async ({ chatId, reason = "declined" }) => {
        if (!chatId) return;
        const chatKey = String(chatId);
        console.log(`[CALL] User ${userId} rejected call in chatId ${chatId} (${reason})`);

        socket.to(chatKey).emit("call_rejected", {
            from: userId,
            reason,
        });
        await finalizeCallSession(io, chatKey, "rejected");
    });

    // END CALL
    socket.on("end_call", async ({ chatId }) => {
        if (!chatId) return;
        const chatKey = String(chatId);
        const session = callSessions.get(chatKey);
        console.log(`[CALL] User ${userId} ended call in chatId ${chatId}`);

        if (session && session.status === "ringing") {
            socket.to(chatKey).emit("call_missed", {
                chatId: Number(chatId),
                from: session.callerId,
                callType: session.callType,
            });
            socket.to(chatKey).emit("call_ended", { from: userId });
            await finalizeCallSession(io, chatKey, "missed");
            return;
        }

        socket.to(chatKey).emit("call_ended", { from: userId });
        await finalizeCallSession(io, chatKey, "completed");
    });

    // DISCONNECT — Grace period so temporary network drops or mobile permission dialogs don't kill the call (FR-73)
    socket.on("disconnect", async () => {
        // Check if user still has other active sockets
        const remaining = io.sockets.adapter.rooms.get(String(userId));
        if (remaining && remaining.size > 0) return;

        for (const [chatKey, session] of callSessions.entries()) {
            if (Number(session.callerId) === Number(userId) || Number(session.calleeId) === Number(userId)) {
                console.log(`[CALL] User ${userId} disconnected during call in chatId ${session.chatId} (status=${session.status}) — starting 30s grace timer`);
                if (session.status !== "ringing") {
                    socket.to(chatKey).emit("peer_reconnecting", {
                        chatId: session.chatId,
                        userId,
                    });
                }

                const timer = setTimeout(async () => {
                    const current = callSessions.get(chatKey);
                    if (!current) return;
                    console.log(`[CALL] Grace timer expired for user ${userId} in chatId ${current.chatId}`);
                    io.to(chatKey).emit("call_ended", { from: userId });
                    await finalizeCallSession(io, chatKey, current.status === "ringing" ? "missed" : "completed");
                }, 30000);

                session.disconnectTimers.set(String(userId), timer);
            }
        }
    });
};

export { initCallSocket };
