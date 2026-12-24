import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useChat } from "../context/ChatContext";
import { useVideoCall } from "../context/useVideoCall";
import { useEnsureHomeBackEntry } from "../hooks/useMobileBack";
import ChatThread from "../components/ChatThread";
import ApkDownloadButton from "../components/ApkDownloadButton";

export default function HomePage() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const chatParam = searchParams.get("chat");
    useEnsureHomeBackEntry(Boolean(chatParam));
    const { user, logout } = useAuth();
    const {
        chats,
        requests,
        acceptRequest,
        rejectRequest,
        loadRequests,
        switchChat,
        activeChat,
        typingUsers,
        isUserOnline,
        socketConnected,
    } = useChat();
    const {
        incomingCall,
        setIncomingCall,
        startCall,
        acceptCall,
        rejectCall,
        callStatus,
        callHistory,
        loadingHistory,
        deleteCallLog,
        missedCallNotice,
        setMissedCallNotice,
        callError,
        setCallError,
        acceptingCall,
    } = useVideoCall();

    const [search, setSearch] = useState("");
    const [activeFilter, setActiveFilter] = useState("all");

    useEffect(() => {
        loadRequests();
    }, [loadRequests]);

    // Sync activeChat with ?chat=<id> so phone hardware Back closes the chat cleanly
    useEffect(() => {
        if (!chatParam) {
            if (activeChat) switchChat(null);
            return;
        }
        const targetId = Number(chatParam);
        if (activeChat && Number(activeChat.id) === targetId) return;
        const found = chats.find((c) => Number(c.id) === targetId);
        if (found) {
            switchChat(found);
        }
    }, [chatParam, chats, activeChat, switchChat]);

    const handleSelectChat = (chat) => {
        if (!chat?.id) return;
        navigate(`/home?chat=${chat.id}`, { replace: Boolean(chatParam) });
    };

    const handleCloseChat = () => {
        if (chatParam) {
            if (window.history.state?.idx > 0) {
                navigate(-1);
            } else {
                navigate("/home", { replace: true });
            }
        } else {
            switchChat(null);
        }
    };

    useEffect(() => {
        if (incomingCall && !incomingCall.callerName) {
            const incomingChat = chats.find((c) => String(c.id) === String(incomingCall.chatId));
            if (incomingChat) {
                setIncomingCall((prev) =>
                    prev ? { ...prev, callerName: incomingChat.partner_name, callerAvatar: incomingChat.partner_avatar } : prev
                );
            }
        }
    }, [incomingCall, chats, setIncomingCall]);

    useEffect(() => {
        if (!callError) return;
        const timer = setTimeout(() => setCallError(null), 5000);
        return () => clearTimeout(timer);
    }, [callError, setCallError]);

    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

    const handleLogout = async () => {
        await logout();
        navigate("/", { replace: true });
    };

    const filteredChats = chats.filter((chat) => {
        if (search.trim()) {
            return chat.partner_name?.toLowerCase().includes(search.toLowerCase());
        }
        return true;
    });

    const parseUTC = (dateStr) => {
        if (!dateStr) return new Date();
        const s = String(dateStr);
        if (!s.endsWith("Z") && !s.includes("+") && !/\d{2}:\d{2}$/.test(s.slice(-6))) {
            return new Date(s + "Z");
        }
        return new Date(s);
    };

    const formatTime = (dateStr) => {
        return parseUTC(dateStr).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    };

    const handleStartCall = async (type = "video") => {
        if (!activeChat) return;
        const ok = await startCall(activeChat.id, type, {
            name: activeChat.partner_name,
            avatar: activeChat.partner_avatar,
        });
        if (ok) {
            navigate(`/call/${activeChat.id}`, {
                state: { partnerName: activeChat.partner_name, partnerAvatar: activeChat.partner_avatar, callType: type },
            });
        }
    };

    const handleCallbackFromHistory = async (log) => {
        if (!log?.chat_id) return;
        const type = log.call_type === "voice" ? "voice" : "video";
        const ok = await startCall(log.chat_id, type, {
            name: log.partner_name,
            avatar: log.partner_avatar,
        });
        if (ok) {
            navigate(`/call/${log.chat_id}`, {
                state: { partnerName: log.partner_name, partnerAvatar: log.partner_avatar, callType: type },
            });
        }
    };

    const formatCallLogDuration = (sec) => {
        if (!sec || sec <= 0) return "";
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return m > 0 ? `${m}m ${s}s` : `${s}s`;
    };

    const handleAcceptCall = async () => {
        if (!incomingCall) return;
        const cId = incomingCall.chatId;
        const callerName = incomingCall.callerName || activeChat?.partner_name;
        const callerAvatar = incomingCall.callerAvatar || activeChat?.partner_avatar;
        const callType = incomingCall.callType || "video";
        const ok = await acceptCall();
        if (ok) {
            navigate(`/call/${cId}`, {
                state: {
                    partnerName: callerName,
                    partnerAvatar: callerAvatar,
                    callType,
                },
            });
        }
    };

    const renderSidebarTick = (chat) => {
        if (!chat.last_message || Number(chat.last_message_sender_id) !== Number(user?.id)) return null;
        if (chat.last_message_status === "read") {
            return <span className="material-symbols-outlined text-[16px] text-read-blue shrink-0" aria-hidden="true">done_all</span>;
        }
        if (chat.last_message_status === "delivered") {
            return <span className="material-symbols-outlined text-[16px] text-light-on-surface-variant shrink-0" aria-hidden="true">done_all</span>;
        }
        return <span className="material-symbols-outlined text-[16px] text-light-on-surface-variant shrink-0" aria-hidden="true">check</span>;
    };

    return (
        <div className="app-viewport-shell w-full flex flex-col bg-light-surface text-light-on-surface font-body antialiased overflow-hidden">
            {/* Full-bleed Split Shell */}
            <div className="flex-1 grid grid-cols-1 md:grid-cols-12 grid-rows-[minmax(0,1fr)] min-h-0 bg-light-surface-container-lowest">
                {/* ===== LEFT SIDEBAR ===== */}
                <aside
                    className={`${
                        activeChat ? "hidden md:flex" : "flex"
                    } md:col-span-4 lg:col-span-4 bg-light-surface-container-lowest md:border-r border-light-outline-variant/60 flex-col min-h-0 relative`}
                >
                    {/* Mobile Header (Teal) */}
                    <header className="md:hidden w-full bg-light-primary-container text-light-on-primary px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm shadow-sm shrink-0">
                        <div className="flex items-center gap-gutter-sm">
                            <img
                                src="/chattly_logo.jpg"
                                alt="Chattly logo"
                                className="w-8 h-8 rounded-full object-cover shadow-sm shrink-0 bg-white"
                            />
                            <h1 className="font-headline text-headline-md tracking-tight">Chattly</h1>
                        </div>
                        <div className="flex items-center gap-gutter-xs">
                            <button
                                type="button"
                                aria-label="New chat"
                                onClick={() => navigate("/add-user")}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full hover:bg-light-on-primary/10 transition-colors cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">person_add</span>
                            </button>
                            <button
                                type="button"
                                aria-label="Open profile"
                                onClick={() => navigate("/profile")}
                                className="relative inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container-lowest text-light-primary shrink-0 cursor-pointer"
                            >
                                {user?.avatar ? (
                                    <img src={user.avatar} alt={user.username} className="w-full h-full object-cover rounded-full" />
                                ) : (
                                    <span className="font-title text-title-md">{getInitial(user?.display_name || user?.username)}</span>
                                )}
                                {socketConnected && user?.show_online_status !== false && (
                                    <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-whatsapp-bright ring-2 ring-light-primary-container" aria-hidden="true" />
                                )}
                            </button>
                            <button
                                type="button"
                                aria-label="Logout"
                                onClick={handleLogout}
                                className="inline-flex items-center justify-center w-9 h-9 rounded-full hover:bg-light-on-primary/10 transition-colors cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">logout</span>
                            </button>
                        </div>
                    </header>

                    {/* Desktop User Toolbar */}
                    <header className="hidden md:flex px-gutter-md py-gutter-sm bg-light-surface-container-low border-b border-light-outline-variant/50 items-center justify-between gap-gutter-sm shrink-0">
                        <button
                            type="button"
                            aria-label="Open profile"
                            onClick={() => navigate("/profile")}
                            className="relative inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-primary-container text-light-on-primary hover:opacity-90 transition-opacity shrink-0 cursor-pointer"
                        >
                            {user?.avatar ? (
                                <img src={user.avatar} alt={user.username} className="w-full h-full object-cover rounded-full" />
                            ) : (
                                <span className="font-title text-title-md">{getInitial(user?.display_name || user?.username)}</span>
                            )}
                            {socketConnected && user?.show_online_status !== false && (
                                <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-whatsapp-bright ring-2 ring-light-surface-container-low" aria-hidden="true" />
                            )}
                        </button>

                        <div className="flex items-center gap-gutter-xs shrink-0">
                            <button
                                type="button"
                                aria-label="New chat"
                                title="Add friend / New chat"
                                onClick={() => navigate("/add-user")}
                                className="inline-flex items-center justify-center w-10 h-10 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high transition-colors cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">chat</span>
                            </button>
                            <button
                                type="button"
                                aria-label="Notification settings"
                                title="Notification settings"
                                onClick={() => navigate("/profile?tab=notifications")}
                                className="inline-flex items-center justify-center w-10 h-10 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high transition-colors cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">notifications</span>
                            </button>
                            <button
                                type="button"
                                aria-label="Profile"
                                title="Profile"
                                onClick={() => navigate("/profile")}
                                className="inline-flex items-center justify-center w-10 h-10 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high transition-colors cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">person</span>
                            </button>
                            <button
                                type="button"
                                aria-label="Logout"
                                title="Logout"
                                onClick={handleLogout}
                                className="inline-flex items-center justify-center w-10 h-10 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high transition-colors cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">logout</span>
                            </button>
                        </div>
                    </header>

                    {/* Search & Filter Chips */}
                    <div className="p-gutter-md flex flex-col gap-gutter-sm border-b border-light-outline-variant/40 shrink-0">
                        <label className="flex flex-col w-full">
                            <span className="sr-only">Search or start new chat</span>
                            <div className="relative flex items-center">
                                <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-3.5 pointer-events-none" aria-hidden="true">search</span>
                                <input
                                    type="search"
                                    placeholder="Search or start new chat"
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    className="w-full pl-10 pr-gutter-md py-gutter-sm rounded-full bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/70 border border-transparent focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                                />
                            </div>
                        </label>

                        <div className="flex items-center gap-gutter-xs flex-wrap">
                            {[
                                { id: "all", label: "All" },
                                { id: "calls", label: "Calls" },
                            ].map((chip) => (
                                <button
                                    key={chip.id}
                                    type="button"
                                    onClick={() => setActiveFilter(chip.id)}
                                    className={`px-3 py-1 rounded-full font-label text-label-md transition-colors cursor-pointer ${
                                        activeFilter === chip.id
                                            ? "bg-accent-soft text-light-primary"
                                            : "bg-light-surface-container-low text-light-on-surface-variant hover:bg-light-surface-container-high"
                                    }`}
                                >
                                    {chip.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Missed Call Notification Banner (FR-72) */}
                    {missedCallNotice && (
                        <div className="px-gutter-md py-2 bg-light-error-container text-light-on-error-container flex items-center justify-between gap-2 shrink-0">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">call_missed</span>
                                <span className="font-label text-label-sm truncate">
                                    Missed {missedCallNotice.callType === "voice" ? "voice" : "video"} call
                                </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setActiveFilter("calls");
                                        setMissedCallNotice(null);
                                    }}
                                    className="px-2 py-0.5 rounded-full bg-light-error text-light-on-error font-label text-[11px] cursor-pointer"
                                >
                                    View
                                </button>
                                <button
                                    type="button"
                                    aria-label="Dismiss missed call"
                                    onClick={() => setMissedCallNotice(null)}
                                    className="inline-flex items-center justify-center w-6 h-6 rounded-full hover:bg-black/10 cursor-pointer"
                                >
                                    <span className="material-symbols-outlined text-[14px]" aria-hidden="true">close</span>
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Friend Requests */}
                    {requests.length > 0 && (
                        <div className="px-gutter-md py-gutter-sm bg-light-surface-container-low/60 border-b border-light-outline-variant/40 flex flex-col gap-gutter-xs shrink-0">
                            <span className="font-label text-label-sm text-light-primary uppercase tracking-wide">
                                Chat Requests ({requests.length})
                            </span>
                            <div className="flex flex-col gap-gutter-xs">
                                {requests.map((req) => (
                                    <div
                                        key={req.id}
                                        className="flex items-center gap-gutter-sm p-gutter-sm rounded-md bg-light-surface-container-lowest border border-light-outline-variant/50"
                                    >
                                        <div className="w-9 h-9 rounded-full bg-light-primary-container text-light-on-primary flex items-center justify-center overflow-hidden shrink-0">
                                            {req.sender_avatar ? (
                                                <img src={req.sender_avatar} alt={req.sender_username} className="w-full h-full object-cover" />
                                            ) : (
                                                <span className="font-title text-title-md">{getInitial(req.sender_username)}</span>
                                            )}
                                        </div>
                                        <span className="flex-1 min-w-0 truncate font-title text-title-md text-light-on-surface">
                                            {req.sender_username}
                                        </span>
                                        <button
                                            type="button"
                                            aria-label="Accept request"
                                            onClick={() => acceptRequest(req.id)}
                                            className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-accent-soft text-light-primary hover:bg-whatsapp-bright hover:text-light-on-surface transition-colors cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">check</span>
                                        </button>
                                        <button
                                            type="button"
                                            aria-label="Decline request"
                                            onClick={() => rejectRequest(req.id)}
                                            className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-light-error-container text-light-on-error-container hover:opacity-80 transition-opacity cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">close</span>
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Chats List OR Call History (FR-75) */}
                    <nav aria-label={activeFilter === "calls" ? "Call history" : "Chats"} className="flex-1 overflow-y-auto pb-20 md:pb-0">
                        {activeFilter === "calls" ? (
                            loadingHistory ? (
                                <div className="p-gutter-xl flex justify-center">
                                    <div className="w-7 h-7 rounded-full border-3 border-light-outline-variant border-t-light-primary animate-spin" />
                                </div>
                            ) : callHistory.length === 0 ? (
                                <div className="p-gutter-xl text-center flex flex-col items-center gap-gutter-sm text-light-on-surface-variant">
                                    <span className="material-symbols-outlined text-[32px] opacity-60" aria-hidden="true">call</span>
                                    <p className="font-body text-body-md">No call history yet</p>
                                </div>
                            ) : (
                                <ul className="divide-y divide-light-surface-container">
                                    {callHistory
                                        .filter((log) => !search.trim() || log.partner_name?.toLowerCase().includes(search.toLowerCase()))
                                        .map((log) => {
                                            const isMissed = log.status === "missed" || log.status === "rejected" || log.status === "cancelled";
                                            const durStr = formatCallLogDuration(log.duration_seconds);
                                            return (
                                                <li key={log.id} className="flex items-center gap-gutter-md px-gutter-md py-gutter-sm hover:bg-light-surface-container-low">
                                                    <div className="w-11 h-11 rounded-full bg-light-primary-container text-light-on-primary flex items-center justify-center overflow-hidden shrink-0">
                                                        {log.partner_avatar ? (
                                                            <img src={log.partner_avatar} alt={log.partner_name} className="w-full h-full object-cover" />
                                                        ) : (
                                                            <span className="font-title text-title-md">{getInitial(log.partner_name)}</span>
                                                        )}
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className={`font-title text-title-md truncate ${isMissed && log.direction === "incoming" ? "text-light-error" : "text-light-on-surface"}`}>
                                                            {log.partner_name}
                                                        </div>
                                                        <div className="flex items-center gap-1 font-body text-body-md text-light-on-surface-variant">
                                                            <span
                                                                className={`material-symbols-outlined text-[15px] ${isMissed ? "text-light-error" : "text-online"}`}
                                                                aria-hidden="true"
                                                            >
                                                                {isMissed ? "call_missed" : log.direction === "outgoing" ? "call_made" : "call_received"}
                                                            </span>
                                                            <span className="truncate">
                                                                {log.call_type === "voice" ? "Voice" : "Video"} ·{" "}
                                                                {isMissed
                                                                    ? log.status === "rejected"
                                                                        ? "Declined"
                                                                        : "Missed"
                                                                    : durStr || "Connected"}
                                                                {" · "}
                                                                {formatTime(log.started_at)}
                                                            </span>
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center gap-1 shrink-0">
                                                        <button
                                                            type="button"
                                                            aria-label="Call back"
                                                            title={`Call back (${log.call_type})`}
                                                            onClick={() => handleCallbackFromHistory(log)}
                                                            disabled={callStatus !== "idle"}
                                                            className="inline-flex items-center justify-center w-9 h-9 rounded-full text-light-primary hover:bg-accent-soft transition-colors cursor-pointer disabled:opacity-40"
                                                        >
                                                            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                                                                {log.call_type === "voice" ? "call" : "videocam"}
                                                            </span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            aria-label="Delete call log"
                                                            title="Delete"
                                                            onClick={() => deleteCallLog(log.id)}
                                                            className="inline-flex items-center justify-center w-8 h-8 rounded-full text-light-on-surface-variant hover:bg-light-surface-container-high transition-colors cursor-pointer"
                                                        >
                                                            <span className="material-symbols-outlined text-[17px]" aria-hidden="true">delete_outline</span>
                                                        </button>
                                                    </div>
                                                </li>
                                            );
                                        })}
                                </ul>
                            )
                        ) : filteredChats.length === 0 ? (
                            <div className="p-gutter-xl text-center flex flex-col items-center gap-gutter-sm text-light-on-surface-variant">
                                <span className="material-symbols-outlined text-[32px] opacity-60" aria-hidden="true">chat_bubble_outline</span>
                                <p className="font-body text-body-md">No conversations yet</p>
                            </div>
                        ) : (
                            <ul className="divide-y divide-light-surface-container">
                                {filteredChats.map((chat) => {
                                    const isActive = activeChat?.id === chat.id;
                                    const partnerOnline = isUserOnline(chat.partner_id);
                                    const isTyping = Boolean(typingUsers[chat.id]);
                                    const unreadCount = Number(chat.unread_count || 0);
                                    return (
                                        <li key={chat.id}>
                                            <button
                                                type="button"
                                                onClick={() => handleSelectChat(chat)}
                                                aria-current={isActive ? "page" : undefined}
                                                className={`w-full text-left flex items-center gap-gutter-md px-gutter-md py-gutter-sm transition-colors cursor-pointer ${
                                                    isActive ? "bg-light-surface-container" : "hover:bg-light-surface-container-low"
                                                }`}
                                            >
                                                <div className="relative w-12 h-12 rounded-full bg-light-primary-container text-light-on-primary flex items-center justify-center shrink-0">
                                                    <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                                                        {chat.partner_avatar ? (
                                                            <img src={chat.partner_avatar} alt={chat.partner_name} className="w-full h-full object-cover" />
                                                        ) : (
                                                            <span className="font-title text-title-lg">{getInitial(chat.partner_name)}</span>
                                                        )}
                                                    </div>
                                                    {partnerOnline && (
                                                        <span
                                                            title="Online"
                                                            className={`absolute bottom-0 right-0 w-3 h-3 rounded-full bg-whatsapp-bright ring-2 ${
                                                                isActive ? "ring-light-surface-container" : "ring-light-surface-container-lowest"
                                                            }`}
                                                            aria-hidden="true"
                                                        />
                                                    )}
                                                </div>
                                                <div className="min-w-0 flex-1 py-gutter-xs">
                                                    <div className="flex items-center justify-between gap-gutter-sm">
                                                        <span className="font-title text-title-md text-light-on-surface truncate">
                                                            {chat.partner_name}
                                                        </span>
                                                        <div className="flex items-center gap-1 shrink-0">
                                                            {chat.is_muted && (
                                                                <span
                                                                    title="Muted"
                                                                    className="material-symbols-outlined text-[15px] text-light-on-surface-variant"
                                                                    aria-label="Muted"
                                                                >
                                                                    notifications_off
                                                                </span>
                                                            )}
                                                            {chat.last_message_time && (
                                                                <span
                                                                    className={`font-label text-label-sm tabular-nums ${
                                                                        unreadCount > 0 ? "text-online" : "text-light-on-surface-variant"
                                                                    }`}
                                                                >
                                                                    {formatTime(chat.last_message_time)}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <div className="flex items-center justify-between gap-gutter-sm mt-0.5">
                                                        <div className="flex items-center gap-1 min-w-0">
                                                            {!isTyping && renderSidebarTick(chat)}
                                                            <p
                                                                className={`font-body text-body-md truncate ${
                                                                    isTyping
                                                                        ? "text-online font-semibold"
                                                                        : "text-light-on-surface-variant"
                                                                }`}
                                                            >
                                                                {isTyping
                                                                    ? "typing..."
                                                                    : chat.last_message || "Tap to start chatting"}
                                                            </p>
                                                        </div>
                                                        {unreadCount > 0 && (
                                                            <span className="font-label text-label-sm min-w-5 h-5 px-1.5 rounded-full bg-whatsapp-bright text-light-on-surface inline-flex items-center justify-center shrink-0">
                                                                {unreadCount}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </nav>

                    <ApkDownloadButton variant="banner" />

                    {/* Mobile Floating New Chat FAB */}
                    <button
                        type="button"
                        aria-label="New chat"
                        onClick={() => navigate("/add-user")}
                        className="md:hidden fixed bottom-6 right-5 inline-flex items-center justify-center w-14 h-14 rounded-lg bg-light-primary-container text-light-on-primary shadow-lg hover:bg-light-primary transition-colors cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[24px]" aria-hidden="true">add_comment</span>
                    </button>
                </aside>

                {/* ===== RIGHT PANE: ACTIVE CHAT OR EMPTY WELCOME ===== */}
                {activeChat ? (
                    <ChatThread
                        chat={activeChat}
                        onBack={handleCloseChat}
                        onStartCall={handleStartCall}
                        callStatus={callStatus}
                    />
                ) : (
                    /* Empty Welcome Pane (Desktop) */
                    <main className="hidden md:flex md:col-span-8 lg:col-span-8 bg-light-surface-container-low flex-col items-center justify-between p-gutter-xl text-center border-b-4 border-whatsapp-bright">
                        <div aria-hidden="true" />

                        <div className="max-w-md flex flex-col items-center gap-gutter-md">
                            <img
                                src="/chattly_logo.jpg"
                                alt="Chattly logo"
                                className="w-20 h-20 rounded-full object-cover shadow-md border border-light-outline-variant/40 bg-white"
                            />
                            <div className="flex flex-col gap-gutter-xs">
                                <h1 className="font-headline text-headline-lg text-light-on-surface">Chattly Web</h1>
                                <p className="font-body text-body-md text-light-on-surface-variant">
                                    Send and receive messages without keeping your phone online. Select a chat to start messaging.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate("/add-user")}
                                className="mt-gutter-xs inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-10 rounded-full bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container transition-colors cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">add_comment</span>
                                <span className="font-label text-label-lg">Start a new chat</span>
                            </button>

                            <ApkDownloadButton variant="outline" />
                        </div>

                        <div className="flex items-center gap-gutter-xs text-light-on-surface-variant">
                            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">lock</span>
                            <span className="font-label text-label-sm">End-to-end encrypted</span>
                        </div>
                    </main>
                )}
            </div>

            {/* Incoming call overlay */}
            {incomingCall && (
                <div className="incoming-call-overlay">
                    <div className="incoming-call-card">
                        <div className="incoming-call-label">
                            Incoming {incomingCall.callType === "voice" ? "Voice" : "Video"} Call
                        </div>

                        <div className="incoming-call-avatar">
                            {incomingCall.callerAvatar || activeChat?.partner_avatar ? (
                                <img
                                    src={incomingCall.callerAvatar || activeChat?.partner_avatar}
                                    alt={incomingCall.callerName || activeChat?.partner_name || "Caller"}
                                />
                            ) : (
                                <span>{getInitial(incomingCall.callerName || activeChat?.partner_name)}</span>
                            )}
                            <div className="pulse-ring" />
                            <div className="pulse-ring pulse-ring-delay" />
                        </div>

                        <div className="incoming-call-name">
                            {incomingCall.callerName || activeChat?.partner_name || "Someone"}
                        </div>
                        <div className="incoming-call-subtitle">
                            {acceptingCall
                                ? "Requesting camera & microphone permission..."
                                : `wants to ${incomingCall.callType === "voice" ? "voice" : "video"} chat with you`}
                        </div>

                        <div className="incoming-call-actions">
                            <button
                                type="button"
                                className="incoming-action-btn incoming-action-reject"
                                onClick={rejectCall}
                                disabled={acceptingCall}
                                aria-label="Decline call"
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">call_end</span>
                            </button>
                            <button
                                type="button"
                                className="incoming-action-btn incoming-action-accept"
                                onClick={handleAcceptCall}
                                disabled={acceptingCall}
                                aria-label="Accept call"
                            >
                                <span className={`material-symbols-outlined text-[24px] ${acceptingCall ? "animate-spin" : ""}`} aria-hidden="true">
                                    {acceptingCall ? "sync" : incomingCall.callType === "voice" ? "call" : "videocam"}
                                </span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Call Error Toast */}
            {callError && (
                <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[210] max-w-sm w-[90%] px-4 py-2.5 rounded-lg bg-light-error-container text-light-on-error-container border border-light-error/30 shadow-lg flex items-center justify-between gap-2">
                    <span className="font-label text-label-md">{callError}</span>
                    <button
                        type="button"
                        onClick={() => setCallError(null)}
                        aria-label="Dismiss error"
                        className="inline-flex items-center justify-center w-6 h-6 rounded-full hover:bg-black/10 shrink-0 cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">close</span>
                    </button>
                </div>
            )}
        </div>
    );
}
