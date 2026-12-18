/* src/context/TerritoryGeometryContext.jsx */
import React, { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { buildTerritoryCatalog, buildTerritoryCatalogFromCache, setTerritoryCatalog } from '../game/territoryCatalog';
import { getAdminRegionDataUrls } from '../game/mapDataSources.js';
import { loadMapGeometryCache } from '../game/mapGeometryCache.js';

const TerritoryGeometryContext = createContext(null);

// eslint-disable-next-line react-refresh/only-export-components
export const useTerritoryGeometryContext = () => {
    const context = useContext(TerritoryGeometryContext);
    if (!context) throw new Error('Context Error');
    return context;
};

export const TerritoryGeometryProvider = ({ children }) => {
    const [adminRegionDataState, setAdminRegionDataState] = useState({
        geometryCache: null,
        geometryCacheLoading: true,
        featureCollection10m: null,
        loading: true,
        error: null,
    });
    const [rotation, setRotation] = useState([100, -25, 0]);
    const [isInteracting, setIsInteracting] = useState(false);
    const rotationRef = useRef(rotation);
    const animationFrameRef = useRef(null);
    const interactionTimeoutRef = useRef(null);

    useEffect(() => {
        let cancelled = false;

        const loadData = async () => {
            const [localAdminRegionsUrl, remoteAdminRegionsUrl] = getAdminRegionDataUrls();
            loadMapGeometryCache().then((geometryCache) => {
                if (cancelled) {
                    return;
                }

                setAdminRegionDataState((currentState) => ({
                    ...currentState,
                    geometryCache,
                    geometryCacheLoading: false,
                }));
            }).catch((error) => {
                console.warn(`Map geometry cache unavailable, falling back to runtime build: ${error.message}`);
                if (!cancelled) {
                    setAdminRegionDataState((currentState) => ({
                        ...currentState,
                        geometryCacheLoading: false,
                    }));
                }
            });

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

    useEffect(() => {
        rotationRef.current = rotation;
    }, [rotation]);

    const territoryCatalog = useMemo(() => {
        if (!adminRegionDataState.featureCollection10m) {
            return null;
        }

        if (adminRegionDataState.geometryCache?.catalog) {
            return buildTerritoryCatalogFromCache(
                adminRegionDataState.featureCollection10m,
                adminRegionDataState.geometryCache.catalog,
            );
        }

        if (adminRegionDataState.geometryCacheLoading) {
            return null;
        }

        return buildTerritoryCatalog(adminRegionDataState.featureCollection10m);
    }, [
        adminRegionDataState.featureCollection10m,
        adminRegionDataState.geometryCache,
        adminRegionDataState.geometryCacheLoading,
    ]);

    useEffect(() => {
        if (territoryCatalog) {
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

        if (!isInteracting) {
            setIsInteracting(true);
        }

        if (interactionTimeoutRef.current !== null) {
            window.clearTimeout(interactionTimeoutRef.current);
        }

        interactionTimeoutRef.current = window.setTimeout(() => {
            interactionTimeoutRef.current = null;
            setIsInteracting(false);
        }, 140);

        if (animationFrameRef.current !== null) {
            return;
        }

        animationFrameRef.current = window.requestAnimationFrame(() => {
            animationFrameRef.current = null;
            const nextRotation = rotationRef.current;
            startTransition(() => {
                setRotation(nextRotation);
            });
        });
    }, [isInteracting]);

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
        setIsInteracting(false);
        startTransition(() => {
            setRotation(nextRotation);
        });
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
            focusOnLonLat,
            geometryCache: adminRegionDataState.geometryCache,
            isInteracting,
            loading: adminRegionDataState.loading || !territoryCatalog,
            rotateBy,
            rotation,
            territoryCatalog,
        }}>
            {children}
        </TerritoryGeometryContext.Provider>
    );
};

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
