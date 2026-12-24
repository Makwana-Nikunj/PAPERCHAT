import { useNavigate } from "react-router-dom";
import ApkDownloadButton from "../components/ApkDownloadButton";

export default function LandingPage() {
    const navigate = useNavigate();

    return (
        <div className="h-full bg-light-surface text-light-on-surface font-body antialiased flex flex-col overflow-y-auto">
            {/* Chattly Teal Top Banner */}
            <div className="w-full bg-light-primary-container text-light-on-primary pt-gutter-xl pb-24 px-gutter-xl">
                <div className="max-w-md mx-auto flex items-center gap-gutter-sm">
                    <img
                        src="/chattly_logo.jpg"
                        alt="Chattly logo"
                        className="w-10 h-10 rounded-full object-cover shadow-sm shrink-0 bg-white"
                    />
                    <span className="font-headline text-headline-md tracking-tight">Chattly</span>
                </div>
            </div>

            {/* Elevated Welcome Card */}
            <main className="flex-1 flex flex-col items-center px-page-margin sm:px-gutter-xl -mt-16 pb-gutter-xl">
                <div className="w-full max-w-md rounded-lg bg-light-surface-container-lowest border border-light-outline-variant/60 shadow-lg p-gutter-xl flex flex-col items-center text-center gap-gutter-lg">
                    <img
                        src="/chattly_logo.jpg"
                        alt="Chattly logo"
                        className="w-20 h-20 rounded-full object-cover shadow-md border border-light-outline-variant/40 bg-white"
                    />

                    <div className="flex flex-col gap-gutter-xs">
                        <h1 className="font-headline text-headline-lg text-light-on-surface tracking-tight">
                            Welcome to Chattly
                        </h1>
                        <p className="font-body text-body-md text-light-on-surface-variant">
                            Fast, real-time messaging and video calls with your friends across desktop and mobile.
                        </p>
                    </div>

                    <button
                        type="button"
                        onClick={() => navigate("/login")}
                        className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm min-h-11 rounded-full bg-light-primary text-light-on-primary shadow-sm hover:bg-light-primary-container transition-colors cursor-pointer"
                    >
                        <span className="font-label text-label-lg">Get Started</span>
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_forward</span>
                    </button>

                    <ApkDownloadButton variant="outline" className="w-full min-h-11" />
                </div>

                <div className="mt-gutter-lg flex items-center gap-gutter-xs text-light-on-surface-variant">
                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">lock</span>
                    <span className="font-label text-label-sm">End-to-end encrypted</span>
                </div>
            </main>
        </div>
    );
}
