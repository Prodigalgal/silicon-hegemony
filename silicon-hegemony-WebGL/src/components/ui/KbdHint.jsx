import React from 'react';

export default function KbdHint({ keys }) {
    if (!keys) return null;
    const label = Array.isArray(keys) ? keys.join('/') : String(keys);
    return (
        <kbd className="sh-kbd" aria-hidden="true">
            {label}
        </kbd>
    );
}
