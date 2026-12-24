import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useChat } from "../context/ChatContext";
import { useNotifications } from "../context/NotificationContext";
import { useVideoCall } from "../context/useVideoCall";
import { NOTIFICATION_SOUNDS, playNotificationSound } from "../utils/notificationSound";
import { api } from "../services/api";
import { isNativeAndroid } from "../services/nativeCallKit";
import { useEnsureHomeBackEntry, useHistoryBackOverlay, navigateBackOrHome } from "../hooks/useMobileBack";
import MediaManagerModal from "../components/MediaManagerModal";
import ApkDownloadButton from "../components/ApkDownloadButton";

const MAX_AVATAR_BYTES = 10 * 1024 * 1024; // 10 MB

export default function ProfilePage() {
    const navigate = useNavigate();
    useEnsureHomeBackEntry();
    const [searchParams] = useSearchParams();
    const { user, updateUser } = useAuth();
    const { socketConnected, isUserOnline } = useChat();
    const {
        preferences,
        pushSupported,
        pushPermission,
        pushSubscribed,
        nativePushPermission,
        openNativeNotificationSettings,
        updatePreferences,
        enablePushNotifications,
        disablePushNotifications,
    } = useNotifications();
    const {
        fcmRegistered,
        fullScreenIntentAllowed,
        refreshFullScreenIntent,
        openFullScreenSettings,
    } = useVideoCall();
    const onNativeAndroid = isNativeAndroid();

    const [editMode, setEditMode] = useState(() => searchParams.get("tab") || null);
    const [displayName, setDisplayName] = useState(user?.display_name || "");
    const [bio, setBio] = useState(user?.bio || "");
    const [phone, setPhone] = useState(user?.phone || "");
    const [newUsername, setNewUsername] = useState(user?.username || "");
    const [showOnlineStatus, setShowOnlineStatus] = useState(user?.show_online_status !== false);
    const [showLastSeen, setShowLastSeen] = useState(user?.show_last_seen !== false);
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [avatarFile, setAvatarFile] = useState(null);
    const [avatarPreview, setAvatarPreview] = useState(null);
    const [error, setError] = useState("");
    const [storageFullError, setStorageFullError] = useState(false);
    const [mediaModalOpen, setMediaModalOpen] = useState(false);
    const [success, setSuccess] = useState("");
    useHistoryBackOverlay(mediaModalOpen, () => setMediaModalOpen(false));
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (user) {
            setDisplayName(user.display_name || "");
            setBio(user.bio || "");
            setPhone(user.phone || "");
            setNewUsername(user.username || "");
            setShowOnlineStatus(user.show_online_status !== false);
            setShowLastSeen(user.show_last_seen !== false);
        }
    }, [user]);

    const isConnected = socketConnected || isUserOnline(user?.id);
    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

    const handleSavePersonalInfo = async (e) => {
        e.preventDefault();
        setError("");
        setSuccess("");
        setLoading(true);
        try {
            const res = await api.patch("/users/profile", {
                display_name: displayName,
                bio,
                phone,
            });
            updateUser(res.data);
            setSuccess("Personal information updated!");
            setEditMode(null);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleChangeUsername = async (e) => {
        e.preventDefault();
        setError("");
        setSuccess("");
        setLoading(true);
        try {
            const res = await api.patch("/users/change-username", { username: newUsername });
            updateUser(res.data);
            setSuccess("Username updated!");
            setEditMode(null);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleChangeAvatar = async (e) => {
        e.preventDefault();
        if (!avatarFile) return;
        if (avatarFile.size > MAX_AVATAR_BYTES) {
            setError("Profile image must be 10 MB or less.");
            return;
        }
        setError("");
        setStorageFullError(false);
        setSuccess("");
        setLoading(true);
        try {
            const formData = new FormData();
            formData.append("avatar", avatarFile);
            const res = await api.patch("/users/change-avatar", formData);
            updateUser(res.data);
            setSuccess("Profile picture updated!");
            setEditMode(null);
            setAvatarFile(null);
            setAvatarPreview(null);
        } catch (err) {
            const isFull =
                err.status === 507 ||
                err.errors?.some((item) => item?.code === "STORAGE_FULL") ||
                /storage is full|quota|credit/i.test(err.message || "");
            setStorageFullError(isFull);
            setError(
                isFull
                    ? "Cloud storage is full. Please delete some previous photos, videos, or files first, then try again."
                    : err.message
            );
        } finally {
            setLoading(false);
        }
    };

    const handleRemoveAvatar = async () => {
        setError("");
        setStorageFullError(false);
        setSuccess("");
        setLoading(true);
        try {
            const res = await api.delete("/users/change-avatar");
            updateUser(res.data);
            setAvatarFile(null);
            setAvatarPreview(null);
            setSuccess("Profile picture removed from cloud storage.");
        } catch (err) {
            setError(err.message || "Failed to remove profile picture");
        } finally {
            setLoading(false);
        }
    };

    const handlePrivacyToggle = async (field, value) => {
        setError("");
        setSuccess("");
        const prevOnline = showOnlineStatus;
        const prevLastSeen = showLastSeen;

        if (field === "show_online_status") setShowOnlineStatus(value);
        if (field === "show_last_seen") setShowLastSeen(value);

        setLoading(true);
        try {
            const res = await api.patch("/users/privacy", { [field]: value });
            updateUser(res.data);
            setSuccess("Privacy settings updated!");
        } catch (err) {
            setShowOnlineStatus(prevOnline);
            setShowLastSeen(prevLastSeen);
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleChangePassword = async (e) => {
        e.preventDefault();
        setError("");
        setSuccess("");
        setLoading(true);
        try {
            await api.patch("/users/change-password", { currentPassword, newPassword });
            setSuccess("Password changed!");
            setEditMode(null);
            setCurrentPassword("");
            setNewPassword("");
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleAvatarSelect = (e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        if (file.size > MAX_AVATAR_BYTES) {
            setError("Profile image must be 10 MB or less.");
            setAvatarFile(null);
            setAvatarPreview(null);
            return;
        }
        setError("");
        setStorageFullError(false);
        setAvatarFile(file);
        setAvatarPreview(URL.createObjectURL(file));
    };

    const statusBadge = !isConnected
        ? { text: "Offline", cls: "bg-light-surface-container text-light-on-surface-variant" }
        : showOnlineStatus
          ? { text: "Online", cls: "bg-online-soft text-online" }
          : { text: "Hidden", cls: "bg-light-surface-container text-light-on-surface-variant" };

    const tabs = [
        { id: "info", label: "Info" },
        { id: "username", label: "Username" },
        { id: "avatar", label: "Avatar" },
        { id: "privacy", label: "Privacy" },
        { id: "notifications", label: "Alerts" },
        { id: "password", label: "Password" },
    ];

    return (
        <div className="h-full bg-light-surface text-light-on-surface font-body antialiased flex flex-col overflow-y-auto">
            {/* Chattly Teal Header */}
            <header className="w-full bg-light-primary-container text-light-on-primary px-gutter-md md:px-gutter-lg py-gutter-sm flex items-center justify-between gap-gutter-md shadow-sm shrink-0">
                <div className="flex items-center gap-gutter-sm md:gap-gutter-md">
                    <button
                        type="button"
                        aria-label="Back to chats"
                        onClick={() => navigateBackOrHome(navigate)}
                        className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-full hover:bg-light-on-primary/10 transition-colors cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>
                    </button>
                    <h1 className="font-headline text-headline-md">Profile</h1>
                </div>
                <span className={`font-label text-label-sm px-2.5 py-0.5 md:py-1 rounded-full ${statusBadge.cls}`}>
                    {statusBadge.text}
                </span>
            </header>

            {/* Main Profile Area */}
            <main className="flex-1 bg-light-surface flex flex-col items-center md:justify-center p-page-margin md:p-gutter-xl pt-gutter-lg gap-gutter-lg">
                <div className="w-full max-w-lg flex flex-col gap-gutter-lg">
                    {error && (
                        <div className="px-gutter-md py-gutter-sm rounded-md bg-light-error-container text-light-on-error-container font-body text-body-md flex flex-col gap-2">
                            <div className="flex items-center gap-gutter-sm">
                                <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">error</span>
                                <span>{error}</span>
                            </div>
                            {storageFullError && (
                                <div className="flex justify-end">
                                    <button
                                        type="button"
                                        onClick={() => setMediaModalOpen(true)}
                                        className="px-3 py-1.5 rounded-full bg-light-on-error-container text-white font-label text-label-sm cursor-pointer"
                                    >
                                        Delete Previous Photos / Files
                                    </button>
                                </div>
                            )}
                        </div>
                    )}
                    {success && (
                        <div className="px-gutter-md py-gutter-sm rounded-md bg-accent-soft text-light-primary font-body text-body-md flex items-center gap-gutter-sm">
                            <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">check_circle</span>
                            <span>{success}</span>
                        </div>
                    )}

                    {/* Identity Card */}
                    <section className="rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/60 shadow-sm p-gutter-lg md:p-gutter-xl flex flex-col items-center gap-gutter-md text-center">
                        <button
                            type="button"
                            aria-label="Upload profile picture"
                            onClick={() => { setEditMode("avatar"); setError(""); setSuccess(""); }}
                            className="relative inline-flex items-center justify-center w-24 h-24 rounded-full bg-light-primary-container text-light-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-opacity cursor-pointer"
                        >
                            {user?.avatar ? (
                                <img src={user.avatar} alt={user.display_name || user.username} className="w-full h-full object-cover rounded-full" />
                            ) : (
                                <span className="font-display text-display-lg-mobile md:text-display-lg">
                                    {getInitial(user?.display_name || user?.username)}
                                </span>
                            )}
                            <span
                                className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-light-primary text-light-on-primary flex items-center justify-center border-2 border-light-surface-container-lowest shadow-sm"
                                aria-hidden="true"
                            >
                                <span className="material-symbols-outlined text-[16px]">photo_camera</span>
                            </span>
                        </button>

                        <div className="flex flex-col gap-gutter-xs">
                            <h2 className="font-headline text-headline-md text-light-on-surface">
                                {user?.display_name || user?.username}
                            </h2>
                            <p className="font-mono text-mono-sm text-light-on-surface-variant">
                                @{user?.username} · {user?.email}
                            </p>
                            {user?.bio && (
                                <p className="font-body text-body-md text-light-on-surface mt-1 max-w-sm">
                                    {user.bio}
                                </p>
                            )}
                            {user?.phone && (
                                <p className="font-mono text-mono-sm text-light-on-surface-variant flex items-center justify-center gap-1 mt-0.5">
                                    <span className="material-symbols-outlined text-[14px]" aria-hidden="true">call</span>
                                    <span>{user.phone}</span>
                                </p>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-gutter-xs text-label-sm font-label">
                            <span className={`px-2.5 py-1 rounded-full ${showOnlineStatus ? "bg-accent-soft text-light-primary" : "bg-light-surface-container text-light-on-surface-variant"}`}>
                                Online status: {showOnlineStatus ? "Visible" : "Hidden"}
                            </span>
                            <span className={`px-2.5 py-1 rounded-full ${showLastSeen ? "bg-accent-soft text-light-primary" : "bg-light-surface-container text-light-on-surface-variant"}`}>
                                Last seen: {showLastSeen ? "Visible" : "Hidden"}
                            </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
                            <button
                                type="button"
                                onClick={() => {
                                    setEditMode(editMode ? null : "info");
                                    setError("");
                                    setSuccess("");
                                }}
                                className={`inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-gutter-sm min-h-10 rounded-full transition-colors cursor-pointer ${
                                    editMode
                                        ? "bg-light-surface-container-low text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-high"
                                        : "bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container"
                                }`}
                            >
                                <span className="font-label text-label-lg">{editMode ? "Cancel Edit" : "Edit Profile"}</span>
                            </button>

                            <ApkDownloadButton variant="pill" />
                        </div>
                    </section>

                    {/* Tabbed Settings Editor */}
                    {editMode && (
                        <section className="w-full flex flex-col gap-gutter-md">
                            <div
                                role="tablist"
                                aria-label="Profile settings sections"
                                className="flex flex-wrap items-center justify-between gap-gutter-xs p-gutter-xs rounded-lg md:rounded-full bg-light-surface-container-lowest border border-light-outline-variant/60 shadow-sm"
                            >
                                {tabs.map((tab) => {
                                    const isSelected = editMode === tab.id;
                                    return (
                                        <button
                                            key={tab.id}
                                            type="button"
                                            role="tab"
                                            aria-selected={isSelected}
                                            onClick={() => { setEditMode(tab.id); setError(""); setSuccess(""); }}
                                            className={`flex-1 min-w-fit px-gutter-sm py-gutter-sm rounded-full transition-colors cursor-pointer ${
                                                isSelected
                                                    ? "bg-light-primary text-light-on-primary"
                                                    : "text-light-on-surface-variant hover:bg-light-surface-container-low"
                                            }`}
                                        >
                                            <span className="font-label text-label-md">{tab.label}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="p-gutter-md md:p-gutter-lg rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/60 shadow-sm flex flex-col gap-gutter-md">
                                {editMode === "info" && (
                                    <form onSubmit={handleSavePersonalInfo} className="flex flex-col gap-gutter-md">
                                        <label className="flex flex-col gap-gutter-xs w-full">
                                            <span className="font-label text-label-md text-light-on-surface-variant">Display Name</span>
                                            <input
                                                type="text"
                                                placeholder="Enter your display name"
                                                maxLength={100}
                                                value={displayName}
                                                onChange={(e) => setDisplayName(e.target.value)}
                                                className="w-full px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/60 border border-light-outline-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                                            />
                                        </label>

                                        <label className="flex flex-col gap-gutter-xs w-full">
                                            <span className="font-label text-label-md text-light-on-surface-variant">About / Bio</span>
                                            <textarea
                                                rows={3}
                                                maxLength={300}
                                                placeholder="Tell people a bit about yourself..."
                                                value={bio}
                                                onChange={(e) => setBio(e.target.value)}
                                                className="w-full px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/60 border border-light-outline-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors resize-none"
                                            />
                                        </label>

                                        <label className="flex flex-col gap-gutter-xs w-full">
                                            <span className="font-label text-label-md text-light-on-surface-variant">Phone Number</span>
                                            <input
                                                type="tel"
                                                maxLength={30}
                                                placeholder="+91 98765 43210"
                                                value={phone}
                                                onChange={(e) => setPhone(e.target.value)}
                                                className="w-full px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/60 border border-light-outline-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                                            />
                                        </label>

                                        <button
                                            type="submit"
                                            disabled={loading}
                                            className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-10 rounded-full bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container transition-colors disabled:opacity-60 cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">check</span>
                                            <span className="font-label text-label-lg">{loading ? "Saving..." : "Save Personal Info"}</span>
                                        </button>
                                    </form>
                                )}

                                {editMode === "username" && (
                                    <form onSubmit={handleChangeUsername} className="flex flex-col gap-gutter-md">
                                        <label className="flex flex-col gap-gutter-xs w-full">
                                            <span className="font-label text-label-md text-light-on-surface-variant">New Username</span>
                                            <input
                                                type="text"
                                                placeholder="Enter your username"
                                                value={newUsername}
                                                onChange={(e) => setNewUsername(e.target.value)}
                                                required
                                                className="w-full px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/60 border border-light-outline-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                                            />
                                        </label>

                                        <button
                                            type="submit"
                                            disabled={loading}
                                            className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-10 rounded-full bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container transition-colors disabled:opacity-60 cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">check</span>
                                            <span className="font-label text-label-lg">{loading ? "Saving..." : "Save Username"}</span>
                                        </button>
                                    </form>
                                )}

                                {editMode === "avatar" && (
                                    <form onSubmit={handleChangeAvatar} className="flex flex-col gap-gutter-md">
                                        <div className="flex flex-wrap items-center gap-gutter-md">
                                            <div className="w-16 h-16 rounded-full bg-light-primary-container text-light-on-primary flex items-center justify-center overflow-hidden shrink-0">
                                                {avatarPreview ? (
                                                    <img src={avatarPreview} alt="Preview" className="w-full h-full object-cover" />
                                                ) : user?.avatar ? (
                                                    <img src={user.avatar} alt={user.username} className="w-full h-full object-cover" />
                                                ) : (
                                                    <span className="font-display text-headline-md">{getInitial(user?.display_name || user?.username)}</span>
                                                )}
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <label className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-full bg-light-surface-container-low text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-high font-label text-label-md cursor-pointer transition-colors">
                                                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">upload</span>
                                                    <span>Choose Photo</span>
                                                    <input type="file" accept="image/*" onChange={handleAvatarSelect} hidden />
                                                </label>
                                                {user?.avatar && (
                                                    <button
                                                        type="button"
                                                        disabled={loading}
                                                        onClick={handleRemoveAvatar}
                                                        className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-full bg-light-error-container text-light-on-error-container font-label text-label-md hover:opacity-90 disabled:opacity-50 cursor-pointer"
                                                    >
                                                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">delete</span>
                                                        <span>Remove Photo</span>
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        <div className="flex items-center justify-between text-label-sm font-label text-light-on-surface-variant">
                                            <span>Max photo size: 10 MB (JPG, PNG, WEBP)</span>
                                            <button
                                                type="button"
                                                onClick={() => setMediaModalOpen(true)}
                                                className="text-light-primary hover:underline cursor-pointer"
                                            >
                                                Manage uploaded media
                                            </button>
                                        </div>

                                        <button
                                            type="submit"
                                            disabled={loading || !avatarFile}
                                            className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-10 rounded-full bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container transition-colors disabled:opacity-50 cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">check</span>
                                            <span className="font-label text-label-lg">{loading ? "Uploading..." : "Save Profile Picture"}</span>
                                        </button>
                                    </form>
                                )}

                                {editMode === "privacy" && (
                                    <div className="flex flex-col gap-gutter-md">
                                        <div className="flex items-center justify-between gap-gutter-md py-gutter-xs">
                                            <div className="flex flex-col">
                                                <span className="font-title text-title-md text-light-on-surface">Online / Offline Visibility</span>
                                                <span className="font-body text-body-md text-light-on-surface-variant">
                                                    Allow contacts to see when you are online
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                role="switch"
                                                aria-checked={showOnlineStatus}
                                                disabled={loading}
                                                onClick={() => handlePrivacyToggle("show_online_status", !showOnlineStatus)}
                                                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-60 ${
                                                    showOnlineStatus ? "bg-light-primary" : "bg-light-outline-variant"
                                                }`}
                                            >
                                                <span
                                                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                                                        showOnlineStatus ? "translate-x-6" : "translate-x-1"
                                                    }`}
                                                />
                                            </button>
                                        </div>

                                        <div className="border-t border-light-outline-variant/40 pt-gutter-md flex items-center justify-between gap-gutter-md">
                                            <div className="flex flex-col">
                                                <span className="font-title text-title-md text-light-on-surface">Last-Seen Visibility</span>
                                                <span className="font-body text-body-md text-light-on-surface-variant">
                                                    Allow contacts to see your last seen time when offline
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                role="switch"
                                                aria-checked={showLastSeen}
                                                disabled={loading}
                                                onClick={() => handlePrivacyToggle("show_last_seen", !showLastSeen)}
                                                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-60 ${
                                                    showLastSeen ? "bg-light-primary" : "bg-light-outline-variant"
                                                }`}
                                            >
                                                <span
                                                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                                                        showLastSeen ? "translate-x-6" : "translate-x-1"
                                                    }`}
                                                />
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {editMode === "notifications" && (
                                    <div className="flex flex-col gap-gutter-md">
                                        {onNativeAndroid ? (
                                            <div className="flex flex-col gap-3">
                                                {/* Master toggle for background message & lock-screen notifications */}
                                                <div className="flex items-center justify-between gap-gutter-md py-gutter-xs">
                                                    <div className="flex flex-col">
                                                        <span className="font-title text-title-md text-light-on-surface">
                                                            Notification Bar &amp; Lock Screen
                                                        </span>
                                                        <span className="font-body text-body-md text-light-on-surface-variant">
                                                            Show message notifications even when app is closed (OS permission: {nativePushPermission})
                                                        </span>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        role="switch"
                                                        aria-checked={preferences.push_enabled !== false}
                                                        disabled={loading}
                                                        onClick={async () => {
                                                            setError("");
                                                            setSuccess("");
                                                            const next = preferences.push_enabled === false;
                                                            try {
                                                                await updatePreferences({ push_enabled: next });
                                                                setSuccess(
                                                                    next
                                                                        ? "Mobile notifications enabled!"
                                                                        : "Mobile message notifications paused"
                                                                );
                                                            } catch (err) {
                                                                setError(err.message);
                                                            }
                                                        }}
                                                        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                                                            preferences.push_enabled !== false
                                                                ? "bg-light-primary"
                                                                : "bg-light-outline-variant"
                                                        }`}
                                                    >
                                                        <span
                                                            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                                                                preferences.push_enabled !== false
                                                                    ? "translate-x-6"
                                                                    : "translate-x-1"
                                                            }`}
                                                        />
                                                    </button>
                                                </div>

                                                {/* Native Android system channel customization */}
                                                <div className="p-3 rounded-lg bg-light-surface-container-low border border-light-outline-variant/60 flex flex-col gap-2">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="font-title text-title-md text-light-on-surface">
                                                            Android Lock Screen &amp; Call Controls
                                                        </span>
                                                        <span
                                                            className={`px-2.5 py-0.5 rounded-full font-label text-label-sm ${
                                                                fcmRegistered
                                                                    ? "bg-accent-soft text-light-primary"
                                                                    : "bg-light-surface-container text-light-on-surface-variant"
                                                            }`}
                                                        >
                                                            {fcmRegistered ? "Connected" : "Connecting..."}
                                                        </span>
                                                    </div>
                                                    <p className="font-body text-body-md text-light-on-surface-variant">
                                                        {fullScreenIntentAllowed
                                                            ? "Customize banner pop-up, lock-screen content, vibration, or ringtone directly in Android Settings."
                                                            : "Android 14+ full-screen call permission is off. Enable it for locked-screen ringing."}
                                                    </p>
                                                    <div className="flex flex-wrap gap-2 pt-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => openNativeNotificationSettings("chattly_messages")}
                                                            className="px-3 py-1.5 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm cursor-pointer"
                                                        >
                                                            Customize Bar &amp; Lock Screen
                                                        </button>
                                                        {!fullScreenIntentAllowed && (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => openFullScreenSettings()}
                                                                    className="px-3 py-1.5 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm cursor-pointer"
                                                                >
                                                                    Allow Full-Screen Calls
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => refreshFullScreenIntent()}
                                                                    className="px-3 py-1.5 rounded-full bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface font-label text-label-sm cursor-pointer"
                                                                >
                                                                    Re-check
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        ) : (
                                            /* Web Push when app is closed (FR-120) */
                                            <div className="flex items-center justify-between gap-gutter-md py-gutter-xs">
                                                <div className="flex flex-col">
                                                    <span className="font-title text-title-md text-light-on-surface">
                                                        Background Push Notifications
                                                    </span>
                                                    <span className="font-body text-body-md text-light-on-surface-variant">
                                                        {pushSupported
                                                            ? pushSubscribed
                                                                ? "Active even when Chattly is closed"
                                                                : `Permission: ${pushPermission}`
                                                            : "Not supported in this browser"}
                                                    </span>
                                                </div>
                                                <button
                                                    type="button"
                                                    role="switch"
                                                    aria-checked={Boolean(preferences.push_enabled && pushSubscribed)}
                                                    disabled={!pushSupported || loading}
                                                    onClick={async () => {
                                                        setError("");
                                                        setSuccess("");
                                                        setLoading(true);
                                                        try {
                                                            if (preferences.push_enabled && pushSubscribed) {
                                                                await disablePushNotifications();
                                                                setSuccess("Push notifications disabled");
                                                            } else {
                                                                await enablePushNotifications();
                                                                setSuccess("Push notifications enabled!");
                                                            }
                                                        } catch (err) {
                                                            setError(err.message);
                                                        } finally {
                                                            setLoading(false);
                                                        }
                                                    }}
                                                    className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                                                        preferences.push_enabled && pushSubscribed
                                                            ? "bg-light-primary"
                                                            : "bg-light-outline-variant"
                                                    }`}
                                                >
                                                    <span
                                                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                                                            preferences.push_enabled && pushSubscribed
                                                                ? "translate-x-6"
                                                                : "translate-x-1"
                                                        }`}
                                                    />
                                                </button>
                                            </div>
                                        )}

                                        {/* Customize notification sound (FR-118) */}
                                        <div className="border-t border-light-outline-variant/40 pt-gutter-md flex flex-col gap-gutter-xs">
                                            <span className="font-label text-label-md text-light-on-surface-variant">
                                                Notification Sound
                                            </span>
                                            <div className="flex items-center gap-gutter-sm">
                                                <select
                                                    value={preferences.sound || "chime"}
                                                    onChange={async (e) => {
                                                        const sound = e.target.value;
                                                        playNotificationSound(sound);
                                                        try {
                                                            await updatePreferences({ sound });
                                                            setSuccess("Notification sound updated!");
                                                        } catch (err) {
                                                            setError(err.message);
                                                        }
                                                    }}
                                                    className="flex-1 px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface border border-light-outline-variant focus:border-light-primary focus:outline-none font-body text-body-md"
                                                >
                                                    {NOTIFICATION_SOUNDS.map((s) => (
                                                        <option key={s.id} value={s.id}>
                                                            {s.label}
                                                        </option>
                                                    ))}
                                                </select>
                                                <button
                                                    type="button"
                                                    onClick={() => playNotificationSound(preferences.sound)}
                                                    className="inline-flex items-center gap-1 px-gutter-md py-gutter-sm rounded-full bg-light-surface-container-low border border-light-outline-variant text-light-on-surface font-label text-label-md hover:bg-light-surface-container-high cursor-pointer shrink-0"
                                                >
                                                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">volume_up</span>
                                                    <span>Test</span>
                                                </button>
                                            </div>
                                        </div>

                                        {/* Enable / disable notification types (FR-112..FR-116, FR-119) */}
                                        <div className="border-t border-light-outline-variant/40 pt-gutter-md flex flex-col gap-gutter-sm">
                                            {[
                                                { key: "new_messages", title: "New Messages", desc: "Notify on new 1-on-1 messages" },
                                                { key: "incoming_calls", title: "Incoming Calls", desc: "Ring & notify for voice/video calls" },
                                                { key: "missed_calls", title: "Missed Calls", desc: "Notify when a call goes unanswered" },
                                                { key: "group_messages", title: "Group Messages", desc: "Notify on group chat activity" },
                                                { key: "message_preview", title: "Message Preview", desc: "Show message text on notification bar & lock screen" },
                                            ].map((item) => {
                                                const checked = preferences[item.key] !== false;
                                                return (
                                                    <div key={item.key} className="flex items-center justify-between gap-gutter-md py-1">
                                                        <div className="flex flex-col">
                                                            <span className="font-title text-title-md text-light-on-surface">{item.title}</span>
                                                            <span className="font-body text-body-md text-light-on-surface-variant">{item.desc}</span>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            role="switch"
                                                            aria-checked={checked}
                                                            onClick={async () => {
                                                                setError("");
                                                                setSuccess("");
                                                                try {
                                                                    await updatePreferences({ [item.key]: !checked });
                                                                } catch (err) {
                                                                    setError(err.message);
                                                                }
                                                            }}
                                                            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                                                                checked ? "bg-light-primary" : "bg-light-outline-variant"
                                                            }`}
                                                        >
                                                            <span
                                                                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                                                                    checked ? "translate-x-6" : "translate-x-1"
                                                                }`}
                                                            />
                                                        </button>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {editMode === "password" && (
                                    <form onSubmit={handleChangePassword} className="flex flex-col gap-gutter-md">
                                        <label className="flex flex-col gap-gutter-xs w-full">
                                            <span className="font-label text-label-md text-light-on-surface-variant">Current Password</span>
                                            <input
                                                type="password"
                                                placeholder="Enter current password"
                                                value={currentPassword}
                                                onChange={(e) => setCurrentPassword(e.target.value)}
                                                required
                                                className="w-full px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/60 border border-light-outline-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                                            />
                                        </label>

                                        <label className="flex flex-col gap-gutter-xs w-full">
                                            <span className="font-label text-label-md text-light-on-surface-variant">New Password</span>
                                            <input
                                                type="password"
                                                placeholder="Enter new password (min 6 chars)"
                                                value={newPassword}
                                                onChange={(e) => setNewPassword(e.target.value)}
                                                required
                                                minLength={6}
                                                className="w-full px-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/60 border border-light-outline-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                                            />
                                        </label>

                                        <button
                                            type="submit"
                                            disabled={loading}
                                            className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-10 rounded-full bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container transition-colors disabled:opacity-60 cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">check</span>
                                            <span className="font-label text-label-lg">{loading ? "Changing..." : "Change Password"}</span>
                                        </button>
                                    </form>
                                )}
                            </div>
                        </section>
                    )}
                </div>
            </main>

            <MediaManagerModal
                open={mediaModalOpen}
                onClose={() => setMediaModalOpen(false)}
                storageFullPrompt={storageFullError}
                onDeleted={() => {
                    setStorageFullError(false);
                    setError("");
                    setSuccess("Media removed from cloud storage. You can try uploading again.");
                }}
            />
        </div>
    );
}
