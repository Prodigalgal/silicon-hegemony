/* src/context/TerritoryGeometryContext.jsx */
import React, { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Box, CircularProgress } from '@mui/material';
import { buildTerritoryCatalog, setTerritoryCatalog } from '../game/territoryCatalog';

const TerritoryGeometryContext = createContext(null);

// eslint-disable-next-line react-refresh/only-export-components
export const useTerritoryGeometryContext = () => {
    const context = useContext(TerritoryGeometryContext);
    if (!context) throw new Error('Context Error');
    return context;
};

export const TerritoryGeometryProvider = ({ children }) => {
    const [adminRegionDataState, setAdminRegionDataState] = useState({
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
        const loadData = async () => {
            try {
                const response10m = await fetch('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson');
                if (!response10m.ok) {
                    throw new Error('Failed to fetch 10m admin region map data');
                }

                const featureCollection10m = await response10m.json();
                setAdminRegionDataState({
                    featureCollection10m,
                    loading: false,
                    error: null,
                });
            } catch (error) {
                console.error(error);
                setAdminRegionDataState({
                    featureCollection10m: null,
                    loading: false,
                    error,
                });
            }
        };

        loadData();
    }, []);

    useEffect(() => {
        rotationRef.current = rotation;
    }, [rotation]);

    const territoryCatalog = useMemo(() => {
        if (!adminRegionDataState.featureCollection10m) {
            return null;
        }

        return buildTerritoryCatalog(adminRegionDataState.featureCollection10m);
    }, [adminRegionDataState.featureCollection10m]);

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

    useEffect(() => () => {
        if (animationFrameRef.current !== null) {
            window.cancelAnimationFrame(animationFrameRef.current);
        }

        if (interactionTimeoutRef.current !== null) {
            window.clearTimeout(interactionTimeoutRef.current);
        }
    }, []);

    if (adminRegionDataState.loading) {
        return (
            <Box sx={{ height: '100vh', display: 'flex', justifyContent: 'center', alignItems: 'center', color: 'white' }}>
                <CircularProgress />&nbsp;INITIALIZING GLOBE MAP...
            </Box>
        );
    }

    if (adminRegionDataState.error) {
        return <Box sx={{ color: 'red', p: 4 }}>Map Error: {adminRegionDataState.error.message}</Box>;
    }

    return (
        <TerritoryGeometryContext.Provider value={{
            isInteracting,
            rotateBy,
            rotation,
            territoryCatalog,
        }}>
            {children}
        </TerritoryGeometryContext.Provider>
    );
};

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function normalizeLongitude(value) {
    let normalized = value % 360;

    if (normalized > 180) normalized -= 360;
    if (normalized < -180) normalized += 360;

    return normalized;
}
