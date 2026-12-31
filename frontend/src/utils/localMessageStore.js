import { parseUTC } from "./messageFormat";

// IndexedDB local cache for Chattly chats, messages, incremental sync cursors, and offline outbox.
// Self-heals closed connections, handles QuotaExceededError by pruning old history, and never throws.

const DB_NAME = "chattly_local_db_v1";
const DB_VERSION = 2;

let dbPromise = null;

function isIndexedDBAvailable() {
    return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function resetDBCache(db) {
    if (db) {
        try {
            db.close();
        } catch {
            // ignore close errors
        }
    }
    dbPromise = null;
}

function openDB() {
    if (!isIndexedDBAvailable()) return Promise.resolve(null);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
        try {
            const req = window.indexedDB.open(DB_NAME, DB_VERSION);

            req.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains("chats")) {
                    const chatStore = db.createObjectStore("chats", { keyPath: "cacheKey" });
                    chatStore.createIndex("userId", "userId", { unique: false });
                }
                if (!db.objectStoreNames.contains("messages")) {
                    const msgStore = db.createObjectStore("messages", { keyPath: "cacheKey" });
                    msgStore.createIndex("userId", "userId", { unique: false });
                    msgStore.createIndex("user_chat", ["userId", "chat_id"], { unique: false });
                }
                if (!db.objectStoreNames.contains("sync_meta")) {
                    const metaStore = db.createObjectStore("sync_meta", { keyPath: "cacheKey" });
                    metaStore.createIndex("userId", "userId", { unique: false });
                }
                if (!db.objectStoreNames.contains("outbox")) {
                    const outboxStore = db.createObjectStore("outbox", { keyPath: "cacheKey" });
                    outboxStore.createIndex("userId", "userId", { unique: false });
                    outboxStore.createIndex("user_chat", ["userId", "chatId"], { unique: false });
                }
            };

            req.onsuccess = () => {
                const db = req.result;
                db.onclose = () => {
                    dbPromise = null;
                };
                db.onversionchange = () => {
                    resetDBCache(db);
                };
                resolve(db);
            };

            req.onerror = () => {
                dbPromise = null;
                resolve(null);
            };

            req.onblocked = () => {
                dbPromise = null;
                resolve(null);
            };
        } catch {
            dbPromise = null;
            resolve(null);
        }
    });

    return dbPromise;
}

async function withDB(fn, fallback = undefined) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const db = await openDB();
        if (!db) return fallback;
        try {
            return await fn(db);
        } catch (err) {
            if (attempt === 0 && (err?.name === "InvalidStateError" || String(err?.message || "").includes("closing"))) {
                resetDBCache(db);
                continue;
            }
            return fallback;
        }
    }
    return fallback;
}

function txDone(tx) {
    return new Promise((resolve) => {
        tx.oncomplete = () => resolve({ ok: true, errorName: null });
        tx.onerror = () => resolve({ ok: false, errorName: tx.error?.name || "TransactionError" });
        tx.onabort = () => resolve({ ok: false, errorName: tx.error?.name || "AbortError" });
    });
}

function reqPromise(req) {
    return new Promise((resolve) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
    });
}

function stripMetaKeys(row) {
    const clean = { ...row };
    delete clean.cacheKey;
    delete clean.userId;
    return clean;
}

function sortMessagesChrono(rows) {
    return [...rows].sort((a, b) => {
        const ta = a.created_at ? parseUTC(a.created_at).getTime() : 0;
        const tb = b.created_at ? parseUTC(b.created_at).getTime() : 0;
        if (ta !== tb) return ta - tb;
        return Number(a.id) - Number(b.id);
    });
}

function toTimestampMs(val) {
    if (!val) return 0;
    const ms = parseUTC(val).getTime();
    return Number.isFinite(ms) ? ms : 0;
}

async function pruneOldMessages(db, userId, keepTotal = 600) {
    try {
        const uid = Number(userId);
        const tx = db.transaction("messages", "readwrite");
        const store = tx.objectStore("messages");
        const rows = (await reqPromise(store.index("userId").getAll(uid))) || [];
        if (rows.length <= keepTotal) {
            await txDone(tx);
            return;
        }
        const sorted = sortMessagesChrono(rows);
        const deleteCount = sorted.length - keepTotal;
        for (let i = 0; i < deleteCount; i += 1) {
            if (sorted[i]?.cacheKey) {
                store.delete(sorted[i].cacheKey);
            }
        }
        await txDone(tx);
    } catch {
        // ignore pruning failure
    }
}

export async function getLocalChats(userId) {
    if (!userId) return [];
    return withDB(async (db) => {
        const tx = db.transaction("chats", "readonly");
        const index = tx.objectStore("chats").index("userId");
        const rows = (await reqPromise(index.getAll(Number(userId)))) || [];
        return rows
            .map(stripMetaKeys)
            .sort((a, b) => {
                const ta = a.last_message_time ? new Date(a.last_message_time).getTime() : 0;
                const tb = b.last_message_time ? new Date(b.last_message_time).getTime() : 0;
                return tb - ta;
            });
    }, []);
}

export async function saveLocalChats(userId, chats = []) {
    if (!userId || !Array.isArray(chats)) return;
    await withDB(async (db) => {
        const uid = Number(userId);
        const runWrite = async () => {
            const tx = db.transaction("chats", "readwrite");
            const store = tx.objectStore("chats");
            const index = store.index("userId");
            const existingKeys = (await reqPromise(index.getAllKeys(uid))) || [];
            existingKeys.forEach((k) => store.delete(k));
            chats.forEach((c) => {
                if (c?.id !== undefined) {
                    store.put({ ...c, cacheKey: `${uid}:${c.id}`, userId: uid });
                }
            });
            return txDone(tx);
        };

        const res = await runWrite();
        if (!res.ok && res.errorName === "QuotaExceededError") {
            await pruneOldMessages(db, uid, 400);
            await runWrite();
        }
    });
}

export async function getLocalMessages(userId, chatId) {
    if (!userId || !chatId) return { messages: [], syncMeta: null };
    return withDB(async (db) => {
        const uid = Number(userId);
        const cid = Number(chatId);
        const tx = db.transaction(["messages", "sync_meta"], "readonly");
        const msgIndex = tx.objectStore("messages").index("user_chat");
        const metaStore = tx.objectStore("sync_meta");

        const [rows, meta] = await Promise.all([
            reqPromise(msgIndex.getAll([uid, cid])),
            reqPromise(metaStore.get(`${uid}:${cid}`)),
        ]);

        const clean = sortMessagesChrono((rows || []).map(stripMetaKeys));
        return { messages: clean, syncMeta: meta || null };
    }, { messages: [], syncMeta: null });
}

export async function upsertLocalMessages(
    userId,
    chatId,
    messages = [],
    { updatedSince = null, replaceChat = false, advanceCursor = true } = {}
) {
    if (!userId || !chatId) return;
    await withDB(async (db) => {
        const uid = Number(userId);
        const cid = Number(chatId);

        const runWrite = async () => {
            const tx = db.transaction(["messages", "sync_meta"], "readwrite");
            const msgStore = tx.objectStore("messages");
            const metaStore = tx.objectStore("sync_meta");

            if (replaceChat) {
                const msgIndex = msgStore.index("user_chat");
                const existingKeys = (await reqPromise(msgIndex.getAllKeys([uid, cid]))) || [];
                existingKeys.forEach((k) => msgStore.delete(k));
            }

            let maxId = 0;
            let maxUpdated = updatedSince || null;
            let maxUpdatedMs = toTimestampMs(maxUpdated);

            for (const m of messages || []) {
                if (!m?.id || m.pending) continue;
                const numId = Number(m.id);
                if (!Number.isFinite(numId)) continue;
                if (numId > maxId) maxId = numId;
                if (m.updated_at) {
                    const ms = toTimestampMs(m.updated_at);
                    if (ms > maxUpdatedMs) {
                        maxUpdatedMs = ms;
                        maxUpdated = new Date(ms).toISOString();
                    }
                }
                msgStore.put({
                    ...m,
                    chat_id: cid,
                    cacheKey: `${uid}:${numId}`,
                    userId: uid,
                });
            }

            if (advanceCursor || replaceChat) {
                const existingMeta = replaceChat ? null : await reqPromise(metaStore.get(`${uid}:${cid}`));
                const nextLastId = Math.max(Number(existingMeta?.lastMessageId || 0), maxId);
                const existingUpdatedMs = toTimestampMs(existingMeta?.updatedSince);
                const nextUpdatedSince =
                    maxUpdatedMs >= existingUpdatedMs && maxUpdated
                        ? maxUpdated
                        : existingMeta?.updatedSince || new Date().toISOString();

                metaStore.put({
                    cacheKey: `${uid}:${cid}`,
                    userId: uid,
                    chatId: cid,
                    lastMessageId: nextLastId,
                    updatedSince: nextUpdatedSince,
                });
            }

            return txDone(tx);
        };

        const res = await runWrite();
        if (!res.ok && res.errorName === "QuotaExceededError") {
            await pruneOldMessages(db, uid, 400);
            await runWrite();
        }
    });
}

export async function patchLocalMessages(userId, messageIds = [], patchFn) {
    if (!userId || !Array.isArray(messageIds) || messageIds.length === 0 || typeof patchFn !== "function") return;
    await withDB(async (db) => {
        const uid = Number(userId);
        const tx = db.transaction("messages", "readwrite");
        const store = tx.objectStore("messages");
        for (const id of messageIds) {
            const key = `${uid}:${id}`;
            const row = await reqPromise(store.get(key));
            if (row) {
                const updated = patchFn(row);
                if (updated) {
                    store.put({ ...updated, cacheKey: key, userId: uid });
                }
            }
        }
        await txDone(tx);
    });
}

export async function removeLocalMessages(userId, messageIds = []) {
    if (!userId || !Array.isArray(messageIds) || messageIds.length === 0) return;
    await withDB(async (db) => {
        const uid = Number(userId);
        const tx = db.transaction("messages", "readwrite");
        const store = tx.objectStore("messages");
        messageIds.forEach((id) => store.delete(`${uid}:${id}`));
        await txDone(tx);
    });
}

export async function enqueueOutboxMessage(userId, item) {
    if (!userId || !item?.tempId || !item?.chatId) return;
    await withDB(async (db) => {
        const uid = Number(userId);
        const cid = Number(item.chatId);
        const tx = db.transaction("outbox", "readwrite");
        tx.objectStore("outbox").put({
            ...item,
            cacheKey: `${uid}:${item.tempId}`,
            userId: uid,
            chatId: cid,
        });
        await txDone(tx);
    });
}

export async function getOutboxMessages(userId, chatId = null) {
    if (!userId) return [];
    return withDB(async (db) => {
        const uid = Number(userId);
        const tx = db.transaction("outbox", "readonly");
        const store = tx.objectStore("outbox");
        const rows = chatId
            ? (await reqPromise(store.index("user_chat").getAll([uid, Number(chatId)]))) || []
            : (await reqPromise(store.index("userId").getAll(uid))) || [];
        return rows
            .map(stripMetaKeys)
            .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    }, []);
}

export async function removeOutboxMessage(userId, tempId) {
    if (!userId || !tempId) return;
    await withDB(async (db) => {
        const uid = Number(userId);
        const tx = db.transaction("outbox", "readwrite");
        tx.objectStore("outbox").delete(`${uid}:${tempId}`);
        await txDone(tx);
    });
}

export async function removeLocalChat(userId, chatId) {
    if (!userId || !chatId) return;
    await withDB(async (db) => {
        const uid = Number(userId);
        const cid = Number(chatId);
        const tx = db.transaction(["chats", "messages", "sync_meta", "outbox"], "readwrite");
        tx.objectStore("chats").delete(`${uid}:${cid}`);
        tx.objectStore("sync_meta").delete(`${uid}:${cid}`);

        const msgKeys = (await reqPromise(tx.objectStore("messages").index("user_chat").getAllKeys([uid, cid]))) || [];
        msgKeys.forEach((k) => tx.objectStore("messages").delete(k));

        const outboxKeys = (await reqPromise(tx.objectStore("outbox").index("user_chat").getAllKeys([uid, cid]))) || [];
        outboxKeys.forEach((k) => tx.objectStore("outbox").delete(k));

        await txDone(tx);
    });
}

export async function clearAllLocalDataForUser(userId) {
    if (!userId) return;
    await withDB(async (db) => {
        const uid = Number(userId);
        const tx = db.transaction(["chats", "messages", "sync_meta", "outbox"], "readwrite");
        for (const storeName of ["chats", "messages", "sync_meta", "outbox"]) {
            const store = tx.objectStore(storeName);
            const keys = (await reqPromise(store.index("userId").getAllKeys(uid))) || [];
            keys.forEach((k) => store.delete(k));
        }
        await txDone(tx);
    });
}
