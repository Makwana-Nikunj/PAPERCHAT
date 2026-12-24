import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import ApkDownloadButton from "../components/ApkDownloadButton";

export default function LoginPage() {
    const [isRegister, setIsRegister] = useState(false);
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [username, setUsername] = useState("");
    const [avatarFile, setAvatarFile] = useState(null);
    const [avatarPreview, setAvatarPreview] = useState(null);
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);

    const { login, register } = useAuth();
    const navigate = useNavigate();

    const handleAvatarChange = (e) => {
        const file = e.target.files[0];
        if (file) {
            setAvatarFile(file);
            setAvatarPreview(URL.createObjectURL(file));
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError("");
        setLoading(true);
        try {
            if (isRegister) {
                const formData = new FormData();
                formData.append("username", username);
                formData.append("email", email);
                formData.append("password", password);
                if (avatarFile) formData.append("avatar", avatarFile);
                await register(formData);
            } else {
                await login(email, password);
            }
            navigate("/home", { replace: true });
        } catch (err) {
            setError(err.message || "Something went wrong");
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="h-full bg-light-surface text-light-on-surface font-body antialiased flex flex-col overflow-y-auto">
            {/* Chattly Teal Top Banner */}
            <div className="w-full bg-light-primary-container text-light-on-primary pt-gutter-xl pb-20 sm:pb-24 px-page-margin sm:px-gutter-xl shrink-0">
                <div className="max-w-md mx-auto flex items-center gap-gutter-sm">
                    <img
                        src="/chattly_logo.jpg"
                        alt="Chattly logo"
                        className="w-10 h-10 rounded-full object-cover shadow-sm shrink-0 bg-white"
                    />
                    <span className="font-headline text-headline-md tracking-tight">Chattly</span>
                </div>
            </div>

            {/* Elevated Sign-In / Sign-Up Card */}
            <main className="flex-1 flex flex-col items-center px-page-margin sm:px-gutter-xl -mt-12 sm:-mt-16 pb-gutter-xl">
                <div className="w-full max-w-md rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/60 shadow-lg p-gutter-lg sm:p-gutter-xl flex flex-col gap-gutter-lg">
                    <div className="flex flex-col gap-gutter-xs">
                        <h1 className="font-headline text-display-lg-mobile sm:text-headline-lg text-light-on-surface tracking-tight">
                            {isRegister ? "Create your account" : "Sign in to continue"}
                        </h1>
                        <p className="font-body text-body-md text-light-on-surface-variant">
                            {isRegister
                                ? "Join Chattly and start messaging your friends."
                                : "Access your chats and stay connected across devices."}
                        </p>
                    </div>

                    {error && (
                        <div className="px-gutter-md py-gutter-sm rounded-md bg-light-error-container text-light-on-error-container font-body text-body-md flex items-center gap-gutter-sm">
                            <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">error</span>
                            <span>{error}</span>
                        </div>
                    )}

                    <form className="flex flex-col gap-gutter-md" onSubmit={handleSubmit}>
                        {isRegister && (
                            <label className="flex flex-col gap-gutter-xs w-full">
                                <span className="font-label text-label-md text-light-on-surface-variant">Username</span>
                                <div className="relative flex items-center">
                                    <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-3 pointer-events-none" aria-hidden="true">person</span>
                                    <input
                                        type="text"
                                        placeholder="Enter your username"
                                        value={username}
                                        onChange={(e) => setUsername(e.target.value)}
                                        required
                                        className="w-full pl-10 pr-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/60 border border-light-outline-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                                    />
                                </div>
                            </label>
                        )}

                        <label className="flex flex-col gap-gutter-xs w-full">
                            <span className="font-label text-label-md text-light-on-surface-variant">Email</span>
                            <div className="relative flex items-center">
                                <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-3 pointer-events-none" aria-hidden="true">mail</span>
                                <input
                                    type="email"
                                    placeholder="Enter your email"
                                    inputMode="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    required
                                    className="w-full pl-10 pr-gutter-md py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/60 border border-light-outline-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                                />
                            </div>
                        </label>

                        <label className="flex flex-col gap-gutter-xs w-full">
                            <div className="flex items-center justify-between">
                                <span className="font-label text-label-md text-light-on-surface-variant">Password</span>
                            </div>
                            <div className="relative flex items-center">
                                <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-3 pointer-events-none" aria-hidden="true">lock</span>
                                <input
                                    type={showPassword ? "text" : "password"}
                                    placeholder="Enter your password"
                                    autoComplete={isRegister ? "new-password" : "current-password"}
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    required
                                    className="w-full pl-10 pr-10 py-gutter-sm rounded-md bg-light-surface-container-low text-light-on-surface placeholder:text-light-on-surface-variant/60 border border-light-outline-variant focus:border-light-primary focus:bg-light-surface-container-lowest focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                                />
                                <button
                                    type="button"
                                    aria-label={showPassword ? "Hide password" : "Show password"}
                                    onClick={() => setShowPassword((prev) => !prev)}
                                    className="absolute right-3 text-light-on-surface-variant hover:text-light-on-surface cursor-pointer"
                                >
                                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                                        {showPassword ? "visibility_off" : "visibility"}
                                    </span>
                                </button>
                            </div>
                        </label>

                        {isRegister && (
                            <div className="flex flex-col gap-gutter-xs">
                                <span className="font-label text-label-md text-light-on-surface-variant">Avatar (optional)</span>
                                <div className="flex items-center gap-gutter-md">
                                    <div className="w-12 h-12 rounded-full bg-light-primary-container text-light-on-primary flex items-center justify-center overflow-hidden shrink-0">
                                        {avatarPreview ? (
                                            <img src={avatarPreview} alt="Preview" className="w-full h-full object-cover" />
                                        ) : (
                                            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">person</span>
                                        )}
                                    </div>
                                    <label className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded-full bg-light-surface-container-low text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-high font-label text-label-md cursor-pointer transition-colors">
                                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">upload</span>
                                        <span>Choose Photo</span>
                                        <input type="file" accept="image/*" onChange={handleAvatarChange} hidden />
                                    </label>
                                </div>
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={loading}
                            className="mt-gutter-xs w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-11 rounded-full bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors disabled:opacity-60 cursor-pointer"
                        >
                            <span className="font-label text-label-lg">
                                {loading ? "Please wait..." : isRegister ? "Create Account" : "Sign In"}
                            </span>
                            {!loading && (
                                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_forward</span>
                            )}
                        </button>
                    </form>

                    <div className="border-t border-light-outline-variant/60 pt-gutter-md flex items-center justify-center gap-gutter-xs">
                        <span className="font-body text-body-md text-light-on-surface-variant">
                            {isRegister ? "Already have an account?" : "New here?"}
                        </span>
                        <button
                            type="button"
                            onClick={() => { setIsRegister((prev) => !prev); setError(""); }}
                            className="font-label text-label-lg text-light-primary hover:underline cursor-pointer"
                        >
                            {isRegister ? "Sign in" : "Create an account"}
                        </button>
                    </div>
                </div>

                <div className="mt-gutter-md flex flex-col items-center gap-gutter-sm">
                    <ApkDownloadButton variant="pill" />
                    <div className="flex items-center gap-gutter-xs text-light-on-surface-variant">
                        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">lock</span>
                        <span className="font-label text-label-sm">End-to-end encrypted</span>
                    </div>
                </div>
            </main>
        </div>
    );
}
