import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

// TanStack Start entry: the Vite plugin resolves this file automatically
// (src/router.tsx exporting getRouter). routeTree.gen.ts is generated from
// src/routes/** by @tanstack/router-plugin on dev/build.
export const getRouter = () => {
  const router = createRouter({
    routeTree,
    defaultPreload: "intent",
    // Keep fast navigations instant and give slower loads a prompt, stable placeholder.
    defaultPendingMs: 180,
    defaultPendingMinMs: 120,
    scrollRestoration: true,
    // Card <-> device page: shared photo/name/iOS version morph (src/styles.css).
    defaultViewTransition: true,
  });
  return router;
};

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
