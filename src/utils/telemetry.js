/**
 * ==============================================================================
 * COMMUNITY TELEMETRY — the public portal's only write
 * ==============================================================================
 *
 * Records one completed public health screening. The person writing it has no
 * account, has not signed in, and — until they reach the result page — has not been
 * shown anything about what is kept.
 *
 * ── WHY `clientReference` IS GONE ────────────────────────────────────────────
 *
 * This function used to attach `clientReference: navigator.userAgent` to every
 * record. `ResultPage.jsx` tells the public, in the "Data Governance and Privacy"
 * panel, that:
 *
 *     "All data collected through the NEXUS AURA system is de-identified at the
 *      point of capture … not linked to any identifiable personal information."
 *
 * A full user-agent string is a well-known browser-fingerprinting vector. Beside
 * the postal sector, age band, gender, RACE and housing type these records already
 * carry, it made that sentence untrue — and the panel is rendered on the RESULT
 * page, which is reached AFTER `recordTelemetry` has already run, so it was never
 * consent in the first place; it was a claim made after the fact.
 *
 * Nothing read the field. Grepping `clientReference` across the repository found
 * the write and nothing else. So it bought no debugging and cost the accuracy of a
 * privacy statement shown to members of the public about their own health data.
 *
 * ⚠️ WHAT IS STILL STORED IS NOT NOTHING, and removing one field did not make this
 *    anonymous. Sector + age band + gender + race + housing type remains a
 *    quasi-identifier set in a population this size. Making the notice true, rather
 *    than making the data match the notice, is the larger piece of work — it is
 *    written up in the community post-mortem and is not done here.
 *
 * ── FAILING SILENTLY IS DELIBERATE, AND IS ALSO A PROBLEM ────────────────────
 *
 * The catch swallows. A member of the public who has just spent four minutes on a
 * health assessment must still reach their result if the write fails, so throwing
 * here would be worse. But it means a rules change, an outage or a quota breach
 * produces NO signal anywhere — the pathway looks healthy and records nothing.
 * `firestore.rules` has a matching note; a denied write here is invisible by design.
 *
 * ── ⚠️ AND A CATCH DOES NOT PROTECT AGAINST A HANG. THIS IS THE `CP24` FIX. ──
 *
 * The promise above was AWAITED by both pathways before they navigated the person
 * to their result. A `catch` protects against `addDoc` REJECTING. `addDoc` does not
 * reject when the backend is unreachable — the Firestore SDK queues the write
 * locally and retries, and the promise simply never settles.
 *
 * So the protection this header described did not exist. Measured in headless
 * Chromium with `firestore.googleapis.com` blocked: the chat asked every question,
 * reached "Generating your personalised plan now…", and was STILL THERE 45 SECONDS
 * LATER. The form is the same construct, and its `finally { setBusy(false) }` never
 * ran either, so Submit stayed on "Processing…" — the state that file's own `FIX 4`
 * claims to have fixed. An ad blocker, a corporate network or patchy mobile data is
 * enough to produce it.
 *
 * `WRITE_DEADLINE_MS` is the fix, and it is here rather than at the two call sites
 * deliberately: a caller that forgets to bound this re-creates the defect, and
 * there will be more callers. The write is NOT cancelled when the deadline passes —
 * it stays queued in the SDK and flushes if connectivity returns, which within a
 * single-page app usually means it still lands. What is bounded is how long a
 * person waits to be told about their own health.
 */

import { db } from '../firebase';
import { loadEventMode, getSessionId } from './assessmentSession';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { toSector, UNKNOWN_SECTOR } from './singapore/postalSectors';
import {
    OTHER_ANSWER, PERCEPTION_STEPS, storableAnswer, storableOrUnknown, storablePreviousId, looksIdentifying,
} from './recognisedAnswers';

/**
 * How long a visitor may be kept waiting on a write that is not for their benefit.
 *
 * ⚠️ Short on purpose. This budget buys nothing for the person — the record is for
 *    population planning — so the only question is how long is tolerable before
 *    showing them their result anyway. A healthy write completes in well under
 *    this; anything longer is already a degraded network.
 */
export const WRITE_DEADLINE_MS = 1500;

/** A private sentinel, so a resolved value can never be mistaken for a timeout. */
const TIMED_OUT = Symbol('telemetry-write-deadline');

/**
 * Resolves with the promise's value, or with `onDeadline` once `ms` have passed —
 * whichever happens first. The underlying promise is left running.
 *
 * Its rejection is swallowed rather than left unhandled: after the deadline nobody
 * is awaiting it, and an unhandled rejection would surface in the console of a
 * member of the public as if something had broken on their device.
 */
const withDeadline = (promise, ms, onDeadline) => {
    let timer;
    const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(onDeadline), ms); });
    promise.catch(() => {});
    return Promise.race([promise.finally(() => clearTimeout(timer)), deadline]);
};

/**
 * ==============================================================================
 * ⚠️ FIELDS THAT MUST NEVER REACH FIRESTORE, STRIPPED HERE RATHER THAN AT EACH CALL
 * ==============================================================================
 *
 * The record this module writes already carries postal sector, age BAND, sex,
 * ethnicity and housing type. That combination is close enough to identifying
 * already; adding a whole-year age, or a grip figure in kilograms, closes the gap
 * for anybody who ran the session at which the measurement was taken.
 *
 * Both are computed and both belong on screen, in the resident's own report, on the
 * resident's own device. Neither belongs in an aggregate.
 *
 * ⚠️ THE STRIP HAPPENS INSIDE THIS FUNCTION ON PURPOSE. The obvious place is the
 *    call site, and that is exactly where it fails: `AuraChat` passes the WHOLE
 *    parsed object as `payload`, so every field anything ever adds to
 *    `parseClinicalData` ships by default, and it ships silently. `ageYears` did
 *    precisely that the day it was added, and nobody would have seen it. Enforcing
 *    it here means a caller cannot leak these by forgetting, because there is
 *    nothing for a caller to remember.
 *
 * ⚠️ THE SOURCE ALLOWLIST IS STILL THE PRIMARY GUARD. `toStorableMeasurements`
 *    builds the band record from named fields rather than by deletion. This is the
 *    second line, for the payloads that are whole objects rather than built ones.
 */
const NEVER_STORED = Object.freeze([
    // A precise age. The five-year band is what the rollup counts; the year exists
    // only to pick a reference row.
    'ageYears',
    // The display-only measurement results, which carry the raw kilograms and
    // repetitions. `functionalStorable` beside it is the band-only version and is
    // what may be written.
    'functional',
]);

/**
 * The longest string stored. `firestore.rules` refuses anything longer in
 * `community_assessments`, so text is trimmed here to the same length and the record
 * is still written. A typed answer is not kept at all: see `STORED_AS` below.
 */
export const MAX_STORED_TEXT = 500;

/**
 * ⚠️ THE LAST CHECK ON TYPED TEXT (owner, 2026-12-25). Both parsers already keep
 *    only the choices on offer; this repeats it by field name at the one place every
 *    record passes through, for the same reason `NEVER_STORED` lives here: a caller
 *    cannot leak a typed answer by forgetting. See `recognisedAnswers.js`.
 */
const STORED_AS = Object.freeze({
    ethnicity: (v) => storableOrUnknown('ethnicity', v),
    housingType: (v) => storableOrUnknown('housing_type', v),
    previousId: storablePreviousId,
    previousSessionId: storablePreviousId,
    ...Object.fromEntries(Object.entries(PERCEPTION_STEPS)
        .map(([field, step]) => [field, (v) => storableAnswer(step, v)])),
});

/** The app's own id. It can look like a phone number by chance and holds no answer. */
const APP_ID_FIELDS = Object.freeze(['sessionId']);

/** Deep copy with the fields above removed or reduced and text trimmed, whatever shape the payload has. */
const withoutIdentifyingDetail = (value) => {
    if (typeof value === 'string') {
        return looksIdentifying(value) ? OTHER_ANSWER : value.slice(0, MAX_STORED_TEXT);
    }
    if (Array.isArray(value)) return value.map(withoutIdentifyingDetail);
    if (value === null || typeof value !== 'object') return value;
    // Dates, timestamps and other non-plain objects pass through untouched: copying
    // them field by field would quietly destroy them.
    if (Object.getPrototypeOf(value) !== Object.prototype) return value;
    const out = {};
    Object.entries(value).forEach(([key, inner]) => {
        if (NEVER_STORED.includes(key)) return;
        if (APP_ID_FIELDS.includes(key)) { out[key] = inner; return; }
        out[key] = Object.hasOwn(STORED_AS, key) ? STORED_AS[key](inner) : withoutIdentifyingDetail(inner);
    });
    return out;
};

export const recordTelemetry = async (postalSector, payload) => {
    try {
        const assessmentData = {
            ...withoutIdentifyingDetail(payload),
            // ⚠️ `'--'`, NOT `'00'`. A person who did not give a usable postal
            //    sector must not be recorded as living in one. `'00'` is two digits
            //    and reads as a place — it was the old sentinel, and it flowed
            //    straight into the health-cluster lookup, which resolved it to one
            //    particular cluster. See `UNKNOWN_SECTOR`.
            postalSector: toSector(postalSector) ?? UNKNOWN_SECTOR,
            createdAt: serverTimestamp(),
        };

        // ⚠️ BOUNDED. See `WRITE_DEADLINE_MS` — an unreachable Firestore does not
        //    reject, it hangs, and this call is on the path to the person's result.
        const docRef = await withDeadline(
            addDoc(collection(db, 'community_assessments'), assessmentData),
            WRITE_DEADLINE_MS,
            TIMED_OUT,
        );

        if (docRef === TIMED_OUT) {
            console.warn(`[NEXUS Telemetry] Not acknowledged within ${WRITE_DEADLINE_MS}ms; `
                + 'still queued in the SDK. Continuing so the visitor reaches their result.');
            return false;
        }

        console.log('[NEXUS Telemetry] Recorded. Document ID:', docRef.id);
        return true;
    } catch (error) {
        // Swallowed on purpose — see the header. The visitor must reach their result.
        console.error('[NEXUS Telemetry] Transmission failed:', error);
        return false;
    }
};

/**
 * ==============================================================================
 * EVENT RECORDS — one row per thing that happened at an event stand
 * ==============================================================================
 *
 * Written to `event_records`, apart from `community_assessments`, so an event's
 * figures (residents through the gate, pathway, language, sector, PDFs,
 * links tapped) can be pulled on their own for a stakeholder deck with
 * `scripts/event-export.cjs`. No answers are stored here: only the action and
 * the few labels the rule lists. A no-op outside event mode, so no call site
 * needs to check. Bounded by the same deadline, and never on the path to a
 * result: callers do not await it.
 */
export const EVENT_RECORDS = 'event_records';

export const recordEventTelemetry = async (fields) => {
    const eventId = loadEventMode();
    if (!eventId) return false;
    try {
        const record = { eventId, sessionId: getSessionId(), ...fields, createdAt: serverTimestamp() };
        if ('postalSector' in record) record.postalSector = toSector(record.postalSector) ?? UNKNOWN_SECTOR;
        Object.keys(record).forEach((k) => { if (record[k] === undefined || record[k] === null) delete record[k]; });
        const ref = await withDeadline(addDoc(collection(db, EVENT_RECORDS), record), WRITE_DEADLINE_MS, TIMED_OUT);
        return ref !== TIMED_OUT;
    } catch (error) {
        console.warn('[NEXUS Event] Not recorded:', error?.message || error);
        return false;
    }
};
