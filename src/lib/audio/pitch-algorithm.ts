/**
 * Core pitch detection algorithms.
 *
 * Pure functions operating on audio buffers — no class state, no DOM APIs.
 * This makes them easy to test and portable (e.g. to an AudioWorklet).
 */

/**
 * YIN pitch detection algorithm.
 *
 * Takes a pre-allocated `yinBuffer` (half the length of `buffer`) to avoid
 * per-frame heap allocations.  Returns the detected frequency in Hz or `null`
 * if no clear pitch is found.
 *
 * @param buffer   - Time-domain audio samples
 * @param yinBuffer - Pre-allocated scratch buffer (length ≥ ⌊buffer.length / 2⌋)
 * @param sampleRate - Audio sample rate in Hz
 * @param threshold  - YIN threshold (0.1–0.3, lower = more sensitive)
 * @param confidenceOut - Optional pre-allocated receiver for the YIN
 *   confidence (0–1, 1 − normalized difference at the chosen tau). Lets the
 *   mobile companion send honest clarity values (R65) without any extra
 *   allocation or a second pass.
 */
export function yinPitchDetection(
  buffer: Float32Array<ArrayBufferLike>,
  yinBuffer: Float32Array,
  sampleRate: number,
  threshold: number = 0.15,
  confidenceOut?: { value: number },
): number | null {
  const yinBufferLength = yinBuffer.length;

  // Compute difference function
  for (let tau = 0; tau < yinBufferLength; tau++) {
    yinBuffer[tau] = 0;
    for (let i = 0; i + tau < buffer.length; i++) {
      const delta = buffer[i] - buffer[i + tau];
      yinBuffer[tau] += delta * delta;
    }
  }

  // Cumulative mean normalized difference function
  yinBuffer[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau < yinBufferLength; tau++) {
    runningSum += yinBuffer[tau];
    yinBuffer[tau] *= tau / runningSum;
  }

  // Find the first tau where the value is below threshold
  let tauEstimate = -1;
  for (let tau = 2; tau < yinBufferLength; tau++) {
    if (yinBuffer[tau] < threshold) {
      while (tau + 1 < yinBufferLength && yinBuffer[tau + 1] < yinBuffer[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  if (tauEstimate === -1) {
    if (confidenceOut) confidenceOut.value = 0;
    return null;
  }

  // R65 — YIN confidence at the chosen tau (1 − d′): high = very periodic
  // tone. Written into the optional receiver BEFORE interpolation so early
  // returns keep the caller's last value consistent (0 on no-tone).
  if (confidenceOut) confidenceOut.value = Math.max(0, Math.min(1, 1 - yinBuffer[tauEstimate]));

  // Parabolic interpolation for better accuracy
  let betterTau: number;
  const x0 = tauEstimate < 1 ? tauEstimate : tauEstimate - 1;
  const x2 = tauEstimate + 1 < yinBufferLength ? tauEstimate + 1 : tauEstimate;

  if (x0 === tauEstimate) {
    betterTau = yinBuffer[tauEstimate] <= yinBuffer[x2] ? tauEstimate : x2;
  } else if (x2 === tauEstimate) {
    betterTau = yinBuffer[tauEstimate] <= yinBuffer[x0] ? tauEstimate : x0;
  } else {
    const s0 = yinBuffer[x0];
    const s1 = yinBuffer[tauEstimate];
    const s2 = yinBuffer[x2];
    const denominator = 2 * s1 - s2 - s0;
    betterTau = Math.abs(denominator) < 1e-10
      ? tauEstimate
      : tauEstimate + (s2 - s0) / (2 * denominator);
  }

  return sampleRate / betterTau;
}

/**
 * R118 — full-rate tau refinement around a coarse frequency estimate.
 *
 * Stage 2 of the two-stage YIN pipeline: stage 1 (yinPitchDetection on the
 * decimated ~12 kHz signal) locates the period coarsely; this function
 * recomputes the difference function at the ORIGINAL sample rate in a narrow
 * ±6-tau window around that estimate, so the final frequency keeps EXACTLY
 * the sample-precision of the pre-R118 4096@full-rate YIN (±0.37 semitone
 * steps before interpolation at C6) instead of the coarser decimated grid
 * (±1.1 semitones at C6). Quality parity, at ~13 candidate taus instead of
 * the full O(window²) sweep.
 *
 * @param buffer      - Full-rate time-domain samples (analyser window)
 * @param coarseFreq  - Stage-1 frequency estimate in Hz (same signal)
 * @param sampleRate  - Full audio sample rate in Hz
 * @param minFrequency - Lowest frequency of interest (clamps the tau search)
 * @param maxFrequency - Highest frequency of interest (clamps the tau search)
 * @param scratch     - Pre-allocated receiver for the candidate d'(tau) values
 *                      (length ≥ 15) — avoids per-frame heap allocations.
 * @returns Refined frequency in Hz, or `null` if the coarse estimate cannot
 *          be evaluated in the given window (caller falls back to coarse).
 */
export function refineTauAtFullRate(
  buffer: Float32Array<ArrayBufferLike>,
  coarseFreq: number,
  sampleRate: number,
  minFrequency: number,
  maxFrequency: number,
  scratch: Float32Array,
): number | null {
  const tauF = sampleRate / coarseFreq;
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFrequency));
  const tauMax = Math.min(Math.floor(buffer.length / 2), Math.ceil(sampleRate / minFrequency));
  const lo = Math.max(tauMin, Math.round(tauF) - 6);
  const hi = Math.min(tauMax, Math.round(tauF) + 6);
  // Need at least 3 candidate taus for a stable minimum + interpolation.
  if (hi - lo < 2) return null;

  // Normalized difference d'(tau) = d(tau) / (N - tau) at each candidate.
  // (The 1/(N-tau) length normalization makes adjacent taus comparable —
  // raw d(tau) shrinks with tau and would bias the minimum downward.)
  let bestTau = -1;
  let bestVal = Infinity;
  let bestIdx = -1;
  let idx = 0;
  for (let tau = lo; tau <= hi; tau++, idx++) {
    let sum = 0;
    const n = buffer.length - tau;
    for (let i = 0; i < n; i++) {
      const delta = buffer[i] - buffer[i + tau];
      sum += delta * delta;
    }
    const norm = sum / n;
    scratch[idx] = norm;
    if (norm < bestVal) {
      bestVal = norm;
      bestTau = tau;
      bestIdx = idx;
    }
  }

  // Parabolic interpolation around the minimum (same vertex formula as
  // yinPitchDetection, applied to d' — locally d' and the CMNDF differ only
  // by a smooth monotone scaling, so the vertex estimate is equivalent).
  let betterTau: number;
  const x0Idx = bestIdx > 0 ? bestIdx - 1 : bestIdx;
  const x2Idx = bestIdx < idx - 1 ? bestIdx + 1 : bestIdx;
  if (x0Idx === x2Idx) {
    betterTau = bestTau;
  } else {
    const s0 = scratch[x0Idx];
    const s1 = scratch[bestIdx];
    const s2 = scratch[x2Idx];
    const denominator = 2 * s1 - s2 - s0;
    betterTau = Math.abs(denominator) < 1e-12
      ? bestTau
      : bestTau + (s2 - s0) / (2 * denominator);
    // Guard against pathological interpolation overshoot outside [lo, hi].
    if (!Number.isFinite(betterTau) || betterTau < lo || betterTau > hi) {
      betterTau = bestTau;
    }
  }

  return sampleRate / betterTau;
}

/**
 * Calculate pitch clarity (0–1) via autocorrelation at the detected period.
 *
 * High clarity means the audio is very periodic (pure tone); low clarity
 * means noisy / aperiodic sound.
 */
export function calculateClarity(
  buffer: Float32Array<ArrayBufferLike>,
  frequency: number,
  sampleRate: number,
): number {
  const period = Math.round(sampleRate / frequency);
  let correlation = 0;
  let energy = 0;

  for (let i = 0; i < buffer.length - period; i++) {
    correlation += buffer[i] * buffer[i + period];
    energy += buffer[i] * buffer[i];
  }

  if (energy === 0) return 0;
  return Math.min(1, Math.abs(correlation / energy));
}
