// Chattly Service Worker — handles background Web Push notifications (FR-120)

self.addEventListener("install", () => {
    self.skipWaiting();
});

self.addEventListener("activate", (event) => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
    event.waitUntil(
        (async () => {
            let data = {
                title: "Chattly",
                body: "You have a new notification",
                icon: "/chattly_logo.jpg",
                url: "/home",
                tag: "chattly-notification",
                unreadCount: 0,
            };

            try {
                if (event.data) {
                    const parsed = event.data.json();
                    data = { ...data, ...parsed };
                }
            } catch {
                if (event.data) {
                    data.body = event.data.text();
                }
            }

            if (typeof self.navigator?.setAppBadge === "function" && typeof data.unreadCount === "number") {
                try {
                    if (data.unreadCount > 0) {
                        await self.navigator.setAppBadge(data.unreadCount);
                    } else {
                        await self.navigator.clearAppBadge();
                    }
                } catch {
                    // ignore badge errors
                }
            }

            const clientsList = await self.clients.matchAll({
                type: "window",
                includeUncontrolled: true,
            });

            const hasVisibleClient = clientsList.some((client) => client.visibilityState === "visible");
            if (hasVisibleClient) {
                return;
            }

            const options = {
                body: data.body,
                icon: data.icon || "/chattly_logo.jpg",
                badge: "/chattly_logo.jpg",
                tag: data.tag || "chattly-notification",
                renotify: true,
                data: { url: data.url || "/home" },
            };

            await self.registration.showNotification(data.title || "Chattly", options);
        })()
    );
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const targetUrl = event.notification.data?.url || "/home";

    event.waitUntil(
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
            for (const client of clientList) {
                if ("focus" in client) {
                    client.focus();
                    if ("navigate" in client) {
                        return client.navigate(targetUrl);
                    }
                    return client;
                }
            }
            if (self.clients.openWindow) {
                return self.clients.openWindow(targetUrl);
            }
        })
    );
});
