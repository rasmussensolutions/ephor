import { createRouter } from "@tanstack/react-router";
import { RouteSplash } from "@/components/route-splash";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    scrollToTopSelectors: ['[data-scroll-restoration-id="dashboard-content"]'],
    defaultPreload: "intent",
    defaultPreloadDelay: 0,
    defaultStaleTime: 15_000,
    defaultPreloadStaleTime: 15_000,
    defaultPendingMs: 0,
    defaultPendingMinMs: 0,
    defaultPendingComponent: RouteSplash,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
