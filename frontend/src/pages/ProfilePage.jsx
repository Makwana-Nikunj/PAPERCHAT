import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useChat } from "../context/ChatContext";
import { api } from "../services/api";

export default function ProfilePage() {
    const navigate = useNavigate();
    const { user, updateUser } = useAuth();
    const { socketConnected, isUserOnline } = useChat();
    const isOnline = socketConnected || isUserOnline(user?.id);

    const [editMode, setEditMode] = useState(null);
    const [newUsername, setNewUsername] = useState(user?.username || "");
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [avatarFile, setAvatarFile] = useState(null);
    const [avatarPreview, setAvatarPreview] = useState(null);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");
    const [loading, setLoading] = useState(false);

    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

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

    const handleChangeAvatar = async (e) => {
        e.preventDefault();
        if (!avatarFile) return;
        setError("");
        setSuccess("");
        setLoading(true);
        try {
            const formData = new FormData();
            formData.append("avatar", avatarFile);
            const res = await api.patch("/users/change-avatar", formData);
            updateUser(res.data);
            setSuccess("Avatar updated!");
            setEditMode(null);
            setAvatarFile(null);
            setAvatarPreview(null);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleAvatarSelect = (e) => {
        const file = e.target.files[0];
        if (file) {
            setAvatarFile(file);
            setAvatarPreview(URL.createObjectURL(file));
        }
    };

    return (
        <div className="min-h-screen bg-light-surface text-light-on-surface font-body antialiased flex flex-col overflow-y-auto">
            {/* Chattly Teal Header */}
            <header className="w-full bg-light-primary-container text-light-on-primary px-gutter-md md:px-gutter-lg py-gutter-sm flex items-center justify-between gap-gutter-md shadow-sm shrink-0">
                <div className="flex items-center gap-gutter-sm md:gap-gutter-md">
                    <button
                        type="button"
                        aria-label="Back to chats"
                        onClick={() => navigate("/home")}
                        className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-full hover:bg-light-on-primary/10 transition-colors cursor-pointer"
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>
                    </button>
                    <h1 className="font-headline text-headline-md">Profile</h1>
                </div>
                <span
                    className={`font-label text-label-sm px-2.5 py-0.5 md:py-1 rounded-full ${
                        isOnline
                            ? "bg-online-soft text-online"
                            : "bg-light-surface-container text-light-on-surface-variant"
                    }`}
                >
                    {isOnline ? "Online" : "Offline"}
                </span>
            </header>

            {/* Main Profile Area */}
            <main className="flex-1 bg-light-surface flex flex-col items-center md:justify-center p-page-margin md:p-gutter-xl pt-gutter-lg gap-gutter-lg">
                <div className="w-full max-w-md flex flex-col gap-gutter-lg">
                    {error && (
                        <div className="px-gutter-md py-gutter-sm rounded-md bg-light-error-container text-light-on-error-container font-body text-body-md flex items-center gap-gutter-sm">
                            <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">error</span>
                            <span>{error}</span>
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
                            aria-label="Edit avatar"
                            onClick={() => { setEditMode("avatar"); setError(""); setSuccess(""); }}
                            className="relative inline-flex items-center justify-center w-24 h-24 rounded-full bg-light-primary-container text-light-on-primary hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-opacity cursor-pointer"
                        >
                            {user?.avatar ? (
                                <img src={user.avatar} alt={user.username} className="w-full h-full object-cover rounded-full" />
                            ) : (
                                <span className="font-display text-display-lg-mobile md:text-display-lg">
                                    {getInitial(user?.username)}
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
                            <h2 className="font-headline text-headline-md text-light-on-surface">{user?.username}</h2>
                            <p className="font-mono text-mono-sm text-light-on-surface-variant">{user?.email}</p>
                        </div>

                        <button
                            type="button"
                            onClick={() => {
                                setEditMode(editMode ? null : "username");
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
                    </section>

                    {/* Tabbed Settings Editor */}
                    {editMode && (
                        <section className="w-full flex flex-col gap-gutter-md">
                            <div
                                role="tablist"
                                aria-label="Profile settings sections"
                                className="grid grid-cols-3 gap-gutter-xs p-gutter-xs rounded-full bg-light-surface-container-lowest border border-light-outline-variant/60 shadow-sm"
                            >
                                {[
                                    { id: "username", label: "Username" },
                                    { id: "avatar", label: "Avatar" },
                                    { id: "password", label: "Password" },
                                ].map((tab) => {
                                    const isSelected = editMode === tab.id;
                                    return (
                                        <button
                                            key={tab.id}
                                            type="button"
                                            role="tab"
                                            aria-selected={isSelected}
                                            onClick={() => { setEditMode(tab.id); setError(""); setSuccess(""); }}
                                            className={`min-w-0 px-gutter-sm py-gutter-sm rounded-full transition-colors cursor-pointer ${
                                                isSelected
                                                    ? "bg-light-primary text-light-on-primary"
                                                    : "text-light-on-surface-variant hover:bg-light-surface-container-low"
                                            }`}
                                        >
                                            <span className="font-label text-label-md md:text-label-lg">{tab.label}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="p-gutter-md md:p-gutter-lg rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/60 shadow-sm flex flex-col gap-gutter-md">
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
                                        <div className="flex items-center gap-gutter-md">
                                            <div className="w-16 h-16 rounded-full bg-light-primary-container text-light-on-primary flex items-center justify-center overflow-hidden shrink-0">
                                                {avatarPreview ? (
                                                    <img src={avatarPreview} alt="Preview" className="w-full h-full object-cover" />
                                                ) : user?.avatar ? (
                                                    <img src={user.avatar} alt={user.username} className="w-full h-full object-cover" />
                                                ) : (
                                                    <span className="font-display text-headline-md">{getInitial(user?.username)}</span>
                                                )}
                                            </div>
                                            <label className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-full bg-light-surface-container-low text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-high font-label text-label-md cursor-pointer transition-colors">
                                                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">upload</span>
                                                <span>Choose Photo</span>
                                                <input type="file" accept="image/*" onChange={handleAvatarSelect} hidden />
                                            </label>
                                        </div>

                                        <button
                                            type="submit"
                                            disabled={loading || !avatarFile}
                                            className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-10 rounded-full bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container transition-colors disabled:opacity-50 cursor-pointer"
                                        >
                                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">check</span>
                                            <span className="font-label text-label-lg">{loading ? "Uploading..." : "Save Avatar"}</span>
                                        </button>
                                    </form>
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
        </div>
    );
}
