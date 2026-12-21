/**
 * What a surface is made of (MVP-AUD-02). The map names it for each surface and the audio picks
 * the impact sound from it; both import it from here because audio may not depend on maps.
 */
export const SURFACE_MATERIALS = ['wood', 'wall', 'fabric', 'leather', 'plastic', 'glass'] as const;
export type SurfaceMaterial = (typeof SURFACE_MATERIALS)[number];
