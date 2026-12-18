// Compatibility entry for existing clients. New AI code lives in src/ai.
export * from '../../ai/strategy/tacticalDoctrineCoordinator.js';
export { STRATEGIC_ORDER_TYPES, executeStrategicDirective } from './doctrine/strategicDirectives.js';
export { buildPixelSandboxAiBriefing } from '../../ai/context/pixelSandboxBriefing.js';
