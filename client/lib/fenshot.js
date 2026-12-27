// Fenshot 0.1.6 | MIT, SORTINO LABS S.R.L. | see notices.txt
window.Reader=(()=>{
/**
 * Chessboard detection in a screenshot. Pure TypeScript port of
 * chessboard_finder.py from Elucidation/tensorflow_chessbot (MIT).
 *
 * Input: grayscale image as Float32Array (0-255 values, row-major).
 * Output: board bounding box in image coordinates, or null when no
 * board-like gradient structure is found.
 *
 * Algorithm: image gradients split into +/- components, summed into
 * 1D "hough" responses per row and per column. Board edges produce
 * strong evenly spaced peaks; we find length-7+ arithmetic sequences
 * of peaks (the 7 inner lines of an 8x8 board), then pick the 7x7
 * sub-grid whose crop correlates best with an ideal checkerboard
 * kernel. Faithful to the python reference, validated against its
 * outputs in tests/unit/board-scan.test.ts.
 *
 * Deliberate deviation from the reference: its noise pre-gate
 * (std(hough)/length >= 8000 on both axes) is removed. The metric is
 * scale-dependent, so a page screenshot whose board spans only part
 * of a wide frame fails the gate even when the board peaks are
 * pristine (reddit-page-board.png in the test set). Measured against
 * the fixture corpus the gate rejected nothing the arithmetic
 * sequence search did not already reject.
 */
const PEAK_KEEP_RATIO = 0.2;
const MIN_SEQ_LEN = 7;
const ERR_PX = 5;
function max(arr, from, to) {
    let m = -Infinity;
    for (let i = from; i < to; i++)
        if (arr[i] > m)
            m = arr[i];
    return m;
}
/** np.gradient semantics: central differences, one-sided at edges. */
function gradientRows(img) {
    const { data, width, height } = img;
    const out = new Float32Array(width * height);
    for (let x = 0; x < width; x++) {
        out[x] = data[width + x] - data[x];
        const last = (height - 1) * width;
        out[last + x] = data[last + x] - data[last - width + x];
    }
    for (let y = 1; y < height - 1; y++) {
        for (let x = 0; x < width; x++) {
            out[y * width + x] = (data[(y + 1) * width + x] - data[(y - 1) * width + x]) / 2;
        }
    }
    return out;
}
function gradientCols(img) {
    const { data, width, height } = img;
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
        const row = y * width;
        out[row] = data[row + 1] - data[row];
        out[row + width - 1] = data[row + width - 1] - data[row + width - 2];
        for (let x = 1; x < width - 1; x++) {
            out[row + x] = (data[row + x + 1] - data[row + x - 1]) / 2;
        }
    }
    return out;
}
/** hough[i] = sum(positive part along axis) * sum(negative part along axis). */
function houghResponse(grad, width, height, axis) {
    const n = axis === "rows" ? height : width;
    const pos = new Float64Array(n);
    const neg = new Float64Array(n);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const g = grad[y * width + x];
            const i = axis === "rows" ? y : x;
            if (g > 0)
                pos[i] += g;
            else
                neg[i] -= g;
        }
    }
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++)
        out[i] = pos[i] * neg[i];
    return out;
}
/** Faithful port of nonmax_suppress_1d (including its edge quirks:
 *  strict < against the left window, <= against the right window). */
function nonmaxSuppress(arr, winsize = 5) {
    const out = Float64Array.from(arr);
    const n = arr.length;
    for (let i = 0; i < n; i++) {
        const left = i === 0 ? 0 : max(arr, Math.max(0, i - winsize), i);
        const right = i >= n - 2 ? 0 : max(arr, i + 1, Math.min(n - 1, i + winsize));
        if (arr[i] < left || arr[i] <= right)
            out[i] = 0;
    }
    return out;
}
/** All arithmetic sequences (within ERR_PX) of length >= MIN_SEQ_LEN. */
function getAllSequences(seq) {
    if (seq.length < MIN_SEQ_LEN)
        return [];
    const seqs = [];
    for (let i = 0; i < seq.length - 1; i++) {
        for (let j = i + 1; j < seq.length; j++) {
            let duplicate = false;
            for (const prev of seqs) {
                for (let k = 0; k < prev.length - 1; k++) {
                    if (seq[i] === prev[k] && seq[j] === prev[k + 1])
                        duplicate = true;
                }
            }
            if (duplicate)
                continue;
            const d = seq[j] - seq[i];
            if (d < ERR_PX)
                continue;
            const s = [seq[i], seq[j]];
            let n = s[s.length - 1] + d;
            for (;;) {
                let bestIdx = 0;
                let bestDist = Infinity;
                for (let k = 0; k < seq.length; k++) {
                    const dist = Math.abs(seq[k] - n);
                    if (dist < bestDist) {
                        bestDist = dist;
                        bestIdx = k;
                    }
                }
                if (bestDist >= ERR_PX)
                    break;
                n = seq[bestIdx];
                s.push(n);
                n = s[s.length - 1] + d;
            }
            if (s.length >= MIN_SEQ_LEN)
                seqs.push(s);
        }
    }
    return seqs;
}
/** Strip weakest edges until sequence is at most 9 long. */
function trimSequence(seq, vals) {
    let s = seq.slice();
    let v = vals.slice();
    if (s.length > 9) {
        while (s.length > 7) {
            if (v[0] > v[v.length - 1]) {
                s = s.slice(0, -1);
                v = v.slice(0, -1);
            }
            else {
                s = s.slice(1);
                v = v.slice(1);
            }
        }
    }
    return { seq: s, vals: v };
}
function median(arr) {
    const s = arr.slice().sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
/** Crop (zero-padded out of bounds) + nearest resize to 64x64,
 *  correlate against ideal checkerboard kernel.
 *
 *  SIGNED, deliberately: the kernel's +1 cells are the crop's corner
 *  parity, and a chessboard's corner squares (a8/h1 side) are the
 *  LIGHT squares in either orientation, so a correctly aligned crop
 *  correlates positive. A crop misaligned by an odd number of tiles
 *  inverts the parity and goes negative, which is what lets the
 *  arbitration reject one-tile-shifted boxes that abs() used to score
 *  as high as the truth (found via the marble-theme web-eval case:
 *  sparse position, confident read, every piece one file off). */
function checkerboardScore(img, x0, y0, x1, y1) {
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 0 || h <= 0)
        return 0;
    let score = 0;
    for (let ty = 0; ty < 64; ty++) {
        const sy = y0 + Math.floor((ty * h) / 64);
        for (let tx = 0; tx < 64; tx++) {
            const sx = x0 + Math.floor((tx * w) / 64);
            let px = 0;
            if (sx >= 0 && sx < img.width && sy >= 0 && sy < img.height) {
                px = img.data[sy * img.width + sx];
            }
            // kernel: +1 on (tile parity even), -1 odd, tiles are 8x8 px;
            // normalized by sqrt(64*64) = 64 like np.linalg.norm of +/-1 grid.
            const parity = (Math.floor(tx / 8) + Math.floor(ty / 8)) % 2 === 0 ? 1 : -1;
            score += (parity * px) / 64;
        }
    }
    return score;
}
/** How many candidate line sequences the one-axis reconstruction
 *  arbitrates between. Piece edges and adjacent UI lines can form a
 *  shifted arithmetic sequence whose peak values narrowly beat the true
 *  grid's; checkerboard correlation separates them reliably, so several
 *  candidates are kept instead of trusting peak strength alone. */
const MAX_CANDIDATE_SEQS = 5;
function rankedPeakSequences(hough) {
    const suppressed = nonmaxSuppress(hough);
    const peak = max(suppressed, 0, suppressed.length);
    if (peak <= 0)
        return [];
    const positions = [];
    const values = [];
    for (let i = 0; i < suppressed.length; i++) {
        const v = suppressed[i] / peak;
        if (v >= PEAK_KEEP_RATIO) {
            positions.push(i);
            values.push(v);
        }
    }
    const seqs = getAllSequences(positions);
    if (seqs.length === 0)
        return [];
    const valueAt = new Map(positions.map((p, i) => [p, values[i]]));
    const scored = seqs.map((seq) => {
        const vals = seq.map((p) => valueAt.get(p) ?? 0);
        const trimmed = trimSequence(seq, vals);
        return {
            candidate: { trimmed: trimmed.seq, full: seq },
            score: trimmed.vals.reduce((a, b) => a + b, 0) / trimmed.vals.length,
        };
    });
    scored.sort((a, b) => b.score - a.score);
    const unique = [];
    for (const { candidate } of scored) {
        if (!unique.some((u) => u.full.length === candidate.full.length && u.full.every((v, i) => v === candidate.full[i]))) {
            unique.push(candidate);
        }
        if (unique.length >= MAX_CANDIDATE_SEQS)
            break;
    }
    return unique;
}
/**
 * Grid-snap refinement candidate: the peak-sequence search can lock
 * onto an offset grid when the board texture itself is edge-rich
 * (hatched book diagrams put more gradient energy inside squares
 * than on the grid lines). Checkerboard correlation peaks at true
 * alignment on such boards, but is too crude to be trusted blindly
 * on photo-textured boards, so callers treat the snapped box as a
 * CANDIDATE alongside the raw one and let the tile classifier pick
 * the alignment with higher mean confidence (recognize.ts).
 */
function snapCorners(img, box) {
    const tile = (box.x1 - box.x0) / 8;
    const radius = Math.max(2, Math.round(tile / 3));
    let bestDx = 0;
    let bestDy = 0;
    let bestScore = -Infinity;
    const evalAt = (dx, dy) => {
        const score = checkerboardScore(img, box.x0 + dx, box.y0 + dy, box.x1 + dx, box.y1 + dy);
        if (score > bestScore) {
            bestScore = score;
            bestDx = dx;
            bestDy = dy;
        }
    };
    for (let dy = -radius; dy <= radius; dy += 2) {
        for (let dx = -radius; dx <= radius; dx += 2) {
            evalAt(dx, dy);
        }
    }
    const cx = bestDx;
    const cy = bestDy;
    for (let dy = cy - 2; dy <= cy + 2; dy++) {
        for (let dx = cx - 2; dx <= cx + 2; dx++) {
            evalAt(dx, dy);
        }
    }
    return { x0: box.x0 + bestDx, y0: box.y0 + bestDy, x1: box.x1 + bestDx, y1: box.y1 + bestDy };
}
/**
 * One-axis fallback: when the grid lines are clean on one axis but the
 * other axis's internal lines are drowned out (low square-contrast
 * boards where black pieces dump more gradient energy than the faint
 * grid, e.g. white/pale-blue themes), reconstruct the missing axis from
 * the good one. A chessboard is square, so the board's extent on the
 * weak axis equals 8 tiles of the good axis's spacing; slide that square
 * window along the weak axis and keep the position whose checkerboard
 * correlation is strongest. Returns null if nothing scores well, so this
 * cannot manufacture a board out of noise — checkerboardScore arbitrates.
 */
function reconstructSquareBoard(img, good, axis) {
    const tile = median(good.slice(1).map((v, i) => v - good[i]));
    if (!(tile > 0))
        return null;
    // The good-axis sequence is ambiguous: its lines can be the 7 INNER
    // grid lines (extent = one tile beyond each end), can include one or
    // both OUTER edges, or can include phantom lines from adjacent UI.
    // Enumerate the same candidates the two-axis path considers: every
    // 7-line sub-grid padded by one tile, plus the whole span read as
    // outer-edge-to-outer-edge. Checkerboard correlation arbitrates.
    const gA = Math.round(good[0]);
    const gB = Math.round(good[good.length - 1]);
    if (gB - gA <= 0)
        return null;
    const pad = Math.round(tile);
    const extents = [[gA, gB]];
    for (let k = 0; k + 7 <= good.length; k++) {
        const e = [Math.round(good[k]) - pad, Math.round(good[k + 6]) + pad];
        if (!extents.some(([a, b]) => Math.abs(a - e[0]) <= 2 && Math.abs(b - e[1]) <= 2)) {
            extents.push(e);
        }
    }
    const limit = axis === "x" ? img.height : img.width;
    let best = null;
    let bestScore = -Infinity;
    for (const [eA, eB] of extents) {
        const span = eB - eA;
        const step = Math.max(2, Math.round(tile / 8));
        for (let start = -span; start <= limit; start += step) {
            const wA = start;
            const wB = start + span;
            const box = axis === "x"
                ? { x0: eA, y0: wA, x1: eB, y1: wB }
                : { x0: wA, y0: eA, x1: wB, y1: eB };
            const score = checkerboardScore(img, box.x0, box.y0, box.x1, box.y1);
            if (score > bestScore) {
                bestScore = score;
                best = box;
            }
        }
    }
    return best ? { box: best, score: bestScore } : null;
}
/** One-axis fallback across ALL candidate line sequences of the good
 *  axis: a shifted sequence can out-score the true grid on raw peak
 *  strength, so every candidate is reconstructed (from its FULL
 *  untrimmed line list) and the checkerboard correlation picks the
 *  winner. */
function reconstructFromCandidates(img, candidates, axis) {
    let best = null;
    let bestScore = -Infinity;
    for (const { full } of candidates) {
        const r = reconstructSquareBoard(img, full, axis);
        if (r && r.score > bestScore) {
            bestScore = r.score;
            best = r.box;
        }
    }
    return best;
}
/** A negative checkerboard correlation on the chosen box means its
 *  parity is inverted: the grid was found but placed an odd number of
 *  tiles off (an outer edge displacing an inner line in the peak
 *  sequence shifts the whole box by one tile). The true box is then
 *  one tile away in one direction; try all four and keep the best
 *  positive. Found via the marble-theme web-eval case: sparse
 *  position over low-contrast texture, every piece read one file off
 *  at high confidence. */
function repairParity(img, box) {
    const score = checkerboardScore(img, box.x0, box.y0, box.x1, box.y1);
    if (score >= 0)
        return box;
    const tile = Math.round((box.x1 - box.x0) / 8);
    let best = box;
    let bestScore = score;
    const shifts = [
        [tile, 0],
        [-tile, 0],
        [0, tile],
        [0, -tile],
    ];
    for (const [sx, sy] of shifts) {
        const c = { x0: box.x0 + sx, y0: box.y0 + sy, x1: box.x1 + sx, y1: box.y1 + sy };
        const s = checkerboardScore(img, c.x0, c.y0, c.x1, c.y1);
        if (s > bestScore) {
            bestScore = s;
            best = c;
        }
    }
    return best;
}
/** Box blur (edges clamped), two separable passes. */
function boxBlur(img, radius) {
    const { width: w, height: h, data } = img;
    const span = 2 * radius + 1;
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
        const row = y * w;
        let acc = 0;
        for (let x = -radius; x <= radius; x++)
            acc += data[row + Math.min(w - 1, Math.max(0, x))];
        for (let x = 0; x < w; x++) {
            tmp[row + x] = acc / span;
            acc += data[row + Math.min(w - 1, x + radius + 1)] - data[row + Math.max(0, x - radius)];
        }
    }
    for (let x = 0; x < w; x++) {
        let acc = 0;
        for (let y = -radius; y <= radius; y++)
            acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
        for (let y = 0; y < h; y++) {
            out[y * w + x] = acc / span;
            acc += tmp[Math.min(h - 1, y + radius + 1) * w + x] - tmp[Math.max(0, y - radius) * w + x];
        }
    }
    return { data: out, width: w, height: h };
}
/** Where in a tile its background shows: near the four corners, which
 *  pieces (drawn centered) do not reach. */
const BACKGROUND_SAMPLES = [
    [0.16, 0.16],
    [0.84, 0.16],
    [0.16, 0.84],
    [0.84, 0.84],
];
/** Background brightness of one tile: the median of small patches at its
 *  corners. Null when the tile lies mostly outside the image. */
function tileBackground(img, x, y, tw, th, patch) {
    const vals = [];
    for (const [fx, fy] of BACKGROUND_SAMPLES) {
        const cx = Math.round(x + fx * tw);
        const cy = Math.round(y + fy * th);
        let sum = 0;
        let n = 0;
        for (let py = Math.max(0, cy - patch); py <= Math.min(img.height - 1, cy + patch); py++) {
            for (let px = Math.max(0, cx - patch); px <= Math.min(img.width - 1, cx + patch); px++) {
                sum += img.data[py * img.width + px];
                n++;
            }
        }
        if (n)
            vals.push(sum / n);
    }
    return vals.length < 2 ? null : median(vals);
}
/**
 * How much a box looks like a chessboard, whatever stands on it: the
 * Pearson correlation (-1..1) between the 64 tile backgrounds and the
 * chessboard colouring. A box on a real board scores high in any theme;
 * a box that hangs off the board, or sits at the wrong scale, mixes page
 * background into the tiles and scores low. Patches average over a few
 * pixels, so hatched dark squares read as their mean grey.
 */
function boardness(img, box) {
    const tw = (box.x1 - box.x0) / 8;
    const th = (box.y1 - box.y0) / 8;
    if (tw < 6 || th < 6)
        return -1;
    const patch = Math.max(1, Math.round(tw / 10));
    const backgrounds = [];
    const colours = [];
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const bg = tileBackground(img, box.x0 + c * tw, box.y0 + r * th, tw, th, patch);
            if (bg === null)
                continue;
            backgrounds.push(bg);
            colours.push((r + c) % 2 === 0 ? 1 : -1);
        }
    }
    if (backgrounds.length < 48)
        return -1;
    const meanBg = backgrounds.reduce((a, b) => a + b, 0) / backgrounds.length;
    const meanCol = colours.reduce((a, b) => a + b, 0) / colours.length;
    let cov = 0;
    let varBg = 0;
    let varCol = 0;
    for (let i = 0; i < backgrounds.length; i++) {
        cov += (backgrounds[i] - meanBg) * (colours[i] - meanCol);
        varBg += (backgrounds[i] - meanBg) ** 2;
        varCol += (colours[i] - meanCol) ** 2;
    }
    return varBg > 0 && varCol > 0 ? cov / Math.sqrt(varBg * varCol) : 0;
}
/** Blur radii for the second look. The right one depends on the hatch
 *  period, which depends on scale: measured on the benchmark, 1 to 4 px
 *  between them find hatched boards from 110 to 200 dpi and chess.com's
 *  newspaper board; 6 px added nothing. */
const BLUR_RADII = [1, 2, 3, 4];
/** Above this size the second look runs at half resolution: tiles are
 *  large enough to stand the coarser grid, and a page with no board on it
 *  (the extension's whole-tab scan) costs a quarter as much. Halving is
 *  itself a 2x2 blur, so the radii shrink with it. */
const HALF_RES_ABOVE = 1000;
const HALF_RES_BLUR_RADII = [0, 1, 2];
/** A second-look box must be square within this fraction... */
const MAX_ASPECT_ERROR = 0.08;
/** ...and look like a board at least this much (boardness). */
const MIN_BOARDNESS = 0.5;
function sameBox(a, b) {
    return (Math.abs(a.x0 - b.x0) <= 1 && Math.abs(a.y0 - b.y0) <= 1 && Math.abs(a.x1 - b.x1) <= 1 && Math.abs(a.y1 - b.y1) <= 1);
}
/** Half-size copy, each pixel the mean of a 2x2 block. */
function halve(img) {
    const w = img.width >> 1;
    const h = img.height >> 1;
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
        const top = 2 * y * img.width;
        const bottom = top + img.width;
        for (let x = 0; x < w; x++) {
            out[y * w + x] = (img.data[top + 2 * x] + img.data[top + 2 * x + 1] + img.data[bottom + 2 * x] + img.data[bottom + 2 * x + 1]) / 4;
        }
    }
    return { data: out, width: w, height: h };
}
/**
 * Second look: boards the plain search misses or misplaces because the
 * board itself is full of edges. Hatched dark squares (printed diagrams,
 * chess.com's newspaper board) put more gradient energy inside the
 * squares than on the grid lines, and marbled or low-contrast boards can
 * slide the grid one tile diagonally, which keeps the colouring and so
 * slips past repairParity. On a blurred copy the hatching melts to grey
 * and the grid lines dominate again.
 *
 * Returns the boxes found on blurred copies, each with its grid-snapped
 * variant, that are square and look like a board, without duplicates and
 * without anything in `known`. They are CANDIDATES: the caller lets the
 * tile classifier choose (recognize.ts).
 */
function findBlurredBoardCandidates(img, known = []) {
    const found = [];
    const consider = (box) => {
        const w = box.x1 - box.x0;
        const h = box.y1 - box.y0;
        if (w <= 0 || Math.abs(w - h) / w > MAX_ASPECT_ERROR)
            return;
        if (known.some((k) => sameBox(k, box)) || found.some((f) => sameBox(f, box)))
            return;
        if (boardness(img, box) < MIN_BOARDNESS)
            return;
        found.push(box);
    };
    const half = Math.max(img.width, img.height) > HALF_RES_ABOVE;
    const base = half ? halve(img) : img;
    const scale = half ? 2 : 1;
    const up = (b) => ({ x0: b.x0 * scale, y0: b.y0 * scale, x1: b.x1 * scale, y1: b.y1 * scale });
    for (const radius of half ? HALF_RES_BLUR_RADII : BLUR_RADII) {
        const blurred = radius > 0 ? boxBlur(base, radius) : base;
        const box = findChessboardCorners(blurred);
        if (!box)
            continue;
        consider(up(box));
        consider(up(snapCorners(blurred, box)));
    }
    return found;
}
function findChessboardCorners(img) {
    const gradY = gradientRows(img);
    const gradX = gradientCols(img);
    const houghRows = houghResponse(gradY, img.width, img.height, "rows");
    const houghCols = houghResponse(gradX, img.width, img.height, "cols");
    // Rows hough peaks = y coordinates of horizontal lines;
    // cols hough peaks = x coordinates of vertical lines.
    const candidatesY = rankedPeakSequences(houghRows);
    const candidatesX = rankedPeakSequences(houghCols);
    const linesY = candidatesY[0]?.trimmed ?? null;
    const linesX = candidatesX[0]?.trimmed ?? null;
    // One axis clean, the other lost to low contrast / piece-edge noise:
    // rebuild the square board from the good axis. snapCorners (called by
    // the recognizer) then refines the alignment a few pixels either way.
    if (linesX && !linesY) {
        const r = reconstructFromCandidates(img, candidatesX, "x");
        return r ? repairParity(img, r) : null;
    }
    if (linesY && !linesX) {
        const r = reconstructFromCandidates(img, candidatesY, "y");
        return r ? repairParity(img, r) : null;
    }
    if (!linesX || !linesY)
        return null;
    const dx = median(linesX.slice(1).map((v, i) => v - linesX[i]));
    const dy = median(linesY.slice(1).map((v, i) => v - linesY[i]));
    // Sequences of 7-9 lines give up to 3x3 candidate 7-line sub-grids;
    // pick the one whose outer box correlates best with a checkerboard.
    const subX = [];
    for (let k = 0; k + 7 <= linesX.length; k++)
        subX.push(linesX.slice(k, k + 7));
    const subY = [];
    for (let k = 0; k + 7 <= linesY.length; k++)
        subY.push(linesY.slice(k, k + 7));
    let best = null;
    let bestScore = -Infinity;
    for (const sx of subX) {
        for (const sy of subY) {
            const x0 = Math.round(sx[0] - dx);
            const x1 = Math.round(sx[6] + dx);
            const y0 = Math.round(sy[0] - dy);
            const y1 = Math.round(sy[6] + dy);
            const score = checkerboardScore(img, x0, y0, x1, y1);
            if (score > bestScore) {
                bestScore = score;
                best = { x0, y0, x1, y1 };
            }
        }
    }
    return best ? repairParity(img, best) : null;
}

/**
 * Tile extraction for the chess-tiles CNN. Port of getChessTilesGray
 * from Elucidation/tensorflow_chessbot (MIT).
 *
 * Crops the board (edge-padding out-of-bounds corners), bilinear
 * resizes to 256x256, normalizes to [0,1], and emits the 64 tiles in
 * the model's input order: tile k = rank*8 + file with A1 at the
 * image's bottom-left, each tile a row-major 32x32 block. Output is
 * a Float32Array of shape [64, 1024].
 */
const BOARD_PX = 256;
const TILE_PX = 32;
const TILE_INPUT_SIZE = TILE_PX * TILE_PX;
/** Sample with edge clamping (np.pad mode="edge" equivalent). */
function sampleClamped(img, x, y) {
    const cx = Math.min(img.width - 1, Math.max(0, x));
    const cy = Math.min(img.height - 1, Math.max(0, y));
    return img.data[cy * img.width + cx];
}
/** Bilinear resize of the corners crop to 256x256, values in [0,1]. */
function extractBoardImage(img, corners) {
    const { x0, y0, x1, y1 } = corners;
    const cw = x1 - x0;
    const ch = y1 - y0;
    const out = new Float32Array(BOARD_PX * BOARD_PX);
    for (let ty = 0; ty < BOARD_PX; ty++) {
        const sy = y0 + ((ty + 0.5) * ch) / BOARD_PX - 0.5;
        const fy = Math.floor(sy);
        const wy = sy - fy;
        for (let tx = 0; tx < BOARD_PX; tx++) {
            const sx = x0 + ((tx + 0.5) * cw) / BOARD_PX - 0.5;
            const fx = Math.floor(sx);
            const wx = sx - fx;
            const v = sampleClamped(img, fx, fy) * (1 - wx) * (1 - wy) +
                sampleClamped(img, fx + 1, fy) * wx * (1 - wy) +
                sampleClamped(img, fx, fy + 1) * (1 - wx) * wy +
                sampleClamped(img, fx + 1, fy + 1) * wx * wy;
            out[ty * BOARD_PX + tx] = v / 255;
        }
    }
    return out;
}
/** Slice the 256x256 board into the [64, 1024] model input. */
function boardToTiles(board) {
    const out = new Float32Array(64 * TILE_INPUT_SIZE);
    for (let rank = 0; rank < 8; rank++) {
        for (let file = 0; file < 8; file++) {
            const tile = rank * 8 + file;
            const srcY0 = (7 - rank) * TILE_PX;
            const srcX0 = file * TILE_PX;
            for (let y = 0; y < TILE_PX; y++) {
                const srcRow = (srcY0 + y) * BOARD_PX + srcX0;
                const dstRow = tile * TILE_INPUT_SIZE + y * TILE_PX;
                for (let x = 0; x < TILE_PX; x++) {
                    out[dstRow + x] = board[srcRow + x];
                }
            }
        }
    }
    return out;
}
function extractTiles(img, corners) {
    return boardToTiles(extractBoardImage(img, corners));
}
/** RGBA ImageData bytes to 0-255 grayscale (ITU-R 601 luma). */
function rgbaToGray(rgba, width, height) {
    const data = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
        const off = i * 4;
        data[i] = 0.299 * rgba[off] + 0.587 * rgba[off + 1] + 0.114 * rgba[off + 2];
    }
    return { data, width, height };
}

/**
 * Model output to FEN piece placement. The classifier emits 13-class
 * probabilities per tile in A1..H8 rank order; class labels are
 * '1KQRBNPkqrbnp' (index 0 = empty square).
 */
const LABELS = "1KQRBNPkqrbnp";
function probsToPlacement(probs) {
    const names = [];
    const confidences = [];
    for (let i = 0; i < 64; i++) {
        let best = -1;
        let bestIdx = 0;
        for (let c = 0; c < 13; c++) {
            const p = probs[i * 13 + c];
            if (p > best) {
                best = p;
                bestIdx = c;
            }
        }
        names.push(LABELS[bestIdx]);
        confidences.push(best);
    }
    const ranks = [];
    for (let r = 7; r >= 0; r--) {
        ranks.push(names.slice(r * 8, r * 8 + 8).join(""));
    }
    const placement = ranks
        .join("/")
        .replace(/1{2,}/g, (m) => String(m.length));
    return {
        placement,
        confidences,
        minConfidence: Math.min(...confidences),
        meanConfidence: confidences.reduce((a, b) => a + b, 0) / confidences.length,
    };
}
/** Mirror a placement for a board photographed with Black at the
 *  bottom (rotate 180 degrees: reverse ranks and files). */
function flipPlacement(placement) {
    return placement
        .split("/")
        .reverse()
        .map((rank) => rank.split("").reverse().join(""))
        .join("/");
}
/** Mean rank of each color's pawns, reading `placement` as a
 *  white-at-bottom board (rank 8 = first row, rank 1 = last row).
 *  Returns null for a color with no pawns. */
function meanPawnRanks(placement) {
    const ranks = placement.split("/");
    const white = [];
    const black = [];
    ranks.forEach((row, i) => {
        const rank = 8 - i;
        for (const ch of row) {
            if (ch === "P")
                white.push(rank);
            else if (ch === "p")
                black.push(rank);
        }
    });
    const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    return { white: mean(white), black: mean(black) };
}
/** Decide board orientation from pawn-advance direction, the one
 *  orientation-fixed fact in chess: white pawns march up the ranks
 *  (home 2, promote 8), black pawns march down (home 7, promote 1).
 *  In any natural position white pawns sit, on average, on LOWER
 *  ranks than black pawns. The recognizer always reads tiles as if
 *  white were at the bottom, so a screenshot taken from Black's side
 *  comes back with that relationship inverted (white pawns appear
 *  high, black low). We compare the read against its 180-rotation and
 *  keep whichever has white pawns lower than black. When there are no
 *  pawns of one color, or the signal ties, orientation is genuinely
 *  undecidable from pixels, so we keep the white-at-bottom read and
 *  leave the call to the user's flip toggle. */
function resolveOrientation(placement) {
    const naturalness = (p) => {
        const { white, black } = meanPawnRanks(p);
        if (white == null || black == null)
            return null;
        return black - white;
    };
    const asRead = naturalness(placement);
    const rotated = flipPlacement(placement);
    const asRotated = naturalness(rotated);
    if (asRead != null && asRotated != null && asRotated > asRead) {
        return { placement: rotated, orientation: "black" };
    }
    return { placement, orientation: "white" };
}

/**
 * FEN composition helpers for scan results. A recognizer returns a
 * bare placement; these build a full analyzable FEN from it without
 * pulling in a chess library.
 */
function expandRank(rank) {
    return rank.replace(/\d/g, (d) => ".".repeat(Number(d)));
}
/** Derive castling rights from piece placement (screenshots carry no
 *  history). King + rook on their home squares keep the right;
 *  anything else drops it. */
function inferCastling(placement) {
    const rows = placement.split("/");
    if (rows.length !== 8)
        return "-";
    const white = expandRank(rows[7]);
    const black = expandRank(rows[0]);
    let rights = "";
    if (white[4] === "K") {
        if (white[7] === "R")
            rights += "K";
        if (white[0] === "R")
            rights += "Q";
    }
    if (black[4] === "k") {
        if (black[7] === "r")
            rights += "k";
        if (black[0] === "r")
            rights += "q";
    }
    return rights || "-";
}
/** Build a full FEN from a placement and side to move. Castling is
 *  inferred from home squares; en passant, halfmove and fullmove get
 *  neutral defaults (unknowable from a screenshot). */
function placementToFen(placement, turn) {
    return `${placement} ${turn} ${inferCastling(placement)} - 0 1`;
}

/**
 * Browser-side screenshot recognition. Lazy-loads onnxruntime-web
 * (pure-wasm build) and the tile classifier model on first use.
 *
 * The classifier is trained on a synthetic corpus spanning lichess +
 * chess.com piece sets and board themes, procedural flat boards, and
 * book-diagram hatch boards, with screenshot degradations baked in
 * (dimming, JPEG artifacts, blur, corner jitter).
 *
 * Alignment arbitration: detection corners plus a checkerboard
 * grid-snap candidate are both classified, and the read with higher
 * mean confidence wins. Edge-rich board textures (hatched book
 * diagrams) fool the gradient peak search by a quarter tile; the
 * snap fixes those, but is itself unreliable on dim photo-textured
 * boards, so the classifier arbitrates.
 *
 * recognize: HTMLImageElement/ImageBitmap/File/Blob -> placement FEN
 * + per-tile confidence. reliable=false (minConfidence below
 * CONFIDENCE_FLOOR) means the read is untrustworthy (truly foreign
 * piece set, partial board) and the caller should route the user to
 * an editor with a warning rather than trusting the result.
 */



const CONFIDENCE_FLOOR = 0.7;
/** Detection works on moderate resolutions; downscale huge retina
 *  screenshots for speed (gradients survive downscaling fine). */
const MAX_DETECT_DIM = 1600;
function imageToGray(img) {
    const w = "naturalWidth" in img ? img.naturalWidth : img.width;
    const h = "naturalHeight" in img ? img.naturalHeight : img.height;
    const scale = Math.min(1, MAX_DETECT_DIM / Math.max(w, h));
    const cw = Math.round(w * scale);
    const ch = Math.round(h * scale);
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx)
        throw new Error("Canvas 2d context unavailable");
    ctx.drawImage(img, 0, 0, cw, ch);
    const data = ctx.getImageData(0, 0, cw, ch);
    return rgbaToGray(data.data, cw, ch);
}
const EMPTY_PLACEMENT = "8/8/8/8/8/8/8/8";
function isPlausiblePosition(placement) {
    let white = 0;
    let black = 0;
    for (const ch of placement) {
        if (ch === "K")
            white++;
        else if (ch === "k")
            black++;
    }
    return white === 1 && black === 1;
}
/** Detection passes per image: the first board found can be an empty
 *  decorative board (a page can contain several board-like regions,
 *  including this library's own UI); masking it and rescanning finds
 *  the board the user actually means. */
const MAX_SCAN_PASSES = 3;
/** A first-look read this good needs no second look: confident on every
 *  tile, a legal king count, and a box that looks like a board. Normal
 *  chess.com and Lichess screenshots stop here, at the cost they always
 *  had. */
const SETTLED_BOARDNESS = 0.8;
/** Picking the most confident of several alignments flatters the
 *  winner: the maximum of noisy confidences is biased upward, so a wrong
 *  read can clear CONFIDENCE_FLOOR by luck. When another alignment is
 *  nearly as confident (within this margin of the winner's mean) and
 *  reads a DIFFERENT position, the read is contested and not reliable.
 *  Measured on the benchmark and 488 Reddit screenshots: 0.03 removes
 *  every silent misread the second look would otherwise add. */
const CONTEST_MARGIN = 0.03;
async function readAll(boxes, classify) {
    const reads = [];
    for (const corners of boxes)
        reads.push({ result: await classify(corners), corners });
    return reads;
}
/** Highest mean confidence; the earlier box wins a tie. */
function mostConfident(reads) {
    let best = null;
    for (const r of reads) {
        if (!best || r.result.meanConfidence > best.result.meanConfidence)
            best = r;
    }
    return best;
}
function firstLookBoxes(gray) {
    const corners = findChessboardCorners(gray);
    if (!corners)
        return [];
    const snapped = snapCorners(gray, corners);
    const same = snapped.x0 === corners.x0 && snapped.y0 === corners.y0 && snapped.x1 === corners.x1 && snapped.y1 === corners.y1;
    return same ? [corners] : [corners, snapped];
}
function toScan(read, reliable) {
    return {
        ...read.result,
        corners: read.corners,
        reliable,
        plausible: isPlausiblePosition(read.result.placement),
    };
}
async function scanOnce(gray, classify) {
    const boxes = firstLookBoxes(gray);
    const reads = await readAll(boxes, classify);
    const first = mostConfident(reads);
    if (first &&
        first.result.minConfidence >= CONFIDENCE_FLOOR &&
        isPlausiblePosition(first.result.placement) &&
        boardness(gray, first.corners) >= SETTLED_BOARDNESS) {
        return toScan(first, true);
    }
    reads.push(...(await readAll(findBlurredBoardCandidates(gray, boxes), classify)));
    const best = mostConfident(reads);
    if (!best)
        return null;
    const contested = reads.some((r) => r.result.placement !== best.result.placement &&
        r.result.meanConfidence >= best.result.meanConfidence - CONTEST_MARGIN);
    return toScan(best, best.result.minConfidence >= CONFIDENCE_FLOOR && !contested);
}
/** Flatten a region so its gradients vanish and the detector cannot
 *  lock onto it again on the next pass. */
function maskRegion(gray, box) {
    const data = Float32Array.from(gray.data);
    const x0 = Math.max(0, Math.floor(box.x0));
    const y0 = Math.max(0, Math.floor(box.y0));
    const x1 = Math.min(gray.width, Math.ceil(box.x1));
    const y1 = Math.min(gray.height, Math.ceil(box.y1));
    for (let y = y0; y < y1; y++) {
        data.fill(128, y * gray.width + x0, y * gray.width + x1);
    }
    return { data, width: gray.width, height: gray.height };
}
/**
 * Pure recognition core: detect corners, classify, arbitrate against
 * the grid-snap candidate. Platform-independent (no canvas, no ONNX);
 * the classifier is injected. Exercised directly by the golden test
 * suite and usable from Node with any rasterizer.
 *
 * An implausible read is unlikely to be the board the user means: an
 * empty board has no position to analyze, and a kingless scatter is
 * usually the detector locking onto board-free UI (whole-screen
 * captures can include decorative boards, placeholder boards, and
 * card grids that look like boards). When a pass reads implausible,
 * the region is masked and the scan repeats, preferring a plausible
 * board found later. The best implausible read is still returned when
 * nothing better exists, preferring piece-bearing reads over empty
 * ones; callers decide how much to trust it via `plausible`.
 */
async function recognizeGray(gray, classify) {
    let working = gray;
    let fallback = null;
    for (let pass = 0; pass < MAX_SCAN_PASSES; pass++) {
        const result = await scanOnce(working, classify);
        if (!result)
            break;
        if (result.plausible)
            return result;
        const fallbackIsEmpty = !fallback || fallback.placement === EMPTY_PLACEMENT;
        if (fallbackIsEmpty && (!fallback || result.placement !== EMPTY_PLACEMENT)) {
            fallback = result;
        }
        working = maskRegion(working, result.corners);
    }
    return fallback;
}

return {recognizeGray, resolveOrientation, rgbaToGray, extractTiles, probsToPlacement, inferCastling, flipPlacement, boardness};})();
