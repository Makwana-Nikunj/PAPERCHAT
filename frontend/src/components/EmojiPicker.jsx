import { useState } from "react";

const EMOJI_GROUPS = [
    {
        id: "smileys",
        icon: "mood",
        label: "Smileys",
        emojis: [
            "😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂",
            "🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩",
            "😘", "😗", "😚", "😋", "😛", "😜", "🤪", "😝",
            "🤗", "🤭", "🤫", "🤔", "🤐", "🤨", "😐", "😑",
            "😶", "😏", "😒", "🙄", "😬", "😌", "😔", "😪",
            "😴", "😷", "🤒", "🤕", "🤢", "🤮", "🤧", "🥵",
            "🥶", "🥴", "😵", "🤯", "🤠", "🥳", "😎", "🤓",
            "😕", "😟", "🙁", "😮", "😯", "😲", "😳", "🥺",
            "😦", "😧", "😨", "😰", "😥", "😢", "😭", "😱",
            "😖", "😣", "😞", "😓", "😩", "😫", "🥱", "😤",
            "😡", "😠", "🤬", "😈", "👿", "💀", "💩", "🤡",
        ],
    },
    {
        id: "gestures",
        icon: "front_hand",
        label: "Gestures",
        emojis: [
            "👍", "👎", "👌", "🤌", "🤏", "✌️", "🤞", "🤟",
            "🤘", "🤙", "👈", "👉", "👆", "👇", "☝️", "👋",
            "🤚", "🖐️", "✋", "🖖", "👏", "🙌", "👐", "🤲",
            "🤝", "🙏", "✍️", "💅", "💪", "🦾", "👀", "👁️",
        ],
    },
    {
        id: "hearts",
        icon: "favorite",
        label: "Hearts",
        emojis: [
            "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍",
            "🤎", "💔", "❤️‍🔥", "❣️", "💕", "💞", "💓", "💗",
            "💖", "💘", "💝", "💟", "✨", "🌟", "💫", "💥",
            "💯", "🔥", "⚡", "🌈", "☀️", "🌙", "⭐", "🌸",
        ],
    },
    {
        id: "objects",
        icon: "celebration",
        label: "Objects",
        emojis: [
            "🎉", "🎊", "🎈", "🎁", "🎂", "🍰", "☕", "🍕",
            "🍔", "🍟", "🍿", "🍩", "🍪", "🎵", "🎶", "🎧",
            "🎤", "🎬", "📷", "📸", "📞", "💻", "📱", "⌚",
            "🚀", "✈️", "🚗", "🏠", "⚽", "🏀", "🎮", "✅",
        ],
    },
];

export default function EmojiPicker({ onSelect }) {
    const [activeGroup, setActiveGroup] = useState("smileys");

    const current = EMOJI_GROUPS.find((g) => g.id === activeGroup) || EMOJI_GROUPS[0];

    return (
        <div
            onClick={(e) => e.stopPropagation()}
            className="w-72 sm:w-80 max-w-[calc(100vw-16px)] rounded-xl bg-light-surface-container-lowest border border-light-outline-variant shadow-xl overflow-hidden flex flex-col"
        >
            {/* Category Tabs */}
            <div className="flex items-center border-b border-light-outline-variant/50 bg-light-surface-container-low px-1 py-1 gap-1">
                {EMOJI_GROUPS.map((group) => {
                    const isSelected = group.id === activeGroup;
                    return (
                        <button
                            key={group.id}
                            type="button"
                            aria-label={group.label}
                            title={group.label}
                            onClick={() => setActiveGroup(group.id)}
                            className={`flex-1 py-1.5 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                                isSelected
                                    ? "bg-accent-soft text-light-primary"
                                    : "text-light-on-surface-variant hover:bg-light-surface-container-high"
                            }`}
                        >
                            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                                {group.icon}
                            </span>
                        </button>
                    );
                })}
            </div>

            {/* Emoji Grid */}
            <div className="p-2 h-52 overflow-y-auto grid grid-cols-8 gap-1">
                {current.emojis.map((emoji) => (
                    <button
                        key={emoji}
                        type="button"
                        onClick={() => onSelect(emoji)}
                        className="w-8 h-8 rounded-md hover:bg-light-surface-container-high flex items-center justify-center text-xl cursor-pointer transition-transform hover:scale-110"
                    >
                        {emoji}
                    </button>
                ))}
            </div>
        </div>
    );
}
