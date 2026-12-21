import { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useChat } from "../context/ChatContext";
import { useVideoCall } from "../context/useVideoCall";

export default function HomePage() {
    const navigate = useNavigate();
    const { user, logout } = useAuth();
    const {
        chats,
        requests,
        acceptRequest,
        rejectRequest,
        loadRequests,
        messages,
        loadingMessages,
        sendMessage,
        editMessage,
        deleteMessage,
        switchChat,
        activeChat,
        isUserOnline,
        socketConnected,
    } = useChat();
    const { incomingCall, setIncomingCall, startCall, acceptCall, rejectCall, callStatus } = useVideoCall();

    const [search, setSearch] = useState("");
    const [activeFilter, setActiveFilter] = useState("all");
    const [input, setInput] = useState("");
    const [editingId, setEditingId] = useState(null);
    const [editContent, setEditContent] = useState("");
    const [contextMenu, setContextMenu] = useState(null);
    const messagesEndRef = useRef(null);
    const inputRef = useRef(null);

    useEffect(() => {
        loadRequests();
    }, []);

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
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages]);

    useEffect(() => {
        const handleClick = () => setContextMenu(null);
        window.addEventListener("click", handleClick);
        return () => window.removeEventListener("click", handleClick);
    }, []);

    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

    const handleLogout = async () => {
        await logout();
        navigate("/");
    };

    const filteredChats = chats.filter((chat) => {
        if (activeFilter === "unread" && !(chat.unread_count > 0)) {
            return false;
        }
        if (search.trim()) {
            return chat.partner_name?.toLowerCase().includes(search.toLowerCase());
        }
        return true;
    });

    const handleChatClick = (chat) => {
        switchChat(chat);
        setInput("");
        setEditingId(null);
        setContextMenu(null);
    };

    const handleSend = (e) => {
        e.preventDefault();
        if (!input.trim() || !activeChat) return;
        sendMessage(activeChat.id, input);
        setInput("");
        inputRef.current?.focus();
    };

    const handleContextMenu = (e, msg) => {
        if (msg.sender_id !== user?.id) return;
        e.preventDefault();
        setContextMenu({ x: e.clientX, y: e.clientY, messageId: msg.id, content: msg.content });
    };

    const handleEdit = () => {
        if (!contextMenu) return;
        setEditingId(contextMenu.messageId);
        setEditContent(contextMenu.content);
        setContextMenu(null);
    };

    const handleEditSubmit = (e) => {
        e.preventDefault();
        if (!editContent.trim()) return;
        editMessage(editingId, editContent);
        setEditingId(null);
        setEditContent("");
    };

    const handleDelete = () => {
        if (!contextMenu) return;
        deleteMessage(contextMenu.messageId);
        setContextMenu(null);
    };

    const parseUTC = (dateStr) => {
        if (!dateStr) return new Date();
        const s = String(dateStr);
        if (!s.endsWith("Z") && !s.includes("+") && !/\d{2}:\d{2}$/.test(s.slice(-6))) {
            return new Date(s + "Z");
        }
        return new Date(s);
    };

    const formatTime = (dateStr) => {
        const date = parseUTC(dateStr);
        return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    };

    const handleBackToSidebar = () => {
        switchChat(null);
    };

    const handleStartCall = () => {
        if (!activeChat) return;
        startCall(activeChat.id);
        navigate(`/call/${activeChat.id}`, {
            state: { partnerName: activeChat.partner_name, partnerAvatar: activeChat.partner_avatar },
        });
    };

    const handleAcceptCall = () => {
        acceptCall();
        const cId = incomingCall.chatId;
        navigate(`/call/${cId}`, {
            state: {
                partnerName: incomingCall.callerName || activeChat?.partner_name,
                partnerAvatar: incomingCall.callerAvatar || activeChat?.partner_avatar,
            },
        });
    };

    const handleRejectCall = () => {
        rejectCall();
    };

    return (
        <div className="h-screen w-full flex flex-col bg-light-surface text-light-on-surface font-body antialiased overflow-hidden">
            {/* Full-bleed Split Shell */}
            <div className="flex-1 grid grid-cols-1 md:grid-cols-12 min-h-0 bg-light-surface-container-lowest">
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
                                    <span className="font-title text-title-md">{getInitial(user?.username)}</span>
                                )}
                                {(socketConnected || isUserOnline(user?.id)) && (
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
                                <span className="font-title text-title-md">{getInitial(user?.username)}</span>
                            )}
                            {(socketConnected || isUserOnline(user?.id)) && (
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

                        <div className="flex items-center gap-gutter-xs">
                            {[
                                { id: "all", label: "All" },
                                { id: "unread", label: "Unread" },
                                { id: "groups", label: "Groups" },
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

                    {/* Chats List */}
                    <nav aria-label="Chats" className="flex-1 overflow-y-auto pb-20 md:pb-0">
                        {filteredChats.length === 0 ? (
                            <div className="p-gutter-xl text-center flex flex-col items-center gap-gutter-sm text-light-on-surface-variant">
                                <span className="material-symbols-outlined text-[32px] opacity-60" aria-hidden="true">chat_bubble_outline</span>
                                <p className="font-body text-body-md">No conversations yet</p>
                            </div>
                        ) : (
                            <ul className="divide-y divide-light-surface-container">
                                {filteredChats.map((chat) => {
                                    const isActive = activeChat?.id === chat.id;
                                    const partnerOnline = isUserOnline(chat.partner_id);
                                    return (
                                        <li key={chat.id}>
                                            <button
                                                type="button"
                                                onClick={() => handleChatClick(chat)}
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
                                                        {chat.last_message_time && (
                                                            <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums shrink-0">
                                                                {formatTime(chat.last_message_time)}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-1 mt-0.5">
                                                        {chat.last_message && (
                                                            <span className="material-symbols-outlined text-[16px] text-read-blue shrink-0" aria-hidden="true">done_all</span>
                                                        )}
                                                        <p className="font-body text-body-md text-light-on-surface-variant truncate">
                                                            {chat.last_message || "Tap to start chatting"}
                                                        </p>
                                                    </div>
                                                </div>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </nav>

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
                    <main className="md:col-span-8 lg:col-span-8 flex flex-col min-h-0 overflow-hidden bg-whatsapp-sand">
                        {/* Conversation Header */}
                        <div className="px-gutter-sm md:px-gutter-lg py-gutter-sm bg-light-primary-container text-light-on-primary md:bg-light-surface-container-low md:text-light-on-surface md:border-b md:border-light-outline-variant/50 flex items-center justify-between gap-gutter-sm shadow-sm md:shadow-none shrink-0">
                            <div className="flex items-center gap-gutter-xs md:gap-gutter-md min-w-0">
                                <button
                                    type="button"
                                    aria-label="Back to chats"
                                    onClick={handleBackToSidebar}
                                    className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-full hover:bg-light-on-primary/10 shrink-0 cursor-pointer"
                                >
                                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>
                                </button>
                                <div className="relative w-9 h-9 md:w-10 md:h-10 rounded-full bg-light-surface-container-lowest md:bg-light-primary-container text-light-primary md:text-light-on-primary flex items-center justify-center shrink-0">
                                    <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                                        {activeChat.partner_avatar ? (
                                            <img src={activeChat.partner_avatar} alt={activeChat.partner_name} className="w-full h-full object-cover" />
                                        ) : (
                                            <span className="font-title text-title-md">{getInitial(activeChat.partner_name)}</span>
                                        )}
                                    </div>
                                    {isUserOnline(activeChat.partner_id) && (
                                        <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-whatsapp-bright ring-2 ring-light-primary-container md:ring-light-surface-container-low" aria-hidden="true" />
                                    )}
                                </div>
                                <div className="flex flex-col min-w-0 pl-1 md:pl-0">
                                    <h1 className="font-title text-title-md md:text-title-lg truncate">{activeChat.partner_name}</h1>
                                    <span
                                        className={`font-label text-label-sm ${
                                            isUserOnline(activeChat.partner_id)
                                                ? "text-light-on-primary-container md:text-online"
                                                : "text-light-on-primary/70 md:text-light-on-surface-variant"
                                        }`}
                                    >
                                        {isUserOnline(activeChat.partner_id) ? "online" : "offline"}
                                    </span>
                                </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                                <button
                                    type="button"
                                    aria-label="Video call"
                                    title="Video call"
                                    onClick={handleStartCall}
                                    disabled={callStatus !== "idle"}
                                    className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-full hover:bg-light-on-primary/10 md:text-light-on-surface-variant md:hover:bg-light-surface-container-high transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">videocam</span>
                                </button>
                            </div>
                        </div>

                        {/* WhatsApp Sand Message Area */}
                        <div className="flex-1 p-gutter-md md:p-gutter-xl flex flex-col gap-gutter-sm overflow-y-auto">
                            <div className="flex justify-center my-gutter-xs">
                                <span className="font-label text-label-sm px-3 py-1 rounded-md bg-light-surface-container-lowest/90 text-light-on-surface-variant shadow-sm uppercase tracking-wide">
                                    Today
                                </span>
                            </div>

                            {loadingMessages ? (
                                <div className="flex-1 flex items-center justify-center">
                                    <div className="w-8 h-8 rounded-full border-3 border-light-outline-variant border-t-light-primary animate-spin" />
                                </div>
                            ) : messages.length === 0 ? (
                                <div className="flex-1 flex items-center justify-center">
                                    <span className="font-body text-body-md px-4 py-2 rounded-full bg-light-surface-container-lowest/85 text-light-on-surface-variant shadow-sm">
                                        No messages yet — say hello!
                                    </span>
                                </div>
                            ) : (
                                messages.map((msg) => {
                                    const isOwn = msg.sender_id === user?.id;
                                    return (
                                        <div
                                            key={msg.id}
                                            className={`flex flex-col ${isOwn ? "items-end self-end" : "items-start self-start"} max-w-[85%] md:max-w-lg min-w-0`}
                                        >
                                            <div
                                                onContextMenu={(e) => handleContextMenu(e, msg)}
                                                className={`px-gutter-md py-gutter-sm rounded-lg shadow-sm flex items-end gap-gutter-sm ${
                                                    isOwn
                                                        ? "rounded-tr-none bg-whatsapp-mint text-on-whatsapp-mint"
                                                        : "rounded-tl-none bg-light-surface-container-lowest text-light-on-surface"
                                                }`}
                                            >
                                                {editingId === msg.id ? (
                                                    <form onSubmit={handleEditSubmit} className="flex items-center gap-gutter-xs">
                                                        <input
                                                            className="px-2 py-1 rounded bg-light-surface-container-lowest text-light-on-surface border border-light-primary focus:outline-none font-body text-body-md"
                                                            value={editContent}
                                                            onChange={(e) => setEditContent(e.target.value)}
                                                            autoFocus
                                                        />
                                                        <button
                                                            type="submit"
                                                            className="px-2 py-1 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm cursor-pointer"
                                                        >
                                                            Save
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setEditingId(null)}
                                                            className="px-2 py-1 rounded-full bg-light-surface-container text-light-on-surface-variant font-label text-label-sm cursor-pointer"
                                                        >
                                                            Cancel
                                                        </button>
                                                    </form>
                                                ) : (
                                                    <p className="font-body text-body-md md:text-body-lg break-words">{msg.content}</p>
                                                )}
                                                <span className="inline-flex items-center gap-1 shrink-0">
                                                    <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums">
                                                        {formatTime(msg.created_at)}
                                                    </span>
                                                    {isOwn && (
                                                        <span className="material-symbols-outlined text-[15px] text-read-blue" aria-label="Read">
                                                            done_all
                                                        </span>
                                                    )}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                            <div ref={messagesEndRef} />
                        </div>

                        {/* Bottom Message Composer */}
                        <form
                            onSubmit={handleSend}
                            className="p-gutter-sm md:px-gutter-md md:py-gutter-sm md:bg-light-surface-container-low md:border-t md:border-light-outline-variant/50 flex items-center gap-gutter-xs md:gap-gutter-sm shrink-0"
                        >
                            <div className="flex-1 min-w-0 flex items-center gap-1 px-gutter-sm md:px-gutter-md py-1 md:py-1.5 rounded-full bg-light-surface-container-lowest shadow-sm md:shadow-none md:border md:border-light-outline-variant/40">
                                <label className="flex-1 min-w-0">
                                    <span className="sr-only">Type a message</span>
                                    <input
                                        ref={inputRef}
                                        type="text"
                                        placeholder="Type a message"
                                        value={input}
                                        onChange={(e) => setInput(e.target.value)}
                                        className="w-full py-1 px-1 bg-transparent text-light-on-surface placeholder:text-light-on-surface-variant/70 border-0 focus:ring-0 focus:outline-none font-body text-body-md"
                                    />
                                </label>
                            </div>
                            <button
                                type="submit"
                                aria-label="Send message"
                                className="inline-flex items-center justify-center w-11 h-11 md:w-10 md:h-10 rounded-full bg-light-primary text-light-on-primary shadow-md md:shadow-sm hover:bg-light-primary-container transition-colors shrink-0 cursor-pointer"
                            >
                                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">send</span>
                            </button>
                        </form>

                        {/* Context Menu */}
                        {contextMenu && (
                            <div
                                className="fixed z-50 min-w-32 rounded-md bg-light-surface-container-lowest border border-light-outline-variant shadow-lg overflow-hidden py-1"
                                style={{ top: contextMenu.y, left: contextMenu.x }}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <button
                                    type="button"
                                    onClick={handleEdit}
                                    className="w-full text-left px-gutter-md py-gutter-sm font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm cursor-pointer"
                                >
                                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">edit</span>
                                    <span>Edit</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={handleDelete}
                                    className="w-full text-left px-gutter-md py-gutter-sm font-label text-label-md text-light-error hover:bg-light-error-container/40 flex items-center gap-gutter-sm cursor-pointer"
                                >
                                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">delete</span>
                                    <span>Delete</span>
                                </button>
                            </div>
                        )}
                    </main>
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
                        <div className="incoming-call-label">Incoming Video Call</div>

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
                        <div className="incoming-call-subtitle">wants to video chat with you</div>

                        <div className="incoming-call-actions">
                            <button
                                type="button"
                                className="incoming-action-btn incoming-action-reject"
                                onClick={handleRejectCall}
                                aria-label="Decline call"
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">call_end</span>
                            </button>
                            <button
                                type="button"
                                className="incoming-action-btn incoming-action-accept"
                                onClick={handleAcceptCall}
                                aria-label="Accept call"
                            >
                                <span className="material-symbols-outlined text-[24px]" aria-hidden="true">videocam</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
