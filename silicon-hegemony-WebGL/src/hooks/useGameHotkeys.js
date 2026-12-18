import { useEffect, useRef } from 'react';
import { resolveGameHotkeyAction } from './gameHotkeyResolver.js';

function isEditableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const tag = String(target.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
}

function isNativeSpaceTarget(target) {
    return Boolean(target?.closest?.('button, a[href], summary, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'));
}

export function useGameHotkeys({
    enabled = true,
    context = {},
    handlers = {},
}) {
    const latestRef = useRef({ context, handlers });
    latestRef.current = { context, handlers };

    useEffect(() => {
        if (!enabled || typeof window === 'undefined') return undefined;

        const onKeyDown = (event) => {
            if (event.defaultPrevented || event.isComposing) return;
            const activeEditable = isEditableTarget(event.target) || isEditableTarget(document.activeElement);
            const { context: ctx, handlers: hnd } = latestRef.current;
            const resolved = resolveGameHotkeyAction(
                {
                    key: event.key,
                    ctrlKey: event.ctrlKey,
                    metaKey: event.metaKey,
                    altKey: event.altKey,
                },
                {
                    ...ctx,
                    isTextInputFocused: activeEditable,
                    isNativeSpaceTarget: isNativeSpaceTarget(event.target) || isNativeSpaceTarget(document.activeElement),
                },
            );
            if (!resolved) return;

            if (resolved.preventDefault) {
                event.preventDefault();
            }
            hnd.onAction?.(resolved);
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [enabled]);
}
