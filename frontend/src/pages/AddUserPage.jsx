import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../services/api";
import { useChat } from "../context/ChatContext";
import { useEnsureHomeBackEntry, navigateBackOrHome } from "../hooks/useMobileBack";

export default function AddUserPage() {
    const navigate = useNavigate();
    useEnsureHomeBackEntry();
    const { sendRequest } = useChat();
    const [query, setQuery] = useState("");
    const [results, setResults] = useState([]);
    const [searched, setSearched] = useState(false);
    const [loading, setLoading] = useState(false);
    const [sentIds, setSentIds] = useState(new Set());
    const [error, setError] = useState("");

    const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : "?");

    const handleSearch = async (e) => {
        e.preventDefault();
        if (!query.trim()) return;
        setLoading(true);
        setError("");
        setSearched(true);
        try {
            const res = await api.get(`/users/search?query=${encodeURIComponent(query.trim())}`);
            setResults(res.data || []);
        } catch (err) {
            setError(err.message);
            setResults([]);
        } finally {
            setLoading(false);
        }
    };

    const handleAdd = async (userId) => {
        try {
            await sendRequest(userId);
            setSentIds((prev) => new Set(prev).add(userId));
        } catch (err) {
            setError(err.message);
        }
    };

    return (
        <div className="h-full bg-light-surface text-light-on-surface font-body antialiased flex flex-col overflow-y-auto">
            {/* Chattly Teal Header */}
            <header className="w-full bg-light-primary-container text-light-on-primary px-gutter-md md:px-gutter-lg py-gutter-sm flex items-center gap-gutter-sm md:gap-gutter-md shadow-sm shrink-0">
                <button
                    type="button"
                    aria-label="Back to chats"
                    onClick={() => navigateBackOrHome(navigate)}
                    className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-full hover:bg-light-on-primary/10 transition-colors cursor-pointer"
                >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>
                </button>
                <h1 className="font-headline text-headline-md">New Chat</h1>
            </header>

            {/* Search & Results */}
            <main className="flex-1 p-page-margin md:p-gutter-xl flex flex-col items-center">
                <div className="w-full max-w-lg flex flex-col gap-gutter-md">
                    <form onSubmit={handleSearch} className="flex items-center gap-gutter-sm">
                        <label className="flex-1 min-w-0 relative flex items-center">
                            <span className="sr-only">Search by username</span>
                            <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-3.5 pointer-events-none" aria-hidden="true">search</span>
                            <input
                                type="search"
                                placeholder="Search by username..."
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                className="w-full pl-10 pr-gutter-md py-gutter-sm rounded-full bg-light-surface-container-lowest text-light-on-surface placeholder:text-light-on-surface-variant/70 border border-light-outline-variant focus:border-light-primary focus:ring-2 focus:ring-light-primary/20 focus:outline-none font-body text-body-md transition-colors"
                            />
                        </label>
                        <button
                            type="submit"
                            disabled={loading}
                            className="inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-gutter-sm min-h-10 rounded-full bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container transition-colors disabled:opacity-60 cursor-pointer shrink-0"
                        >
                            <span className="font-label text-label-lg">{loading ? "..." : "Search"}</span>
                        </button>
                    </form>

                    {error && (
                        <div className="px-gutter-md py-gutter-sm rounded-md bg-light-error-container text-light-on-error-container font-body text-body-md flex items-center gap-gutter-sm">
                            <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">error</span>
                            <span>{error}</span>
                        </div>
                    )}

                    {searched && results.length === 0 && !loading && (
                        <div className="rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/60 p-gutter-xl text-center flex flex-col items-center gap-gutter-sm text-light-on-surface-variant">
                            <span className="material-symbols-outlined text-[32px] opacity-60" aria-hidden="true">person_search</span>
                            <p className="font-body text-body-md">
                                No users found for <span className="font-title text-light-on-surface">"{query}"</span>
                            </p>
                        </div>
                    )}

                    {results.length > 0 && (
                        <ul className="rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/60 shadow-sm divide-y divide-light-surface-container overflow-hidden">
                            {results.map((u) => (
                                <li key={u.id} className="flex items-center gap-gutter-md px-gutter-md py-gutter-sm">
                                    <div className="w-11 h-11 rounded-full bg-light-primary-container text-light-on-primary flex items-center justify-center overflow-hidden shrink-0">
                                        {u.avatar ? (
                                            <img src={u.avatar} alt={u.display_name || u.username} className="w-full h-full object-cover" />
                                        ) : (
                                            <span className="font-title text-title-md">{getInitial(u.display_name || u.username)}</span>
                                        )}
                                    </div>
                                    <div className="flex-1 min-w-0 flex flex-col">
                                        <span className="truncate font-title text-title-md text-light-on-surface">
                                            {u.display_name || u.username}
                                        </span>
                                        {u.display_name && (
                                            <span className="truncate font-mono text-mono-sm text-light-on-surface-variant">
                                                @{u.username}
                                            </span>
                                        )}
                                    </div>
                                    {sentIds.has(u.id) ? (
                                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-accent-soft text-light-primary font-label text-label-md shrink-0">
                                            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">check</span>
                                            <span>Sent</span>
                                        </span>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => handleAdd(u.id)}
                                            className="inline-flex items-center justify-center gap-1 px-gutter-md py-1.5 rounded-full bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-primary-container transition-colors cursor-pointer shrink-0"
                                        >
                                            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">person_add</span>
                                            <span>Add</span>
                                        </button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </main>
        </div>
    );
}
