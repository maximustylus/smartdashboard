/**
 * ==============================================================================
 * CLINICAL ANSWER PARSER — `AC5`: exported, imported, and finally unit-testable
 * ==============================================================================
 *
 * This lived inside `AuraChat.jsx` as a module-level `const` that was never
 * exported — so the four test files that name `AuraChat` all read the FILE AS
 * TEXT and asserted on regexes, because importing the component drags in jsPDF
 * and html2canvas. Source scanning proves a string is present; it cannot prove
 * a number is right, which is `AC5` and is how `AC1`, `AC2` and `AC15` survived
 * inside eleven untested lines for weeks.
 *
 * Everything word-level lives in `clinicalFlags.js` (tested); everything
 * postal lives in `postalSectors.js` (tested). This module is the ASSEMBLY —
 * which raw answer feeds which parser, and what the result object is called —
 * and now the assembly is testable too. The body moved VERBATIM from
 * `AuraChat.jsx`; the annotations moved with it because they are about these
 * lines, not about the chat.
 */
import { toSector } from './singapore/postalSectors';
import { measurementResults, toStorableMeasurements } from './measurementAnswers';
import {
  matchesSymptom, matchesCondition, matchesFinancialBarrier, matchesSocialIsolation,
  matchesPsychologicalDistress, matchesCopingWithStress, matchesCaregiverStrain, matchesFoodInsecurity,
  matchesIncomeInadequacy, matchesOneToTwoRoomRental,
  parseAgeBand, exactAge, isSixtyPlusPerson,
  matchesFemale, matchesMale,
  parseFallsAnswer, parseHealthierSg,
  parsePavsDays, parsePavsMinutes,
} from './clinicalFlags';
import { storableOrUnknown, storablePerception, storablePreviousId } from './recognisedAnswers';

export const parseClinicalData = (raw) => {
  // PAVS — Q0 days, Q1 minutes
  const daysStr  = (raw.pavs_days || '').toLowerCase();
  const minsStr  = (raw.pavs_mins  || '').toLowerCase();

  /*
   * ⚠️ THE LADDER MOVED TO `clinicalFlags.js` AND IS NOW TESTED — `AC1` `AC2` `AC15`.
   *
   * It lived here, inside a module-level `const` that is not exported, so it could
   * not be unit-tested without a React tree. `COMMUNITY_TODO.md` P4.3 has had
   * "`parseClinicalData` has no tests" OPEN for weeks, and three defects sat in
   * these eleven lines the whole time:
   *
   *   AC1   `includes('20')` ate every three-digit answer containing "20", so a
   *         typed "120 minutes" scored 15 and a five-day two-hour exerciser was
   *         recorded at 75 min/wk and routed to a BEGINNER programme.
   *   AC2   the digit fallback meant "daily" scored 0 days and "about an hour"
   *         scored 0 minutes — CP1's defect, one layer upstream.
   *   AC15  `includes('60 min')` was tested FIRST, and "45–60 mins" contains it,
   *         so that tapped chip scored 65 where the form's table says 52.
   *
   * The parsers are pure, exported and asserted against `ConventionalForm`'s own
   * midpoint tables, so the two pathways cannot drift while they remain separate.
   */
  const daysN = parsePavsDays(daysStr);
  const minsN = parsePavsMinutes(minsStr);

  const pavsScore    = Math.round(daysN * minsN); 
  const pavsDays     = daysN;
  const pavsMinutes  = daysN === 0 ? 0 : minsN;

  // Strength
  const strStr      = (raw.strength || '').toLowerCase();
  /*
    The first whole number from 1 to 7, capped at 3 because the chips stop at
    "3+". Until 2026-09-24 this looked for the text '3+', so the Chinese chip
    「每周 3 天以上」 (no plus sign) scored 0 and added a risk point. A number
    outside 1 to 7 is not a count of days ("20 minutes") and scores 0, as before.
  */
  const strDigits    = strStr.match(/\d+/);
  const strN         = strDigits ? parseInt(strDigits[0], 10) : 0;
  const strengthDays = strN >= 1 && strN <= 7 ? Math.min(strN, 3) : 0;

  // Medical safety
  const medStr      = (raw.medical || '').toLowerCase();
  const symptomFlag = matchesSymptom(medStr);
  const medFlag     = matchesCondition(medStr);

  // SDOH — Financial
  const barrStr      = (raw.barriers || '').toLowerCase();
  /*
    ⚠️ TWO SOURCES, AS IN THE FORM, AND THE SECOND ONE WAS MISSING HERE. The form
       has always read `incomeAdequacy === 'Inadequate'` alongside the access
       barriers; the chat never asked the question, so a resident who said their
       income did not cover the month was flagged for financial strain through
       one front door and not the other. Same screening, same person, different
       result. `income_adequacy` is now asked in both.
  */
  const sdohFinancial = matchesFinancialBarrier(barrStr)
    || matchesIncomeInadequacy((raw.income_adequacy || '').toLowerCase());

  // SDOH — Social 
  const socialStr    = (raw.social || '').toLowerCase();
  const sdohSocial   = matchesSocialIsolation(socialStr);

  // SDOH — Psychological 
  const wellStr      = (raw.wellbeing || '').toLowerCase();
  const sdohPsychological = matchesPsychologicalDistress(wellStr) && !matchesCopingWithStress(wellStr);
  // Its own domain as well as a distress signal — see `matchesCaregiverStrain`.
  const caregiverStrain   = matchesCaregiverStrain(wellStr);

  // Falls & function — asked of the 60+ cohort only, so `asked: false` here means
  // "not applicable or not translated", NEVER "no falls".
  /*
    ⚠️ THE SAME GATE THE FORM USES (`CP34`). The chat cannot reach a stale falls
       answer today, because it asks the age first and offers no way back — but that
       is conversational ordering, which is an assumption, not an invariant, and
       `DOMAIN_CONFIG` now carries a comment saying the order is safe to change.
       One pathway fixed and the other left relying on habit is how the two drift
       apart again. Symmetry is the point.
  */
  const falls = parseFallsAnswer(isSixtyPlusPerson(raw) ? raw.falls : '');
  // `null` for both "not sure" and "not asked" — the portal does not know, and
  // that must not be read as "not enrolled".
  const healthierSgEnrolled = parseHealthierSg(raw.healthier_sg);

  // Demographics
  const demoStr = (raw.demographics || '').toLowerCase();
  let gender = 'Unknown';
  // Female is tested first because `male` is a substring of `female`; the
  // matchers are word-bounded now, but the order is load-bearing for the
  // non-Latin terms and is kept deliberately.
  if (matchesFemale(demoStr))       gender = 'Female';
  else if (matchesMale(demoStr))    gender = 'Male';

  /**
   * ⚠️ ONE PARSER, SHARED WITH THE FALLS GATE AND THE FORM. This was three
   *    `includes` calls that only recognised the chip text, so a typed age became
   *    `Unknown` — losing the falls screen AND both 60+ CTA tiers, since
   *    `selectCTA` branches on this value.
   *
   * ⚠️ THE AGE NOW ARRIVES IN ITS OWN ANSWER, and `demographics` is the fallback
   *    rather than the source. `P9` moved it, because the strength references are
   *    cut in five-year bands and "60+" cannot be narrowed back down. The band is
   *    still derived, because `selectCTA`, `calculateRiskScore` and the resource
   *    plan all branch on it and none of them should learn a new shape for this.
   *
   *    Reading `demographics` alone here would have returned `Unknown` for every
   *    resident from the moment that question became "are you male or female" —
   *    silently costing the 60+ CTA tiers for the entire cohort. The fallback is
   *    what keeps a record collected before this change readable afterwards.
   */
  const ageYears = exactAge(raw);
  const age = ageYears !== null ? parseAgeBand(String(ageYears)) : parseAgeBand(demoStr);

  // NEW: Ethnicity & Housing Type
  // The choice on offer, or `Other`: typed words are read for the flags and not
  // kept. See `recognisedAnswers.js`.
  const ethnicity = storableOrUnknown('ethnicity', raw.ethnicity);
  const housingType = storableOrUnknown('housing_type', raw.housing_type);
  /**
   * ⚠️ THE FORM DERIVED THIS AND THE CHAT DID NOT — and nothing consumed it in
   *    either. The evidence page tells the public that housing is used as a social
   *    risk proxy ("1–2 Room HDB"), so it was a claim with no mechanism behind it,
   *    the same shape as the retention notice before `expireCommunityAssessments`.
   *    Now derived in both pathways and routed in `communityServices.js`.
   */
  // ⚠️ FROM THE PERSON'S OWN WORDS, NOT FROM `housingType`. "1-2 Room HDB" typed by
  //    hand is not a chip, so it is stored as `Other`; it must still raise the flag.
  const sdohHousing = matchesOneToTwoRoomRental(raw.housing_type);

  // Location
  // ⚠️ A REAL SECTOR OR `null` — NEVER '00'. `toSector` validates against the 81
  //    live Singapore sectors and rejects anything that is not a postal code, so a
  //    chip label, a typo or a refusal all come back as `null` and stay unknown all
  //    the way to the result. The old code produced the string '00', which is not a
  //    sector, and the cluster lookup resolved it to one particular cluster as
  //    though it were a place.
  const postalSector = toSector(raw.postal_code);

  // Continuity
  const foodStr        = (raw.food_insecurity || '').toLowerCase();
  const sdohFoodInsecure = matchesFoodInsecurity(foodStr);

  // Only something in the shape NEXUS mints. This box took any text, so an NRIC typed
  // into it was stored as an ID.
  const previousId = storablePreviousId(raw.previous_id);

  /*
    ── The two strength measurements, `P9` ────────────────────────────────────

    ⚠️ TWO SHAPES, AND THE DIFFERENCE IS A PRIVACY BOUNDARY, NOT A STYLE CHOICE.

       `functional`         the full results, INCLUDING the kilograms and the
                            repetitions. For the resident's own screen only.
                            `telemetry.js` strips this field by name before writing.
       `functionalStorable` bands and provenance, nothing continuous. This is what
                            may be aggregated.

    ⚠️ NEITHER FEEDS `calculateRiskScore`. `CD20`, following the `falls` precedent:
       charging somebody a deficit for not owning a dynamometer penalises exactly
       the cohort this portal exists for. Skipping both changes nothing.
  */
  const functional = measurementResults({
    gripAnswer: raw.grip_kg,
    stsAnswer: raw.sit_to_stand,
    settingAnswer: raw.measure_setting,
    ageYears,
    sex: gender,
  });

  return {
    functional,
    functionalStorable: toStorableMeasurements(functional),
    pavsScore, pavsDays, pavsMinutes, strengthDays,
    symptomFlag, medFlag,
    sdohFinancial, sdohSocial, sdohPsychological, sdohFoodInsecure,
    caregiverStrain, sdohHousing,
    fallsCount: falls.falls, fallsRisk: falls.fallsRisk,
    fearOfFalling: falls.avoidsActivity, fallsAsked: falls.asked,
    healthierSgEnrolled,
    gender, age, ageYears, ethnicity, housingType, postalSector, previousId,
    psychoFlag: sdohPsychological,
    /*
      ⚠️ STORED, NOT SCORED. None of these five reaches `calculateRiskScore` or
         `selectCTA`, exactly as in the form, where they travel as `perception`
         in the telemetry payload. Kept in the same shape and under the same key
         so a rollup does not have to know which front door a record came from.

         `barriers` is repeated here because the form's block includes it; it is
         the same answer already scored above, not a second question.
    */
    perception: storablePerception({
      aware: raw.services_aware || null,
      referred: raw.ever_referred || null,
      rating: raw.service_rating || null,
      trust: raw.care_comfort || null,
      barriers: raw.barriers || null,
      improve: raw.one_change || null,
      incomeAdequacy: raw.income_adequacy || null,
    }),
  };
};
