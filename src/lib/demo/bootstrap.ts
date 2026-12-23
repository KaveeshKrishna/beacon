import { startDemoLiveSim } from "./liveSim";
import { installDemoEventSource } from "./mockEventSource";
import { installDemoFetch } from "./mockServer";
import { getDemoState } from "./state";

/**
 * Evaluates at module load time (imported via client DemoBootstrap.tsx) so
 * fetch/EventSource shims are guaranteed active BEFORE React hydrates any
 * component or triggers any effect.
 */
if (typeof window !== "undefined") {
  getDemoState();
  installDemoFetch();
  installDemoEventSource();
  startDemoLiveSim();
}
