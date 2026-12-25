import { useEffect, useState } from 'react';
import { readScribeFlag, SCRIBE_CHANGE_EVENT } from './auraScribe';

/** Is the animated AURA on? Follows the panel's switch without a reload. */
export function useScribeFlag() {
    const [on, setOn] = useState(readScribeFlag);
    useEffect(() => {
        const follow = (e) => setOn(e.detail);
        window.addEventListener(SCRIBE_CHANGE_EVENT, follow);
        return () => window.removeEventListener(SCRIBE_CHANGE_EVENT, follow);
    }, []);
    return on;
}
