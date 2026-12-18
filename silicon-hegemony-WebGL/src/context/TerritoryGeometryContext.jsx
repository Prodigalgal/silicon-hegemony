/* src/context/TerritoryGeometryContext.jsx */
import React, { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { buildTerritoryCatalog, buildTerritoryCatalogFromCache, getTerritoryCatalog, setTerritoryCatalog } from '@silicon-hegemony/core/game/territoryCatalog.js';
import { getAdminRegionDataUrls, getEarthHexAtlasUrls } from '@silicon-hegemony/core/game/mapDataSources.js';
import {
    registerPreSampledEarthHexAtlas,
    unpackEarthCatalog,
} from '@silicon-hegemony/core/game/campaignMap/earthHexAtlas.js';
import {
    loadMapGeometryOutlineCacheFromCatalog,
    loadMapGeometryRenderCacheFromCatalog,
} from '@silicon-hegemony/core/game/mapGeometryCache.js';

const TerritoryGeometryContext = createContext(null);
const ROTATION_REACT_COMMIT_IDLE_MS = 420;

// eslint-disable-next-line react-refresh/only-export-components
export const useTerritoryGeometryContext = () => {
    const context = useContext(TerritoryGeometryContext);
    if (!context) throw new Error('Context Error');
    return context;
};

export const TerritoryGeometryProvider = ({ children }) => {
    const [adminRegionDataState, setAdminRegionDataState] = useState({
        geometryCache: null,
        geometryCacheLoading: false,
        geometryCatalogCache: null,
        geometryCatalogCacheLoading: false,
        geometryOutlineCache: null,
        geometryOutlineCacheLoading: false,
        preSampledCatalog: null,
        featureCollection10m: null,
        loading: true,
        error: null,
    });
    const [shouldLoadGeometryCache, setShouldLoadGeometryCache] = useState(false);
    const [shouldLoadGeometryOutlineCache, setShouldLoadGeometryOutlineCache] = useState(false);
    const [rotation, setRotation] = useState([100, -25, 0]);
    const [isInteracting, setIsInteracting] = useState(false);
    const rotationRef = useRef(rotation);
    const committedRotationRef = useRef(rotation);
    const rotationListenersRef = useRef(new Set());
    const animationFrameRef = useRef(null);
    const outlineCacheRequestRef = useRef(null);
    const renderCacheRequestRef = useRef(null);
    const isInteractingRef = useRef(false);
    const pointerInteractionRef = useRef(false);
    const interactionTimeoutRef = useRef(null);

    useEffect(() => {
        let cancelled = false;

        const loadData = async () => {
            // 优先并行拉取离线预采样六角格地球图集（仅 ~300KB gzip，零 40MB GeoJSON 下载与主线程采样阻塞）
            try {
                const { catalogUrl, worldMapUrl, countriesAtlasUrl } = getEarthHexAtlasUrls();
                let countriesAtlasError = null;
                const [packedCatalog, packedWorldMap, packedCountries] = await Promise.all([
                    fetchJsonAsset(catalogUrl),
                    fetchJsonAsset(worldMapUrl),
                    fetchJsonAsset(countriesAtlasUrl).catch((err) => {
                        countriesAtlasError = err;
                        console.warn(`Countries hex atlas failed to load: ${err?.message || err}`);
                        return null;
                    }),
                ]);
                const preSampledCatalog = unpackEarthCatalog(packedCatalog);
                if (!preSampledCatalog || !packedWorldMap?.hexLayout) {
                    throw new Error('Pre-sampled Earth hex atlas payload invalid');
                }
                registerPreSampledEarthHexAtlas({
                    worldMap: packedWorldMap,
                    countriesByName: packedCountries?.countriesByName || null,
                });
                if (cancelled) {
                    return;
                }
                setAdminRegionDataState((currentState) => ({
                    ...currentState,
                    preSampledCatalog,
                    countriesAtlasError,
                    loading: false,
                    error: null,
                }));
                return;
            } catch (atlasError) {
                console.warn(`Pre-sampled Earth hex atlas unavailable, falling back to GeoJSON: ${atlasError.message}`);
            }

            const [localAdminRegionsUrl, remoteAdminRegionsUrl] = getAdminRegionDataUrls();

            try {
                const featureCollection10m = await fetchAdminRegionsWithFallback(
                    localAdminRegionsUrl,
                    remoteAdminRegionsUrl,
                );
                if (cancelled) {
                    return;
                }

                setAdminRegionDataState((currentState) => ({
                    ...currentState,
                    featureCollection10m,
                    loading: false,
                    error: null,
                }));
            } catch (error) {
                if (cancelled) {
                    return;
                }

                console.error(error);
                setAdminRegionDataState({
                    geometryCache: null,
                    geometryCacheLoading: false,
                    geometryCatalogCache: null,
                    geometryCatalogCacheLoading: false,
                    geometryOutlineCache: null,
                    geometryOutlineCacheLoading: false,
                    preSampledCatalog: null,
                    featureCollection10m: null,
                    loading: false,
                    error,
                });
            }
        };

        loadData();

        return () => {
            cancelled = true;
        };
    }, []);

    const requestGeometryRenderCache = useCallback(({ legacyHeavyRenderCache = false } = {}) => {
        // Legacy globe-only: this loads dense fill and high-boundary render assets.
        if (!legacyHeavyRenderCache) {
            throw new Error('requestGeometryRenderCache is legacy-only; pass legacyHeavyRenderCache: true from the legacy globe path.');
        }
        setShouldLoadGeometryOutlineCache(true);
        setShouldLoadGeometryCache(true);
    }, []);
    const requestGeometryOutlineCache = useCallback(() => {
        setShouldLoadGeometryOutlineCache(true);
    }, []);

    useEffect(() => {
        const geometryCatalogCache = adminRegionDataState.geometryCatalogCache;
        if (
            !shouldLoadGeometryOutlineCache
            || !geometryCatalogCache
            || adminRegionDataState.geometryCache
            || adminRegionDataState.geometryOutlineCache
            || outlineCacheRequestRef.current
        ) {
            return undefined;
        }

        let cancelled = false;
        const outlineCacheRequest = loadMapGeometryOutlineCacheFromCatalog(geometryCatalogCache)
            .then((geometryOutlineCache) => {
                if (cancelled) {
                    return;
                }

                setAdminRegionDataState((currentState) => ({
                    ...currentState,
                    geometryOutlineCache,
                    geometryOutlineCacheLoading: false,
                }));
            })
            .catch((error) => {
                console.warn(`Map geometry outline cache unavailable, falling back to runtime build: ${error.message}`);
                if (!cancelled) {
                    setAdminRegionDataState((currentState) => ({
                        ...currentState,
                        geometryOutlineCacheLoading: false,
                    }));
                }
            })
            .finally(() => {
                if (outlineCacheRequestRef.current === outlineCacheRequest) {
                    outlineCacheRequestRef.current = null;
                }
            });

        outlineCacheRequestRef.current = outlineCacheRequest;
        setAdminRegionDataState((currentState) => ({
            ...currentState,
            geometryOutlineCacheLoading: true,
        }));

        return () => {
            cancelled = true;
        };
    }, [
        adminRegionDataState.geometryCache,
        adminRegionDataState.geometryCatalogCache,
        adminRegionDataState.geometryOutlineCache,
        shouldLoadGeometryOutlineCache,
    ]);

    useEffect(() => {
        const geometryCatalogCache = adminRegionDataState.geometryCatalogCache;
        if (
            !shouldLoadGeometryCache
            || !geometryCatalogCache
            || adminRegionDataState.geometryCache
            || renderCacheRequestRef.current
        ) {
            return undefined;
        }

        let cancelled = false;
        const renderCacheRequest = loadMapGeometryRenderCacheFromCatalog(geometryCatalogCache, {
            legacyHeavyRenderCache: true,
        })
            .then((geometryCache) => {
                if (cancelled) {
                    return;
                }

                setAdminRegionDataState((currentState) => ({
                    ...currentState,
                    geometryCache,
                    geometryCacheLoading: false,
                    geometryOutlineCache: null,
                    geometryOutlineCacheLoading: false,
                }));
            })
            .catch((error) => {
                console.warn(`Map geometry render cache unavailable, falling back to runtime build: ${error.message}`);
                if (!cancelled) {
                    setAdminRegionDataState((currentState) => ({
                        ...currentState,
                        geometryCacheLoading: false,
                    }));
                }
            })
            .finally(() => {
                if (renderCacheRequestRef.current === renderCacheRequest) {
                    renderCacheRequestRef.current = null;
                }
            });

        renderCacheRequestRef.current = renderCacheRequest;
        setAdminRegionDataState((currentState) => ({
            ...currentState,
            geometryCacheLoading: true,
        }));

        return () => {
            cancelled = true;
        };
    }, [
        adminRegionDataState.geometryCache,
        adminRegionDataState.geometryCatalogCache,
        shouldLoadGeometryCache,
    ]);

    useEffect(() => {
        rotationRef.current = rotation;
        committedRotationRef.current = rotation;
    }, [rotation]);

    const notifyRotationListeners = useCallback((nextRotation) => {
        rotationListenersRef.current.forEach((listener) => {
            listener(nextRotation);
        });
    }, []);

    const scheduleRotationFrame = useCallback(() => {
        if (animationFrameRef.current !== null) {
            return;
        }

        animationFrameRef.current = window.requestAnimationFrame(() => {
            animationFrameRef.current = null;
            notifyRotationListeners(rotationRef.current);
        });
    }, [notifyRotationListeners]);

    const commitRotationToReact = useCallback(() => {
        if (interactionTimeoutRef.current !== null) {
            window.clearTimeout(interactionTimeoutRef.current);
            interactionTimeoutRef.current = null;
        }

        pointerInteractionRef.current = false;
        isInteractingRef.current = false;
        setIsInteracting(false);

        const settledRotation = [...rotationRef.current];
        if (areRotationsEqual(committedRotationRef.current, settledRotation)) {
            return;
        }

        startTransition(() => {
            setRotation(settledRotation);
        });
    }, []);

    const beginRotationInteraction = useCallback(() => {
        pointerInteractionRef.current = true;

        if (interactionTimeoutRef.current !== null) {
            window.clearTimeout(interactionTimeoutRef.current);
            interactionTimeoutRef.current = null;
        }

        if (!isInteractingRef.current) {
            isInteractingRef.current = true;
            setIsInteracting(true);
        }
    }, []);

    const territoryCatalog = useMemo(() => {
        if (adminRegionDataState.preSampledCatalog) {
            return adminRegionDataState.preSampledCatalog;
        }
        if (!adminRegionDataState.featureCollection10m) {
            return null;
        }

        const cachedCatalog = adminRegionDataState.geometryCache?.catalog
            || adminRegionDataState.geometryCatalogCache?.catalog;
        if (cachedCatalog) {
            return buildTerritoryCatalogFromCache(
                adminRegionDataState.featureCollection10m,
                cachedCatalog,
            );
        }

        if (adminRegionDataState.geometryCatalogCacheLoading) {
            return null;
        }

        return buildTerritoryCatalog(adminRegionDataState.featureCollection10m);
    }, [
        adminRegionDataState.preSampledCatalog,
        adminRegionDataState.featureCollection10m,
        adminRegionDataState.geometryCache,
        adminRegionDataState.geometryCatalogCache,
        adminRegionDataState.geometryCatalogCacheLoading,
    ]);

    useEffect(() => {
        if (territoryCatalog && !getTerritoryCatalog()?.isCampaignCatalog) {
            setTerritoryCatalog(territoryCatalog);
        }
    }, [territoryCatalog]);

    const rotateBy = useCallback((deltaX, deltaY) => {
        const [longitude, latitude, gamma] = rotationRef.current;
        rotationRef.current = [
            normalizeLongitude(longitude + deltaX * 0.28),
            clamp(latitude - deltaY * 0.18, -75, 75),
            gamma,
        ];

        if (!isInteractingRef.current) {
            isInteractingRef.current = true;
            setIsInteracting(true);
        }

        if (!pointerInteractionRef.current) {
            if (interactionTimeoutRef.current !== null) {
                window.clearTimeout(interactionTimeoutRef.current);
            }

            interactionTimeoutRef.current = window.setTimeout(commitRotationToReact, ROTATION_REACT_COMMIT_IDLE_MS);
        }

        scheduleRotationFrame();
    }, [commitRotationToReact, scheduleRotationFrame]);

    const focusOnLonLat = useCallback((longitude, latitude) => {
        if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
            return;
        }

        const nextRotation = [
            normalizeLongitude(-longitude),
            clamp(-latitude, -75, 75),
            0,
        ];

        rotationRef.current = nextRotation;
        notifyRotationListeners(nextRotation);
        isInteractingRef.current = false;
        setIsInteracting(false);
        startTransition(() => {
            setRotation(nextRotation);
        });
    }, [notifyRotationListeners]);

    const getRotation = useCallback(() => rotationRef.current, []);

    const subscribeRotation = useCallback((listener) => {
        rotationListenersRef.current.add(listener);
        listener(rotationRef.current);

        return () => {
            rotationListenersRef.current.delete(listener);
        };
    }, []);

    useEffect(() => () => {
        if (animationFrameRef.current !== null) {
            window.cancelAnimationFrame(animationFrameRef.current);
        }

        if (interactionTimeoutRef.current !== null) {
            window.clearTimeout(interactionTimeoutRef.current);
        }
    }, []);

    return (
        <TerritoryGeometryContext.Provider value={{
            error: adminRegionDataState.error,
            countriesAtlasError: adminRegionDataState.countriesAtlasError ?? null,
            beginRotationInteraction,
            focusOnLonLat,
            geometryCache: adminRegionDataState.geometryCache,
            geometryCacheLoading: adminRegionDataState.geometryCacheLoading,
            geometryCatalogCache: adminRegionDataState.geometryCatalogCache,
            geometryOutlineCache: adminRegionDataState.geometryOutlineCache,
            geometryOutlineCacheLoading: adminRegionDataState.geometryOutlineCacheLoading,
            getRotation,
            isInteracting,
            loading: adminRegionDataState.loading || !territoryCatalog,
            requestGeometryOutlineCache,
            requestGeometryRenderCache,
            finishRotationInteraction: commitRotationToReact,
            rotateBy,
            rotation,
            subscribeRotation,
            territoryCatalog,
        }}>
            {children}
        </TerritoryGeometryContext.Provider>
    );
};

async function fetchJsonAsset(url) {
    const response = await fetch(url, { cache: 'default' });
    if (!response.ok) {
        throw new Error(`${url} returned ${response.status} ${response.statusText}`);
    }
    return response.json();
}

async function fetchAdminRegionsWithFallback(localUrl, remoteUrl) {
    try {
        return await fetchAdminRegions(localUrl);
    } catch (localError) {
        console.warn(`Local admin region map data failed, falling back to remote source: ${localError.message}`);

        try {
            return await fetchAdminRegions(remoteUrl);
        } catch (remoteError) {
            throw new Error(`Failed to fetch 10m admin region map data. Local: ${localError.message}; Remote: ${remoteError.message}`);
        }
    }
}

async function fetchAdminRegions(url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) {
        throw new Error(`${url} returned ${response.status} ${response.statusText}`);
    }

    const featureCollection = await response.json();
    if (featureCollection?.type !== 'FeatureCollection' || !Array.isArray(featureCollection.features)) {
        throw new Error(`${url} did not return a GeoJSON FeatureCollection`);
    }

    return featureCollection;
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function normalizeLongitude(value) {
    let normalized = value % 360;

    if (normalized > 180) normalized -= 360;
    if (normalized < -180) normalized += 360;

    return normalized;
}

function areRotationsEqual(left = [], right = []) {
    return left.length === right.length
        && left.every((value, index) => Math.abs(value - right[index]) < 0.0001);
}
