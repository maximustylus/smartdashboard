/**
 * "ONE THING TO CHANGE" ON THE FORM: nine set choices, still optional.
 * Runner: Vitest.  Run: npm test
 *
 * The owner's decision, 2026-12-26. It was an empty typing box. The choice is stored in
 * English whichever language is on screen, exactly as the chat stores it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CHANGE_CHIPS } from '../data/perceptionCopy';
import { saveProgress, loadProgress } from '../utils/assessmentSession';

vi.mock('../utils/telemetry', () => ({ recordTelemetry: vi.fn(), recordEventTelemetry: vi.fn() }));

import ConventionalForm from './ConventionalForm';

const saved = () => loadProgress('form').answers.improve;
const openAtThirdPage = (lang, answers = {}) => {
    localStorage.setItem('nexus_language', lang);
    saveProgress('form', { step: 2, answers: { aware: true, referred: false, rating: 'About the same', ...answers } });
    return render(<MemoryRouter><ConventionalForm /></MemoryRouter>);
};

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.matchMedia = window.matchMedia || (() => ({ matches: false }));
});
afterEach(cleanup);

describe('the form offers the nine choices', () => {
    it.each(['en', 'ms', 'zh', 'ta'])('%s: all nine are shown, and the English is kept', async (lang) => {
        const { container } = openAtThirdPage(lang);
        await screen.findByText(CHANGE_CHIPS[lang][0]);
        expect(container.querySelector('textarea')).toBeNull();
        CHANGE_CHIPS[lang].forEach((label, i) => {
            fireEvent.click(screen.getByLabelText(label));
            expect(saved()).toBe(CHANGE_CHIPS.en[i]);
        });
    });

    it('is optional: the page can be left without it, and a second tap clears it', async () => {
        openAtThirdPage('en');
        const next = screen.getByRole('button', { name: /next/i });
        expect(next.disabled).toBe(false);
        const choice = await screen.findByLabelText('Lower cost');
        fireEvent.click(choice);
        expect(saved()).toBe('Lower cost');
        fireEvent.click(screen.getByLabelText('Lower cost'));
        expect(saved()).toBe('');
        expect(next.disabled).toBe(false);
    });
});
